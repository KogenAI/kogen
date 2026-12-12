package loop

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/KogenAI/kogen-loop/api"
	"github.com/KogenAI/kogen-loop/provider"
	"github.com/KogenAI/kogen-loop/sys"
	"github.com/KogenAI/kogen-loop/tools"
)

func TestSessionReadPastEOFCutRecoveryAndDelivery(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name                    string
		path                    string
		lines, width, lastWidth int
		starts                  []int
		end                     int
		omitted                 []int
		recovered               int
	}{
		{"cut final line", "f.txt", 3, 1, 20000, []int{1}, 9, []int{3, 3}, 0},
		{"cut middle and recover", "f.txt", 600, 40, 40, []int{1, 300}, 700, []int{94, 330}, 31},
		{"uncut", "f.txt", 3, 1, 1, []int{2}, 9, nil, 0},
		{"newline in path", "f\nx.txt", 600, 40, 40, []int{1, 300}, 700, []int{94, 330}, 31},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			var file strings.Builder
			for i := 1; i <= tc.lines; i++ {
				width := tc.width
				if i == tc.lines {
					width = tc.lastWidth
				}
				file.WriteString(strings.Repeat("x", width) + "\n")
			}
			if err := os.WriteFile(root+"/"+tc.path, []byte(file.String()), 0o644); err != nil {
				t.Fatal(err)
			}
			notice := fmt.Sprintf("(end_line %d is past the end of %s; line count: %d)", tc.end, tc.path, tc.lines)
			wantTexts := map[string]string{}
			for j, start := range tc.starts {
				var raw strings.Builder
				lines := strings.Split(strings.TrimSuffix(file.String(), "\n"), "\n")
				for i := start; i <= tc.lines; i++ {
					fmt.Fprintf(&raw, "%d\t%s\n", i, lines[i-1])
				}
				raw.WriteString(notice)
				wantTexts[fmt.Sprintf("read%d", j)] = tools.Cut(raw.String())
			}
			request := 0
			seen := map[string]string{}
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var body struct {
					Messages []struct {
						Role       string `json:"role"`
						ToolCallID string `json:"tool_call_id"`
						Content    any    `json:"content"`
					} `json:"messages"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Error(err)
				}
				for _, msg := range body.Messages {
					if msg.Role == "tool" {
						text, ok := msg.Content.(string)
						if !ok {
							t.Errorf("tool content has type %T", msg.Content)
						}
						seen[msg.ToolCallID] = text
					}
				}
				id, name, args := "finish", "finish", `{"summary":"done"}`
				if request < len(tc.starts) {
					id, name = fmt.Sprintf("read%d", request), tools.ReadFileTool
					encoded, err := json.Marshal(map[string]any{"path": tc.path, "start_line": tc.starts[request], "end_line": tc.end})
					if err != nil {
						t.Error(err)
					}
					args = string(encoded)
				} else if request > len(tc.starts) {
					t.Error("unexpected extra provider request")
				}
				request++
				w.Header().Set("Content-Type", "application/json")
				fmt.Fprintf(w, `{"choices":[{"message":{"role":"assistant","content":null,"tool_calls":[{"id":%q,"type":"function","function":{"name":%q,"arguments":%q}}]},"finish_reason":"tool_calls"}]}`, id, name, args)
			}))
			defer srv.Close()
			var results []map[string]any
			s, err := NewSession(SessionConfig{
				Root: root, Role: provider.Role{Provider: "openai-compatible", Model: "local", BaseURL: srv.URL},
				Session: sys.NewWith([]string{"HOME=" + t.TempDir(), "PATH=" + os.Getenv("PATH")}, root),
				Emit: func(e api.Event) {
					if e.Type == api.EventToolResult {
						results = append(results, e.Fields)
					}
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			res, err := s.Round(context.Background(), "read the file")
			if err != nil || res.Ending != EndTerminal {
				t.Fatalf("Round: %+v, %v", res, err)
			}
			if !reflect.DeepEqual(seen, wantTexts) {
				t.Error("model-facing tool texts differ from the original numbered content and notice with Cut applied")
			}
			for id, text := range seen {
				if !strings.HasSuffix(text, notice) {
					t.Errorf("%s lost EOF notice", id)
				}
			}
			if len(results) != len(tc.starts) {
				t.Fatalf("got %d results, want %d", len(results), len(tc.starts))
			}
			for i, fields := range results {
				if fields["call_id"] != fmt.Sprintf("read%d", i) {
					t.Errorf("call_id: %v", fields["call_id"])
				}
				var omitted any
				if i == 0 && tc.omitted != nil {
					omitted = tc.omitted
				}
				if !reflect.DeepEqual(fields["omitted_lines"], omitted) || fields["cut"] != (omitted != nil) {
					t.Errorf("cut metadata: %v, want omitted_lines %v", fields, omitted)
				}
				var recovers any
				if i == 1 {
					recovers = []map[string]any{{"call_id": "read0", "lines": tc.recovered}}
				}
				if !reflect.DeepEqual(fields["recovers"], recovers) {
					t.Errorf("recovers: %v, want %v", fields["recovers"], recovers)
				}
			}
		})
	}
}
