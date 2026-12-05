// Command driver runs one role against a local fixture through the provider layer that Kogen's
// roles use, for the login-messages-compatible acceptance suite: `driver <request.json> <receipt.json>`.
// It makes a first request with one tool offered; when the answer calls a tool it answers with a
// tool result in a second request. The fixture is HTTPS and its certificate is the only root.
package main

import (
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"time"

	"github.com/KogenAI/kogen-loop/provider"
	"github.com/KogenAI/kogen-loop/sys"
	"github.com/KogenAI/kogen-loop/tools"
)

type request struct {
	Home     string `json:"home"`
	Provider string `json:"provider"`
	Model    string `json:"model"`
	Effort   string `json:"effort"`
	BaseURL  string `json:"base_url"`
	CertPEM  string `json:"cert_pem"`
}

type records struct{ rows []map[string]any }

func (r *records) Attempt(rec map[string]any) { r.rows = append(r.rows, rec) }

func must(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func toolDefs() []any {
	return []any{map[string]any{
		"type": "function", "name": "read_file", "description": "Read local text", "strict": true,
		"parameters": map[string]any{
			"type":                 "object",
			"properties":           map[string]any{"path": map[string]any{"type": "string"}},
			"required":             []any{"path"},
			"additionalProperties": false,
		},
	}}
}

type outcome struct {
	Outcome string           `json:"outcome"`
	Detail  string           `json:"detail"`
	Items   []map[string]any `json:"items"`
}

func invoke(client *provider.Client, s *sys.Session, role provider.Role, input []any) outcome {
	obs := &records{}
	resp, err := client.Respond(s.Context(), s, provider.Request{Role: role, Instructions: "LOCAL_POLICY", Input: input, Tools: toolDefs(), Scope: "login-messages-compatible"}, obs)
	if err != nil {
		var e *sys.Error
		if errors.As(err, &e) {
			return outcome{Outcome: e.Class + "/" + e.Reason, Detail: e.Detail}
		}
		must(err)
	}
	return outcome{Outcome: "completed", Items: resp.Items}
}

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: driver <request.json> <receipt.json>")
		os.Exit(2)
	}
	raw, err := os.ReadFile(os.Args[1])
	must(err)
	var c request
	must(json.Unmarshal(raw, &c))
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM([]byte(c.CertPEM)) {
		must(errors.New("the fixture certificate is not PEM"))
	}
	role := provider.Role{Provider: c.Provider, Model: c.Model, Effort: c.Effort, BaseURL: c.BaseURL}
	s := sys.NewWith([]string{"HOME=" + c.Home}, c.Home)
	client := provider.NewClient("kogen test (driver)")
	client.ResponseBudget = 20 * time.Second
	client.HTTP = &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}, DisableCompression: true}}
	base := []any{map[string]any{"role": "user", "content": "LOCAL_TASK"}}
	results := []outcome{invoke(client, s, role, base)}
	var calls []map[string]any
	for _, item := range results[0].Items {
		if item["type"] == "function_call" {
			calls = append(calls, item)
		}
	}
	if len(calls) > 0 {
		next := append([]any{}, base...)
		next = append(next, tools.Replay(results[0].Items)...)
		for _, call := range calls {
			next = append(next, tools.OutputItem(call["call_id"], "LOCAL_TOOL_RESULT:"+fmt.Sprint(call["call_id"])))
		}
		results = append(results, invoke(client, s, role, next))
	}
	out, err := json.Marshal(map[string]any{"results": results})
	must(err)
	must(os.WriteFile(os.Args[2], out, 0o600))
}
