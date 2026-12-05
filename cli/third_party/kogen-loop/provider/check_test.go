package provider

import (
	"context"
	"net/http"
	"reflect"
	"testing"
	"time"

	"github.com/KogenAI/kogen-loop/sys"
)

// checkLoginTraffic asserts the exact auth and model request counts a check made.
func checkLoginTraffic(t *testing.T, f *fake, auth, model int) {
	t.Helper()
	if got := len(f.authRequests()); got != auth {
		t.Fatalf("auth requests = %d, want %d", got, auth)
	}
	if got := len(f.requests()); got != model {
		t.Fatalf("model requests = %d, want %d", got, model)
	}
}

func TestCheckLogin(t *testing.T) {
	t.Parallel()
	t.Run("fresh", func(t *testing.T) {
		t.Parallel()
		f := newFake(t, textAnswer("unexpected model request"))
		e := newEnv(t, f)
		e.saveCreds("chatgpt", e.chatgptCreds("expires_at", e.clk.Now().Unix()+61))
		if err := e.c.CheckLogin(context.Background(), e.s, fixtureRole); err != nil {
			t.Fatal(err)
		}
		checkLoginTraffic(t, f, 0, 0)
		if got := e.readCreds("chatgpt"); got["access_token"] != "fake-access-token" {
			t.Fatalf("saved = %v", got)
		}
	})
	t.Run("near_expiry", func(t *testing.T) {
		t.Parallel()
		// The inclusive 60-second boundary and its adjoining values: 59 and 60 refresh
		// once and save the rotation; 61 is fresh and needs no request.
		for _, tc := range []struct {
			name      string
			expiresIn int64
			refreshes int
		}{
			{"59s", 59, 1},
			{"60s", 60, 1},
			{"61s", 61, 0},
		} {
			t.Run(tc.name, func(t *testing.T) {
				t.Parallel()
				f := newFake(t, textAnswer("unexpected model request")).authScript(tokenAnswer("rotated-access", "rotated-refresh", 3600))
				e := newEnv(t, f)
				e.saveCreds("chatgpt", e.chatgptCreds("expires_at", e.clk.Now().Unix()+tc.expiresIn))
				if err := e.c.CheckLogin(context.Background(), e.s, fixtureRole); err != nil {
					t.Fatal(err)
				}
				checkLoginTraffic(t, f, tc.refreshes, 0)
				saved := e.readCreds("chatgpt")
				if tc.refreshes == 1 {
					auth := f.authRequests()
					if auth[0].Method != http.MethodPost || auth[0].Path != "/api/accounts/oauth/token" || auth[0].Form.Get("grant_type") != "refresh_token" {
						t.Fatalf("auth request = %+v", auth[0])
					}
					if saved["access_token"] != "rotated-access" || saved["refresh_token"] != "rotated-refresh" || saved["expires_at"] != e.clk.Now().Unix()+3600 {
						t.Fatalf("saved = %v", saved)
					}
				} else if saved["access_token"] != "fake-access-token" {
					t.Fatalf("saved = %v", saved)
				}
			})
		}
	})
	t.Run("rejected_refresh", func(t *testing.T) {
		t.Parallel()
		f := newFake(t, textAnswer("unexpected model request")).authScript(jsonAnswer(400, map[string]any{"error": "invalid_grant"}))
		e := newEnv(t, f)
		e.saveCreds("chatgpt", e.chatgptCreds("expires_at", e.clk.Now().Unix()))
		err := e.c.CheckLogin(context.Background(), e.s, fixtureRole)
		se := mustErr(t, err)
		if se.Class != "provider" || se.Reason != "login" || se.Exit != 4 ||
			err.Error() != "provider/login: the ChatGPT sign-in was rejected; run kogen provider login chatgpt" {
			t.Fatalf("%v", se)
		}
		want := map[string]any{"authentication": map[string]any{
			"route": "chatgpt_oauth", "refresh_outcome": "refused", "failure_class": "invalid_grant",
			"http_status": int64(400), "reauthorization_required": true,
		}}
		if !reflect.DeepEqual(se.ProviderFailure, want) {
			t.Fatalf("diagnostics = %v, want %v", se.ProviderFailure, want)
		}
		checkLoginTraffic(t, f, 1, 0)
		if got := e.readCreds("chatgpt"); got["access_token"] != "fake-access-token" {
			t.Fatalf("saved = %v", got)
		}
	})
	t.Run("missing", func(t *testing.T) {
		t.Parallel()
		f := newFake(t, textAnswer("unexpected model request"))
		e := newEnv(t, f)
		err := e.c.CheckLogin(context.Background(), e.s, fixtureRole)
		se := mustErr(t, err)
		offline := mustErr(t, RequireLogin(e.home, []Role{fixtureRole}))
		if err.Error() != offline.Error() || se.Exit != offline.Exit {
			t.Fatalf("online %v (exit %d), offline %v (exit %d)", se, se.Exit, offline, offline.Exit)
		}
		want := map[string]any{"authentication": map[string]any{
			"route": "chatgpt_oauth", "refresh_outcome": "not_attempted", "failure_class": "credential_unavailable",
			"reauthorization_required": true,
		}}
		if !reflect.DeepEqual(se.ProviderFailure, want) {
			t.Fatalf("diagnostics = %v, want %v", se.ProviderFailure, want)
		}
		checkLoginTraffic(t, f, 0, 0)
	})
}

func TestCheckLoginPreflight(t *testing.T) {
	t.Parallel()
	t.Run("unknown_provider", func(t *testing.T) {
		t.Parallel()
		f := newFake(t, textAnswer("unexpected model request"))
		e := newEnv(t, f)
		e.saveCreds("chatgpt", e.chatgptCreds())
		se := mustErr(t, e.c.CheckLogin(context.Background(), e.s, Role{Provider: "nobody", Model: "fixture"}))
		if se.Class != "provider" || se.Reason != "refused" || se.Exit != 4 || se.Detail != "unknown provider nobody" {
			t.Fatalf("%v", se)
		}
		checkLoginTraffic(t, f, 0, 0)
	})
	t.Run("invalid_seam", func(t *testing.T) {
		t.Parallel()
		f := newFake(t, textAnswer("unexpected model request"))
		e := newEnv(t, f)
		e.saveCreds("chatgpt", e.chatgptCreds())
		e.s = sys.NewWith([]string{"HOME=" + e.home, "KOGEN_PROVIDER_URL=http://127.0.0.1", "KOGEN_AUTH_URL=" + f.srv.URL}, e.home)
		se := mustErr(t, e.c.CheckLogin(context.Background(), e.s, fixtureRole))
		if se.Class != "environment" || se.Reason != "invalid_test_seam" || se.Exit != 3 ||
			se.Detail != "KOGEN_PROVIDER_URL must be http://127.0.0.1:<port> or http://localhost:<port>" {
			t.Fatalf("%v", se)
		}
		checkLoginTraffic(t, f, 0, 0)
	})
	t.Run("missing_base_url", func(t *testing.T) {
		t.Parallel()
		f := newFake(t, textAnswer("unexpected model request"))
		e := newEnv(t, f)
		se := mustErr(t, e.c.CheckLogin(context.Background(), e.s, Role{Provider: "openai-compatible", Model: "fixture"}))
		if se.Class != "provider" || se.Reason != "refused" || se.Exit != 4 ||
			se.Detail != "openai-compatible needs base_url in .kogen/project.yaml" {
			t.Fatalf("%v", se)
		}
		checkLoginTraffic(t, f, 0, 0)
	})
	t.Run("messages_compatible_seam", func(t *testing.T) {
		t.Parallel()
		f := newFake(t, textAnswer("unexpected model request"))
		e := newEnv(t, f)
		se := mustErr(t, e.c.CheckLogin(context.Background(), e.s, Role{Provider: "messages-compatible", Model: "fixture", BaseURL: "http://127.0.0.1:9"}))
		if se.Class != "provider" || se.Reason != "refused" || se.Exit != 4 ||
			se.Detail != "messages-compatible is sent only to the role's base_url; KOGEN_PROVIDER_URL is not used for it, unset it" {
			t.Fatalf("%v", se)
		}
		checkLoginTraffic(t, f, 0, 0)
	})
	t.Run("invalid_budget", func(t *testing.T) {
		t.Parallel()
		f := newFake(t, textAnswer("unexpected model request"))
		e := newEnv(t, f)
		e.saveCreds("chatgpt", e.chatgptCreds())
		e.c.ResponseBudget = time.Second - 1
		se := mustErr(t, e.c.CheckLogin(context.Background(), e.s, fixtureRole))
		if se.Class != "provider" || se.Reason != "refused" || se.Exit != 4 ||
			se.Detail != "response budget must be zero or between 1s and 30m0s" {
			t.Fatalf("%v", se)
		}
		checkLoginTraffic(t, f, 0, 0)
	})
	t.Run("spent_budget", func(t *testing.T) {
		t.Parallel()
		f := newFake(t, textAnswer("unexpected model request"))
		e := newEnv(t, f)
		e.saveCreds("chatgpt", e.chatgptCreds("expires_at", e.clk.Now().Unix()))
		e.c.ResponseBudget = 5 * time.Second
		f.authScript(func(w http.ResponseWriter, r *http.Request) {
			e.clk.advance(5 * time.Second)
			tokenAnswer("rotated-access", "rotated-refresh", 3600)(w, r)
		})
		se := mustErr(t, e.c.CheckLogin(context.Background(), e.s, fixtureRole))
		if se.Class != "provider" || se.Reason != "unavailable" || se.Exit != 4 ||
			se.Detail != "ChatGPT response wait exceeded 5s" {
			t.Fatalf("%v", se)
		}
		checkLoginTraffic(t, f, 1, 0)
		if got := e.readCreds("chatgpt"); got["access_token"] != "fake-access-token" {
			t.Fatalf("saved = %v", got)
		}
	})
}

func TestCheckLoginBudgetBoundaries(t *testing.T) {
	for _, tc := range []struct {
		budget time.Duration
		valid  bool
	}{
		{0, true}, {time.Second - 1, false}, {time.Second, true},
		{ResponseBudget, true}, {ResponseBudget + 1, false},
	} {
		t.Run(tc.budget.String(), func(t *testing.T) {
			f := newFake(t, textAnswer("unexpected model request"))
			e := newEnv(t, f)
			e.saveCreds("chatgpt", e.chatgptCreds("expires_at", e.clk.Now().Unix()+61))
			e.c.ResponseBudget = tc.budget
			err := e.c.CheckLogin(context.Background(), e.s, fixtureRole)
			if tc.valid && err != nil {
				t.Fatal(err)
			}
			if !tc.valid {
				se := mustErr(t, err)
				if se.Reason != "refused" || se.Detail != "response budget must be zero or between 1s and 30m0s" {
					t.Fatalf("%v", se)
				}
			}
			checkLoginTraffic(t, f, 0, 0)
		})
	}
}

func TestCheckLoginCompatibleOrigin(t *testing.T) {
	f := newFake(t, textAnswer("unexpected model request"))
	e := newEnv(t, f)
	role := Role{Provider: "openai-compatible", BaseURL: "https://models.example/v1/"}
	// An optional key is not required.
	if err := e.c.CheckLogin(context.Background(), e.s, role); err != nil {
		t.Fatal(err)
	}
	e.saveCreds("openai-compatible", map[string]any{"provider": "openai-compatible", "api_key": "secret", "origin": "https://models.example"})
	if err := e.c.CheckLogin(context.Background(), e.s, role); err != nil {
		t.Fatal(err)
	}
	role.BaseURL = "https://other.example/v1"
	se := mustErr(t, e.c.CheckLogin(context.Background(), e.s, role))
	if se.Reason != "refused" || se.Detail != "the saved OpenAI-compatible key belongs to https://models.example but this request goes to https://other.example; no key was sent. Log in again for that origin or use the saved one" {
		t.Fatalf("%v", se)
	}
	checkLoginTraffic(t, f, 0, 0)
}
