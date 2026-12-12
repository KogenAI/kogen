package provider

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/KogenAI/kogen-loop/sys"
)

func TestExactProfileQualification(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct{ role, provider, model, effort, status, profile string }{
		{"shape", "chatgpt", "gpt-6.1-sol", "high", "supported", "chatgpt-sol-6-1"},
		{"build", "chatgpt", "gpt-6.1-sol", "medium", "supported", "chatgpt-sol-6-1"},
		{"review", "chatgpt", "gpt-6.1-sol", "high", "supported", "chatgpt-sol-6-1"},
		{"review", "anthropic", "claude-sonnet-5-5", "medium", "supported", "anthropic-sonnet-5-5"},
		{"review", "chatgpt", "gpt-6.1-sol", "medium", "experimental", "chatgpt-sol-6-1"},
		{"build", "chatgpt", "gpt-6.1-sol", "arbitrary", "experimental", "chatgpt-sol-6-1"},
		{"worker", "chatgpt", "gpt-6.1-sol", "high", "experimental", "chatgpt-sol-6-1"},
		{"", "chatgpt", "gpt-6.1-sol", "high", "experimental", "chatgpt-sol-6-1"},
		{"shape", "chatgpt", "gpt-6.1-sol-next", "high", "experimental", ""},
		{"shape", "openai-compatible", "gpt-6.1-sol", "high", "experimental", ""},
	} {
		req := Request{Role: Role{Provider: tc.provider, Model: tc.model, Effort: tc.effort}, Context: map[string]any{"role": tc.role}}
		c := Classify(req, &sys.Session{})
		profile := ""
		if c.Profile != nil {
			profile = *c.Profile
		}
		if c.Status != tc.status || profile != tc.profile || c.Role != tc.role || c.Effort != tc.effort {
			t.Fatalf("%+v: %+v", tc, c)
		}
	}
	req := Request{Role: Role{Provider: "chatgpt", Model: "gpt-6.1-sol", Effort: "high"}, Context: map[string]any{"role": "shape"}}
	for _, name := range []string{"KOGEN_PROVIDER_URL", "KOGEN_AUTH_URL"} {
		if c := Classify(req, &sys.Session{Env: []string{name + "=http://127.0.0.1:1234"}}); c.Status != "experimental" {
			t.Fatal(c)
		}
	}
	req.Input = []any{map[string]any{"type": "input_image"}}
	if c := Classify(req, &sys.Session{}); c.Status != "experimental" {
		t.Fatal(c)
	}
}

func TestUsableFamilyBound(t *testing.T) {
	ptr := func(n int) *int { return &n }
	if got := RequestInputBytes(Role{Model: "unknown"}); got != 1638400 {
		t.Fatalf("unknown model budget = %d", got)
	}
	for _, p := range Profiles().Profiles {
		want := 868928
		if p.Model == "gpt-6.1-sol" {
			want = 918928
		}
		if got := RequestInputBytes(Role{Provider: p.Provider, Model: p.Model}); got != want {
			t.Fatalf("%s budget = %d, want %d", p.ID, got, want)
		}
	}
	original := profileJSON
	t.Cleanup(func() { profileJSON = original })
	for _, tc := range []struct {
		name   string
		limits Limits
		want   int
	}{
		{"unknown", Limits{}, 1638400},
		{"profile budget", Limits{Bytes: 1200000}, 1200000},
		{"profile above default", Limits{Bytes: 1800000}, 1800000},
		{"input smaller", Limits{Input: ptr(100), Reserve: 131072}, 100},
		{"context smaller", Limits{Context: ptr(131172)}, 100},
		{"input minimum", Limits{Input: ptr(99), Context: ptr(131172), Reserve: 131072}, 99},
		{"context minimum", Limits{Input: ptr(101), Context: ptr(131172), Reserve: 131072}, 100},
		{"default minimum", Limits{Input: ptr(2000000), Context: ptr(2200000)}, 1638400},
		{"profile input bound", Limits{Bytes: 1200000, Input: ptr(922000)}, 922000},
		{"profile context bound", Limits{Bytes: 1638400, Context: ptr(1000000)}, 868928},
	} {
		t.Run(tc.name, func(t *testing.T) {
			limit := UsableInputBytes(tc.limits)
			if limit != tc.want {
				t.Fatalf("%d != %d", limit, tc.want)
			}
			for _, n := range []int{tc.want - 1, tc.want, tc.want + 1} {
				if FitsInputBytes(n, tc.limits) != (n <= tc.want) {
					t.Fatalf("boundary %d, limit %d", n, limit)
				}
			}
			var err error
			profileJSON, err = json.Marshal(ProfileCatalog{Profiles: []Profile{{Provider: "fixture", Model: "fixture", Limits: tc.limits}}})
			if err != nil {
				t.Fatal(err)
			}
			if got := RequestInputBytes(Role{Provider: "fixture", Model: "fixture"}); got != tc.want {
				t.Fatalf("request budget = %d, want %d", got, tc.want)
			}
		})
	}
}

func TestProfileEvidenceScope(t *testing.T) {
	t.Parallel()
	for _, p := range Profiles().Profiles {
		ids := map[string]bool{}
		for _, e := range p.Evidence {
			id := e["id"].(string)
			if ids[id] {
				t.Fatal(id)
			}
			ids[id] = true
		}
		for _, q := range p.Qualifications {
			want := "go-live-2026-10-24"
			if p.Provider == "chatgpt" && q.Role == "review" {
				want = "native-go-sol-review-2026-10-24"
			}
			if len(q.EvidenceIDs) != 1 || q.EvidenceIDs[0] != want || !ids[want] {
				t.Fatal(p.ID, q)
			}
		}
	}
	// Public text and JSON are generated from the same row-level scope.
	b, err := json.Marshal(Profiles())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"max_input_tokens":null`) || !strings.Contains(OfficialText(), "review/high [native-go-sol-review-2026-10-24]") {
		t.Fatal(string(b))
	}
}

func TestOfficialTextRecommendedChatGPTDefaults(t *testing.T) {
	t.Parallel()
	const want = "Recommended ChatGPT defaults: Shape gpt-6.1-sol/high, Build gpt-6.1-sol/medium, Review gpt-6.1-terra/medium (omitted roles keep these defaults).\n"
	if !strings.Contains(OfficialText(), "\n"+want) && !strings.HasPrefix(OfficialText(), want) {
		t.Fatalf("OfficialText lacks recommended defaults line %q:\n%s", want, OfficialText())
	}
	if strings.Contains(OfficialText(), "Review gpt-6.1-sol/high (omitted") {
		t.Fatal("OfficialText still recommends Review gpt-6.1-sol/high")
	}
}
