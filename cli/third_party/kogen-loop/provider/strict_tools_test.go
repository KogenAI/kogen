package provider

import (
	"context"
	"reflect"
	"strings"
	"testing"
)

// strictReviewParams is the closed submit_review schema of the strict-tool acceptance:
// every declared property required, every object schema closed.
func strictReviewParams() map[string]any {
	return map[string]any{
		"type": "object",
		"properties": map[string]any{
			"verdict": map[string]any{"type": "string", "enum": []any{"approve", "changes"}},
			"findings": map[string]any{
				"type": "array",
				"items": map[string]any{
					"type": "object",
					"properties": map[string]any{
						"path":     map[string]any{"type": "string"},
						"line":     map[string]any{"type": "integer"},
						"severity": map[string]any{"type": "string", "enum": []any{"blocking", "note"}},
						"message":  map[string]any{"type": "string"},
					},
					"required":             []any{"path", "line", "severity", "message"},
					"additionalProperties": false,
				},
			},
		},
		"required":             []any{"verdict", "findings"},
		"additionalProperties": false,
	}
}

func strictReviewDef() map[string]any {
	return map[string]any{"type": "function", "name": "submit_review", "description": "Submit the review.",
		"parameters": strictReviewParams(), "strict": true}
}

// strictWireWorld is one wire's local loopback world: the chatgpt Responses fake or the
// keyless openai-compatible Chat Completions fake at its base_url.
func strictWireWorld(t *testing.T, wire string) (*env, func() []recorded, Role) {
	t.Helper()
	if wire == "Responses" {
		f := newFake(t)
		e := newEnv(t, f)
		e.saveCreds("chatgpt", e.chatgptCreds())
		return e, f.requests, fixtureRole
	}
	e, f, role := compatibleEnv(t, "")
	return e, f.requests, role
}

// TestStrictAndDefaultDefinitionsRenderOnBothWires: an opted-in definition keeps its full
// schema and strict true on Responses and inside the Chat Completions function wrapper;
// a default strict:false definition passes through unchanged; caller definitions are kept.
func TestStrictAndDefaultDefinitionsRenderOnBothWires(t *testing.T) {
	t.Parallel()
	for _, wire := range []string{"Responses", "Chat Completions"} {
		t.Run(wire, func(t *testing.T) {
			t.Parallel()
			role := fixtureRole
			if wire == "Chat Completions" {
				role = Role{Provider: "openai-compatible", Model: "m", Effort: "default", BaseURL: "http://127.0.0.1:1/v1"}
			}
			plain := with(goTool("read_file"), "strict", false)
			req := Request{Role: role, Instructions: "policy", Input: user("hi"),
				Tools: []any{strictReviewDef(), plain}, CacheID: "fixed-cache-id"}
			before := jsonOf(t, req.Tools)
			body, err := NewClient("").Render(req)
			if err != nil {
				t.Fatal(err)
			}
			tools := body["tools"].([]any)
			if len(tools) != 2 {
				t.Fatalf("tools %s", jsonOf(t, tools))
			}
			want := map[string]any{"name": "submit_review", "description": "Submit the review.",
				"parameters": strictReviewParams(), "strict": true}
			got := tools[0].(map[string]any)
			if wire == "Chat Completions" {
				if got["type"] != "function" {
					t.Fatalf("wrapper %s", jsonOf(t, got))
				}
				got = got["function"].(map[string]any)
			} else {
				want["type"] = "function"
			}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("strict definition\n got %s\nwant %s", jsonOf(t, got), jsonOf(t, want))
			}
			wantPlain := with(goTool("read_file"), "strict", false)
			gotPlain := tools[1].(map[string]any)
			if wire == "Chat Completions" {
				gotPlain = gotPlain["function"].(map[string]any)
				delete(wantPlain, "type")
			}
			if !reflect.DeepEqual(gotPlain, wantPlain) {
				t.Errorf("default definition\n got %s\nwant %s", jsonOf(t, gotPlain), jsonOf(t, wantPlain))
			}
			if jsonOf(t, req.Tools) != before {
				t.Error("rendering changed caller definitions")
			}
		})
	}
}

// TestIncompatibleStrictSchemaRefusedBeforeSending: an optional property or an open nested
// object is a local error naming the tool and the property, on both wires, with no HTTP
// status, no attempt record and zero POSTs — even though the route itself could take it.
func TestIncompatibleStrictSchemaRefusedBeforeSending(t *testing.T) {
	t.Parallel()
	for _, wire := range []string{"Responses", "Chat Completions"} {
		for _, tc := range []struct {
			name   string
			mutate func(map[string]any)
		}{
			{"optional", func(p map[string]any) { p["required"] = []any{"verdict"} }},
			{"open nested", func(p map[string]any) {
				delete(p["properties"].(map[string]any)["findings"].(map[string]any)["items"].(map[string]any), "additionalProperties")
			}},
		} {
			t.Run(wire+"/"+tc.name, func(t *testing.T) {
				t.Parallel()
				e, posts, role := strictWireWorld(t, wire)
				def := strictReviewDef()
				tc.mutate(def["parameters"].(map[string]any))
				req := Request{Role: role, Instructions: "policy", Input: user("hi"),
					Tools: []any{def}, CacheID: "fixed-cache-id", Single: true}
				body, err := e.c.Render(req)
				if body != nil {
					t.Errorf("Render returned a body for an incompatible schema: %s", jsonOf(t, body))
				}
				se := mustErr(t, err)
				if se.ProviderFailure["http_status"] != nil {
					t.Errorf("Render error carries an HTTP status: %v", se.ProviderFailure)
				}
				if !strings.Contains(se.Detail, "submit_review") || !strings.Contains(se.Detail, "findings") {
					t.Errorf("Render error must name submit_review and findings: %q", se.Detail)
				}
				obs := &observer{}
				_, err = e.c.Respond(context.Background(), e.s, req, obs)
				se = mustErr(t, err)
				if se.ProviderFailure["http_status"] != nil {
					t.Errorf("Respond error carries an HTTP status: %v", se.ProviderFailure)
				}
				if !strings.Contains(se.Detail, "submit_review") || !strings.Contains(se.Detail, "findings") {
					t.Errorf("Respond error must name submit_review and findings: %q", se.Detail)
				}
				if n := len(posts()); n != 0 {
					t.Errorf("%d POSTs for a locally refused schema", n)
				}
				if n := len(obs.records()); n != 0 {
					t.Errorf("%d attempt records for a locally refused schema", n)
				}
			})
		}
	}
}

// TestStrictUnsupportedProfileDowngradesAndLogs: an exact-match profile marked
// strict_tools unsupported sends the same schema with strict false on both wires and
// records strict_unavailable with the sending route and configured model; an unmarked
// route sends strict true and omits the signal. The fixture rows are local only.
func TestStrictUnsupportedProfileDowngradesAndLogs(t *testing.T) {
	saved := profileJSON
	defer func() { profileJSON = saved }()
	cat := Profiles()
	for _, prov := range []string{"chatgpt", "openai-compatible"} {
		cat.Profiles = append(cat.Profiles, Profile{ID: prov + "-fixture-strict", Provider: prov,
			Model: "fixture-strict-unsupported", Settings: Settings{Stream: true, Tools: "auto", StrictTools: "unsupported"}})
	}
	profileJSON = mustEncode(cat)
	for _, wire := range []string{"Responses", "Chat Completions"} {
		e, posts, role := strictWireWorld(t, wire)
		role.Model = "fixture-strict-unsupported"
		req := Request{Role: role, Instructions: "policy", Input: user("hi"),
			Tools: []any{strictReviewDef()}, CacheID: "fixed-cache-id", Single: true}
		before := jsonOf(t, req.Tools)
		body, err := e.c.Render(req)
		if err != nil {
			t.Fatalf("%s: %v", wire, err)
		}
		want := map[string]any{"name": "submit_review", "description": "Submit the review.",
			"parameters": strictReviewParams(), "strict": false}
		got := body["tools"].([]any)[0].(map[string]any)
		if wire == "Chat Completions" {
			got = got["function"].(map[string]any)
		} else {
			want["type"] = "function"
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s: downgraded definition\n got %s\nwant %s", wire, jsonOf(t, got), jsonOf(t, want))
		}
		obs := &observer{}
		if _, err := e.c.Respond(context.Background(), e.s, req, obs); err == nil {
			t.Fatalf("%s: the capture sink's 400 was not observed", wire)
		}
		reqs := posts()
		if len(reqs) != 1 {
			t.Fatalf("%s: %d POSTs", wire, len(reqs))
		}
		if jsonOf(t, reqs[0].JSON) != jsonOf(t, body) {
			t.Errorf("%s: Render and actual POST differ", wire)
		}
		recs := obs.records()
		if len(recs) != 1 {
			t.Fatalf("%s: %d attempt records", wire, len(recs))
		}
		r := recs[0]
		if r["strict_unavailable"] != true || r["provider"] != role.Provider || r["configured_model"] != "fixture-strict-unsupported" {
			t.Errorf("%s: attempt record strict_unavailable=%v provider=%v configured_model=%v",
				wire, r["strict_unavailable"], r["provider"], r["configured_model"])
		}
		if jsonOf(t, req.Tools) != before {
			t.Errorf("%s: rendering changed caller definitions", wire)
		}
	}
	// The mark never bypasses validation, and a default definition is not a downgrade.
	for _, wire := range []string{"Responses", "Chat Completions"} {
		e, posts, role := strictWireWorld(t, wire)
		role.Model = "fixture-strict-unsupported"
		def := strictReviewDef()
		def["parameters"].(map[string]any)["required"] = []any{"verdict"}
		req := Request{Role: role, Instructions: "policy", Input: user("hi"), Tools: []any{def}, Single: true}
		obs := &observer{}
		if _, err := e.c.Render(req); err == nil || !strings.Contains(err.Error(), "findings") {
			t.Fatalf("%s: marked route accepted optional property: %v", wire, err)
		}
		if _, err := e.c.Respond(context.Background(), e.s, req, obs); err == nil || !strings.Contains(err.Error(), "findings") {
			t.Fatalf("%s: marked route sent optional property: %v", wire, err)
		}
		if len(posts()) != 0 || len(obs.records()) != 0 {
			t.Fatalf("%s: local refusal sent or logged an attempt", wire)
		}
		def["strict"] = false
		if _, err := e.c.Respond(context.Background(), e.s, req, obs); err == nil {
			t.Fatalf("%s: expected capture error", wire)
		}
		if len(obs.records()) != 1 {
			t.Fatalf("%s: expected one attempt", wire)
		}
		if _, ok := obs.records()[0]["strict_unavailable"]; ok {
			t.Fatalf("%s: default definition logged downgrade", wire)
		}
	}
	// An unmarked route keeps strict true and omits the signal.
	e, posts, role := strictWireWorld(t, "Responses")
	req := Request{Role: role, Instructions: "policy", Input: user("hi"),
		Tools: []any{strictReviewDef()}, CacheID: "fixed-cache-id", Single: true}
	obs := &observer{}
	if _, err := e.c.Respond(context.Background(), e.s, req, obs); err == nil {
		t.Fatal("the capture sink's 400 was not observed")
	}
	reqs := posts()
	if len(reqs) != 1 {
		t.Fatalf("%d POSTs", len(reqs))
	}
	if got := reqs[0].JSON["tools"].([]any)[0].(map[string]any)["strict"]; got != true {
		t.Errorf("unmarked route strict = %v", got)
	}
	recs := obs.records()
	if len(recs) != 1 {
		t.Fatalf("%d attempt records", len(recs))
	}
	if _, has := recs[0]["strict_unavailable"]; has {
		t.Errorf("strict_unavailable recorded on an unmarked route: %v", recs[0]["strict_unavailable"])
	}
}

// TestMessagesWireIgnoresStrictDefinitions: the Claude Messages body is unchanged by an
// opted-in definition — no strict key in its tools, no strict validation (even an
// incompatible schema renders), and the sent body matches the render.
func TestMessagesWireIgnoresStrictDefinitions(t *testing.T) {
	t.Parallel()
	e, f := keyEnv(t, "anthropic", claudeText("ok"))
	def := strictReviewDef()
	def["parameters"].(map[string]any)["required"] = []any{"verdict"} // incompatible on the strict wires
	plain := map[string]any{}
	for k, v := range def {
		if k != "strict" {
			plain[k] = v
		}
	}
	shell := with(goTool("shell"), "strict", false)
	read := with(goTool("read_file"), "strict", false)
	req := Request{Role: claudeRole, Instructions: "policy", Input: user("hi"),
		Tools: []any{shell, read, def}, CacheID: "fixed-cache-id"}
	body, err := e.c.Render(req)
	if err != nil {
		t.Fatalf("Messages refused an opted-in definition: %v", err)
	}
	baseReq := req
	baseReq.Tools = []any{shell, read, plain}
	base, err := e.c.Render(baseReq)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(body, base) {
		t.Errorf("Messages body changed by the strict option\n got %s\nwant %s", jsonOf(t, body), jsonOf(t, base))
	}
	for _, tl := range body["tools"].([]any) {
		if _, has := tl.(map[string]any)["strict"]; has {
			t.Errorf("strict key in Messages tools: %s", jsonOf(t, tl))
		}
	}
	obs := &observer{}
	if _, err := e.c.Respond(context.Background(), e.s, req, obs); err != nil {
		t.Fatal(err)
	}
	reqs := f.requests()
	if len(reqs) != 1 {
		t.Fatalf("%d POSTs", len(reqs))
	}
	if jsonOf(t, reqs[0].JSON) != jsonOf(t, body) {
		t.Error("Messages Render and actual POST differ")
	}
	recs := obs.records()
	if len(recs) != 1 {
		t.Fatalf("%d attempt records", len(recs))
	}
	if _, has := recs[0]["strict_unavailable"]; has {
		t.Error("strict_unavailable recorded on the Messages wire")
	}
}

// TestStrictSchemaShapes checks the actual JSON schema, including Go-typed slices,
// rather than treating arbitrary enum values as schema nodes.
func TestStrictSchemaShapes(t *testing.T) {
	role := Role{Provider: "openai-compatible", Model: "m", Effort: "default", BaseURL: "http://127.0.0.1:1/v1"}
	cases := []struct {
		name   string
		params any
		fault  string
	}{
		{"missing parameters", nil, "parameters"},
		{"typed nested schemas", map[string]any{"type": "object", "additionalProperties": false, "properties": map[string]any{"value": map[string]any{"anyOf": []map[string]any{{"type": "object", "properties": map[string]any{"x": map[string]any{"type": "string"}}, "required": []string{"x"}}}}}, "required": []string{"value"}}, "value"},
		{"object type union", map[string]any{"type": "object", "additionalProperties": false, "properties": map[string]any{"value": map[string]any{"type": []string{"object", "null"}}}, "required": []string{"value"}}, "value"},
		{"enum data is not schema", map[string]any{"type": "object", "additionalProperties": false, "properties": map[string]any{"value": map[string]any{"enum": []any{map[string]any{"type": "object"}}}}, "required": []string{"value"}}, ""},
		{"empty closed object", map[string]any{"type": "object", "properties": map[string]any{}, "required": []string{}, "additionalProperties": false}, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			def := strictReviewDef()
			def["parameters"] = tc.params
			_, err := NewClient("").Render(Request{Role: role, Instructions: "policy", Input: user("hi"), Tools: []any{def}})
			if tc.fault == "" {
				if err != nil {
					t.Fatal(err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), "submit_review") || !strings.Contains(err.Error(), tc.fault) {
				t.Fatalf("expected local error naming tool and %s, got %v", tc.fault, err)
			}
		})
	}
}
