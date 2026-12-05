package provider

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func tokenAnswer(access, refresh string, expires int64) handler {
	body := map[string]any{"access_token": access, "expires_in": expires}
	if refresh != "" {
		body["refresh_token"] = refresh
	}
	return jsonAnswer(200, body)
}

func unauthorized() handler {
	return jsonAnswer(401, map[string]any{"error": map[string]any{"code": "unauthorized", "type": "authentication_error", "message": "rejected"}})
}

func bearer(r recorded) string { return r.Header.Get("Authorization") }

func lockFile(e *env, name string) string {
	return filepath.Join(e.home, ".kogen", "credentials", name+".lock")
}

func mustNotExist(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Lstat(path); err == nil {
		t.Fatalf("%s exists", path)
	}
}

// features/08-chatgpt: an expired access token is refreshed and the rotated refresh token is saved (GPT-6).
func TestExpiredChatGPTTokenIsRefreshedAndRotationSaved(t *testing.T) {
	t.Parallel()
	f := newFake(t, textAnswer("ok")).authScript(tokenAnswer("rotated-access", "rotated-refresh", 3600))
	e := newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds("expires_at", e.clk.Now().Unix()+30, "email", "u@example.com", "scope", "openid", "extra", "kept"))
	obs := &observer{}
	if _, err := e.c.Respond(context.Background(), e.s, Request{Role: fixtureRole, Instructions: "fixture"}, obs); err != nil {
		t.Fatal(err)
	}
	if recs := obs.records(); len(recs) != 1 || !reflect.DeepEqual(recs[0]["authentication"], map[string]any{"route": "chatgpt_oauth", "refresh_outcome": "accepted"}) {
		t.Fatalf("authentication = %v", recs)
	}
	auth := f.authRequests()
	if len(auth) != 1 || auth[0].Path != "/api/accounts/oauth/token" {
		t.Fatalf("auth requests = %+v", auth)
	}
	want := map[string][]string{"grant_type": {"refresh_token"}, "client_id": {"oaiapp_fixture"}, "refresh_token": {"fake-refresh-token"}, "resource": {"https://api.openai.com/v1"}}
	if !reflect.DeepEqual(map[string][]string(auth[0].Form), want) {
		t.Fatalf("refresh form = %v (no scope is sent)", auth[0].Form)
	}
	if auth[0].Header.Get("Accept") != "application/json" || auth[0].Header.Get("Content-Type") != "application/x-www-form-urlencoded" || auth[0].Header.Get("User-Agent") != "" {
		t.Fatalf("refresh headers = %v", auth[0].Header)
	}
	if bearer(f.requests()[0]) != "Bearer rotated-access" {
		t.Fatal("the new access token was not used")
	}
	saved := e.readCreds("chatgpt")
	if saved["access_token"] != "rotated-access" || saved["refresh_token"] != "rotated-refresh" || saved["email"] != "u@example.com" || saved["extra"] != "kept" || saved["client_id"] != "oaiapp_fixture" || saved["scope"] != "openid" {
		t.Fatalf("saved = %v", saved)
	}
	if saved["expires_at"] != e.clk.Now().Unix()+3600 {
		t.Fatalf("expires_at = %v", saved["expires_at"])
	}
	if st, _ := os.Stat(e.credPath("chatgpt")); st.Mode().Perm() != 0o600 {
		t.Fatal("mode")
	}
	mustNotExist(t, lockFile(e, "chatgpt"))
}

func TestRefreshKeepsOldRefreshTokenWhenNotRotated(t *testing.T) {
	t.Parallel()
	f := newFake(t, textAnswer("ok")).authScript(tokenAnswer("a2", "", 0))
	e := newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds("expires_at", int64(0)))
	// expires_in 0 is an integer, so it is honoured; a missing one defaults to an hour.
	if _, err := e.respond(Request{}); err != nil {
		t.Fatal(err)
	}
	if got := e.readCreds("chatgpt"); got["refresh_token"] != "fake-refresh-token" || got["expires_at"] != e.clk.Now().Unix() {
		t.Fatalf("saved = %v", got)
	}
	f2 := newFake(t, textAnswer("ok")).authScript(jsonAnswer(200, map[string]any{"access_token": "a3"}))
	e2 := newEnv(t, f2)
	e2.saveCreds("chatgpt", e2.chatgptCreds("expires_at", int64(0)))
	e2.respond(Request{})
	if got := e2.readCreds("chatgpt"); got["expires_at"] != e2.clk.Now().Unix()+3600 {
		t.Fatalf("default expiry = %v", got["expires_at"])
	}
}

// features/08-chatgpt: a 401 refreshes once and retries once.
func TestUnauthorizedRefreshesOnceThenRetries(t *testing.T) {
	t.Parallel()
	f := newFake(t, unauthorized(), textAnswer("ok")).authScript(tokenAnswer("rotated-access", "rotated-refresh", 3600))
	e := newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds())
	obs := &observer{}
	resp, err := e.c.Respond(context.Background(), e.s, Request{Role: fixtureRole, Instructions: "fixture"}, obs)
	if err != nil || len(resp.Items) != 1 {
		t.Fatal(err)
	}
	reqs := f.requests()
	if len(reqs) != 2 || len(f.authRequests()) != 1 || bearer(reqs[0]) != "Bearer fake-access-token" || bearer(reqs[1]) != "Bearer rotated-access" {
		t.Fatalf("%d requests, %d refreshes: %q %q", len(reqs), len(f.authRequests()), bearer(reqs[0]), bearer(reqs[len(reqs)-1]))
	}
	if len(e.clk.slept()) != 0 {
		t.Fatal("the retry after a refresh waits for nothing")
	}
	recs := obs.records()
	if len(recs) != 2 {
		t.Fatalf("%d records", len(recs))
	}
	for i, rec := range recs {
		if !reflect.DeepEqual(rec["authentication"], map[string]any{"route": "chatgpt_oauth", "refresh_outcome": "accepted"}) {
			t.Fatalf("record %d authentication = %v", i, rec["authentication"])
		}
	}
}

// provider_diagnostics_test: context and login wrappers preserve known response metadata
// (the second 401 is rejected without a second refresh).
func TestSecond401IsRejectedWithDiagnostics(t *testing.T) {
	t.Parallel()
	f := newFake(t, unauthorized(), unauthorized(), textAnswer("never")).authScript(tokenAnswer("rotated-access", "rotated-refresh", 3600))
	e := newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds())
	_, err := e.respond(Request{})
	se := mustErr(t, err)
	if se.Reason != "login" || se.Exit != 4 || se.Detail != "the ChatGPT sign-in was rejected" {
		t.Fatalf("err = %v", se)
	}
	if !reflect.DeepEqual(se.ProviderFailure, map[string]any{"code": "unauthorized", "type": "authentication_error", "http_status": int64(401),
		"authentication": map[string]any{"route": "chatgpt_oauth", "refresh_outcome": "accepted"}}) {
		t.Fatalf("provider failure = %v", se.ProviderFailure)
	}
	if len(f.authRequests()) != 1 || len(f.requests()) != 2 {
		t.Fatalf("%d refreshes, %d requests", len(f.authRequests()), len(f.requests()))
	}
}

// features/08-chatgpt: a rejected access token and refresh token ask for a new login.
func TestRejectedTokenAndRejectedRefreshAskForNewLogin(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		answer handler
		detail string
		class  string
		status int64
		reauth bool
	}{
		{"invalid_grant", jsonAnswer(400, map[string]any{"error": "invalid_grant"}), "the ChatGPT sign-in was rejected; run kogen provider login chatgpt", "invalid_grant", 400, true},
		{"http_error", jsonAnswer(500, map[string]any{}), "the ChatGPT sign-in was rejected", "http_error", 500, false},
		{"invalid_response", jsonAnswer(200, map[string]any{}), "the ChatGPT sign-in was rejected", "invalid_response", 200, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newFake(t, unauthorized(), textAnswer("never")).authScript(tc.answer)
			e := newEnv(t, f)
			bytes := mustEncode(e.chatgptCreds())
			e.saveCreds("chatgpt", e.chatgptCreds())
			_, err := e.respond(Request{})
			se := mustErr(t, err)
			if se.Detail != tc.detail || se.ProviderFailure["http_status"] != int64(401) {
				t.Fatalf("err = %v", se)
			}
			auth := map[string]any{"route": "chatgpt_oauth", "refresh_outcome": "refused", "failure_class": tc.class, "http_status": tc.status}
			if tc.reauth {
				auth["reauthorization_required"] = true
			}
			if !reflect.DeepEqual(se.ProviderFailure["authentication"], auth) {
				t.Fatalf("authentication = %v", se.ProviderFailure["authentication"])
			}
			got, _ := os.ReadFile(e.credPath("chatgpt"))
			if string(got) != string(bytes) || len(f.requests()) != 1 {
				t.Fatal("credentials changed or the request was retried")
			}
			mustNotExist(t, lockFile(e, "chatgpt"))
		})
	}
}

func TestProactiveRefreshFailures(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		answer handler
		detail string
		class  string
		status int64
		reauth bool
	}{
		{"invalid_grant", jsonAnswer(400, map[string]any{"error": "invalid_grant"}), "the ChatGPT sign-in was rejected; run kogen provider login chatgpt", "invalid_grant", 400, true},
		{"temporarily_unavailable", jsonAnswer(503, map[string]any{"error": "temporarily_unavailable"}), "the ChatGPT sign-in expired and could not be refreshed", "temporarily_unavailable", 503, false},
		{"no token", jsonAnswer(200, map[string]any{}), "the ChatGPT sign-in expired and could not be refreshed", "invalid_response", 200, false},
		{"nested reused", jsonAnswer(401, map[string]any{"error": map[string]any{"code": "refresh_token_reused"}}), "the ChatGPT sign-in expired and could not be refreshed; run kogen provider login chatgpt", "refresh_token_reused", 401, true},
		{"unknown code", jsonAnswer(503, map[string]any{"error": map[string]any{"code": "unrecognized_code"}}), "the ChatGPT sign-in expired and could not be refreshed", "http_error", 503, false},
		{"refresh_token_expired", jsonAnswer(400, map[string]any{"error": "refresh_token_expired"}), "the ChatGPT sign-in expired and could not be refreshed; run kogen provider login chatgpt", "refresh_token_expired", 400, true},
		{"refresh_token_invalidated", jsonAnswer(400, map[string]any{"error": "refresh_token_invalidated"}), "the ChatGPT sign-in expired and could not be refreshed; run kogen provider login chatgpt", "refresh_token_invalidated", 400, true},
		{"server_error", jsonAnswer(400, map[string]any{"error": "server_error"}), "the ChatGPT sign-in expired and could not be refreshed", "server_error", 400, false},
		{"invalid_request", jsonAnswer(400, map[string]any{"error": "invalid_request"}), "the ChatGPT sign-in expired and could not be refreshed", "invalid_request", 400, false},
		{"invalid_client", jsonAnswer(400, map[string]any{"error": "invalid_client"}), "the ChatGPT sign-in expired and could not be refreshed", "invalid_client", 400, false},
		{"unauthorized_client", jsonAnswer(400, map[string]any{"error": "unauthorized_client"}), "the ChatGPT sign-in expired and could not be refreshed", "unauthorized_client", 400, false},
		{"unsupported_grant_type", jsonAnswer(400, map[string]any{"error": "unsupported_grant_type"}), "the ChatGPT sign-in expired and could not be refreshed", "unsupported_grant_type", 400, false},
		{"invalid_scope", jsonAnswer(400, map[string]any{"error": "invalid_scope"}), "the ChatGPT sign-in expired and could not be refreshed", "invalid_scope", 400, false},
		{"malformed code", jsonAnswer(400, map[string]any{"error": map[string]any{"code": 42}}), "the ChatGPT sign-in expired and could not be refreshed", "http_error", 400, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			f := newFake(t, textAnswer("never")).authScript(tc.answer)
			e := newEnv(t, f)
			e.saveCreds("chatgpt", e.chatgptCreds("expires_at", int64(0)))
			before, _ := os.ReadFile(e.credPath("chatgpt"))
			_, err := e.respond(Request{})
			se := mustErr(t, err)
			if se.Reason != "login" || se.Exit != 4 || se.Detail != tc.detail {
				t.Fatalf("err = %v", se)
			}
			auth := map[string]any{"route": "chatgpt_oauth", "refresh_outcome": "refused", "failure_class": tc.class, "http_status": tc.status}
			if tc.reauth {
				auth["reauthorization_required"] = true
			}
			if !reflect.DeepEqual(se.ProviderFailure["authentication"], auth) {
				t.Fatalf("authentication = %v", se.ProviderFailure["authentication"])
			}
			after, _ := os.ReadFile(e.credPath("chatgpt"))
			if string(before) != string(after) || len(f.requests()) != 0 {
				t.Fatal("credentials changed or a request was sent")
			}
			mustNotExist(t, lockFile(e, "chatgpt"))
		})
	}
}

func TestInvalidGrantAfterAcceptedSessionIsRejectedNotExpired(t *testing.T) {
	t.Parallel()
	// The server may answer with the OAuth error in a 200-less body of any status.
	f := newFake(t, textAnswer("never")).authScript(jsonAnswer(401, map[string]any{"error": "invalid_grant"}))
	e := newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds("expires_at", int64(0)))
	_, err := e.respond(Request{})
	if mustErr(t, err).Detail != "the ChatGPT sign-in was rejected; run kogen provider login chatgpt" {
		t.Fatal(err)
	}
}

// features/08-chatgpt: two commands that start at once with an expired access token
// refresh it once (GPT-3 lock, re-read under the lock).
func TestConcurrentProactiveRefreshHappensOnceUnderTheLock(t *testing.T) {
	t.Parallel()
	for _, name := range []string{"chatgpt", "supergrok"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var mu sync.Mutex
			refreshes := 0
			waiting := make(chan struct{})
			var waitingOnce sync.Once
			slow := func(w http.ResponseWriter, r *http.Request) {
				mu.Lock()
				refreshes++
				mu.Unlock()
				<-waiting // the other client has observed the held refresh lock
				tokenAnswer("rotated-access", "rotated-refresh", 3600)(w, r)
			}
			f := newFake(t, textAnswer("a"), textAnswer("b"))
			f.authAll = slow
			e := newEnv(t, f).realClock()
			role := fixtureRole
			if name == "supergrok" {
				e.saveCreds(name, e.supergrokCreds("expires_at", int64(0)))
				role = grokRole
			} else {
				e.saveCreds(name, e.chatgptCreds("expires_at", int64(0)))
			}
			var wg sync.WaitGroup
			errs := make([]error, 2)
			for i := range errs {
				wg.Add(1)
				go func() {
					defer wg.Done()
					c := &Client{Version: e.c.Version, ResponseBudget: 20 * time.Second} // two Kogens: separate clients, one home
					c.Sleep = func(ctx context.Context, d time.Duration) error {
						waitingOnce.Do(func() { close(waiting) })
						timer := time.NewTimer(d)
						defer timer.Stop()
						select {
						case <-timer.C:
							return nil
						case <-ctx.Done():
							return ctx.Err()
						}
					}
					_, errs[i] = c.Respond(context.Background(), e.s, Request{Role: role, Instructions: "p"}, nil)
				}()
			}
			wg.Wait()
			for _, err := range errs {
				if err != nil {
					t.Fatal(err)
				}
			}
			if refreshes != 1 {
				t.Fatalf("%d refresh requests, want 1", refreshes)
			}
			for _, r := range f.requests() {
				if bearer(r) != "Bearer rotated-access" {
					t.Fatalf("a request used %q", bearer(r))
				}
			}
			if e.readCreds(name)["refresh_token"] != "rotated-refresh" {
				t.Fatal("rotation not saved")
			}
			mustNotExist(t, lockFile(e, name))
		})
	}
}

func TestRefreshWaitsForAHeldLockAndUsesTheNewerToken(t *testing.T) {
	t.Parallel()
	f := newFake(t, textAnswer("ok"))
	e := newEnv(t, f).realClock()
	e.saveCreds("chatgpt", e.chatgptCreds("expires_at", int64(0)))
	p, _ := Lookup("chatgpt")
	held, err := Locker{}.Acquire(lockPath(e.home, p))
	if err != nil {
		t.Fatal(err)
	}
	e.c.Sleep = func(ctx context.Context, d time.Duration) error {
		// withLock calls Sleep only after observing the held lock.
		e.saveCreds("chatgpt", e.chatgptCreds("access_token", "other-process-access", "expires_at", time.Now().Unix()+3600))
		held.Release()
		return nil
	}
	e.c.ResponseBudget = 10 * time.Second
	if _, err := e.respond(Request{}); err != nil {
		t.Fatal(err)
	}
	if len(f.authRequests()) != 0 || bearer(f.requests()[0]) != "Bearer other-process-access" {
		t.Fatalf("%d refreshes, bearer %q", len(f.authRequests()), bearer(f.requests()[0]))
	}
}

func TestStaleLockOfADeadProcessDoesNotBlockRefresh(t *testing.T) {
	t.Parallel()
	f := newFake(t, textAnswer("ok")).authScript(tokenAnswer("rotated-access", "rotated-refresh", 3600))
	e := newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds("expires_at", int64(0)))
	os.WriteFile(lockFile(e, "chatgpt"), []byte("2147483647\n"), 0o644)
	if _, err := e.respond(Request{}); err != nil || len(f.authRequests()) != 1 {
		t.Fatalf("%v, %d refreshes", err, len(f.authRequests()))
	}
	mustNotExist(t, lockFile(e, "chatgpt"))
}

func TestAfter401AnotherProcessAlreadyRefreshed(t *testing.T) {
	t.Parallel()
	f := newFake(t, nil, textAnswer("ok"))
	e := newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds())
	f.provSeq[0] = func(w http.ResponseWriter, r *http.Request) {
		e.saveCreds("chatgpt", e.chatgptCreds("access_token", "newer-access"))
		unauthorized()(w, r)
	}
	if _, err := e.respond(Request{}); err != nil {
		t.Fatal(err)
	}
	if len(f.authRequests()) != 0 || bearer(f.requests()[1]) != "Bearer newer-access" {
		t.Fatalf("%d refreshes, %q", len(f.authRequests()), bearer(f.requests()[1]))
	}
}

// supergrok_test: refresh rotates privately, re-reads newer credentials under the lock and
// defaults expiry.
func TestSuperGrokRefreshRotatesPrivately(t *testing.T) {
	t.Parallel()
	f := newFake(t).authScript(jsonAnswer(200, map[string]any{"access_token": "new-access", "refresh_token": "new-refresh"}))
	e := newEnv(t, f)
	e.saveCreds("supergrok", e.supergrokCreds("expires_at", int64(0)))
	info, _ := Lookup("supergrok")
	k := e.c.newCall(context.Background(), e.s, info, 3*time.Second)
	defer k.cancel()
	got, err := k.accessToken()
	if err != nil || got != "new-access" {
		t.Fatalf("%q %v", got, err)
	}
	saved := e.readCreds("supergrok")
	if saved["refresh_token"] != "new-refresh" || saved["expires_at"] != e.clk.Now().Unix()+3600 {
		t.Fatalf("saved = %v", saved)
	}
	again, err := k.refreshed("synthetic-access", refreshAfter401)
	if err != nil || again != "new-access" {
		t.Fatalf("%q %v", again, err)
	}
	auth := f.authRequests()
	if len(auth) != 1 {
		t.Fatalf("%d auth requests", len(auth))
	}
	want := map[string][]string{"grant_type": {"refresh_token"}, "refresh_token": {"synthetic-refresh"}, "client_id": {"synthetic-client"}}
	if !reflect.DeepEqual(map[string][]string(auth[0].Form), want) || auth[0].Path != "/oauth2/token" {
		t.Fatalf("form = %v", auth[0].Form)
	}
	if auth[0].Header.Get("User-Agent") != "kogen/dev+12345678" {
		t.Fatalf("user agent = %q", auth[0].Header.Get("User-Agent"))
	}
	if st, _ := os.Stat(e.credPath("supergrok")); st.Mode().Perm() != 0o600 {
		t.Fatal("mode")
	}
	mustNotExist(t, lockFile(e, "supergrok"))
	if saved["referrer"] != "kogen" || saved["scope"] != "api:access" {
		t.Fatal("other fields lost")
	}
}

// supergrok_test: refresh failure retains earlier bytes.
func TestSuperGrokRefreshFailureRetainsEarlierBytes(t *testing.T) {
	t.Parallel()
	cases := []struct {
		reason refreshReason
		name   string
		code   string
		detail string
	}{
		{refreshProactive, "proactive", "temporarily_unavailable", "the SuperGrok sign-in expired and could not be refreshed"},
		{refreshProactive, "proactive", "invalid_grant", "the SuperGrok sign-in was rejected"},
		{refreshAfter401, "after_401", "temporarily_unavailable", "the SuperGrok sign-in was rejected"},
	}
	for _, tc := range cases {
		t.Run(tc.name+"/"+tc.code, func(t *testing.T) {
			t.Parallel()
			f := newFake(t).authScript(jsonAnswer(400, map[string]any{"error": tc.code}))
			e := newEnv(t, f)
			e.saveCreds("supergrok", e.supergrokCreds("expires_at", int64(0)))
			before, _ := os.ReadFile(e.credPath("supergrok"))
			info, _ := Lookup("supergrok")
			k := e.c.newCall(context.Background(), e.s, info, 3*time.Second)
			defer k.cancel()
			_, err := k.refreshed("synthetic-access", tc.reason)
			if se := mustErr(t, err); se.Detail != tc.detail+"; run kogen provider login supergrok" || se.Reason != "login" || se.Exit != 4 {
				t.Fatalf("err = %v", err)
			}
			after, _ := os.ReadFile(e.credPath("supergrok"))
			if string(before) != string(after) {
				t.Fatal("bytes changed")
			}
			mustNotExist(t, lockFile(e, "supergrok"))
		})
	}
}

// supergrok_test: SuperGrok workers refresh once after 401 and preserve routed attempt identity.
func TestSuperGrokWorkersRefreshOnceAfter401(t *testing.T) {
	t.Parallel()
	f := newFake(t, jsonAnswer(401, map[string]any{"error": map[string]any{"code": "unauthorized"}}), textAnswer("completed")).
		authScript(jsonAnswer(200, map[string]any{"access_token": "new-access", "expires_in": int64(60)}))
	e := newEnv(t, f)
	e.saveCreds("supergrok", e.supergrokCreds())
	obs := &observer{}
	resp, err := e.c.Respond(context.Background(), e.s, Request{Role: grokRole, Instructions: "policy", Single: true}, obs)
	if err != nil || len(resp.Items) == 0 {
		t.Fatal(err)
	}
	reqs := f.requests()
	if len(reqs) != 2 || len(f.authRequests()) != 1 {
		t.Fatalf("%d requests, %d refreshes", len(reqs), len(f.authRequests()))
	}
	// A short-lived grant still gets exactly one retry with the refreshed token.
	if bearer(reqs[1]) != "Bearer new-access" {
		t.Fatalf("retry bearer = %q", bearer(reqs[1]))
	}
	recs := obs.records()
	if recs[len(recs)-1]["provider"] != "supergrok" || recs[len(recs)-1]["cache"].(map[string]any)["status"] != "applied" {
		t.Fatalf("record = %v", recs)
	}
	if e.readCreds("supergrok")["refresh_token"] != "synthetic-refresh" {
		t.Fatal("an omitted rotation must keep the old refresh token")
	}
}

func TestSuperGrokSecond401IsRejected(t *testing.T) {
	t.Parallel()
	f := newFake(t, unauthorized(), unauthorized()).authScript(tokenAnswer("new-access", "", 3600))
	e := newEnv(t, f)
	e.saveCreds("supergrok", e.supergrokCreds())
	_, err := e.respond(Request{Role: grokRole})
	se := mustErr(t, err)
	if se.Detail != "the SuperGrok sign-in was rejected; run kogen provider login supergrok" || se.ProviderFailure["http_status"] != int64(401) || len(f.authRequests()) != 1 {
		t.Fatalf("err = %v", se)
	}
	if strings.Contains(se.Render(), "synthetic-access") {
		t.Fatal("token in output")
	}
}

func TestRefreshEvidenceWhenNewerCredentialIsAdoptedAfterProactiveRefresh(t *testing.T) {
	var e *env
	first := func(w http.ResponseWriter, r *http.Request) {
		e.saveCreds("chatgpt", e.chatgptCreds("access_token", "other-process-access"))
		unauthorized()(w, r)
	}
	f := newFake(t, first, textAnswer("ok")).authScript(tokenAnswer("rotated-access", "rotated-refresh", 3600))
	e = newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds("expires_at", int64(0)))
	obs := &observer{}
	if _, err := e.c.Respond(context.Background(), e.s, Request{Role: fixtureRole, Instructions: "fixture"}, obs); err != nil {
		t.Fatal(err)
	}
	recs := obs.records()
	want := map[string]any{"route": "chatgpt_oauth", "refresh_outcome": "not_attempted"}
	if len(recs) != 2 || !reflect.DeepEqual(recs[0]["authentication"], want) || !reflect.DeepEqual(recs[1]["authentication"], want) {
		t.Fatalf("records: %v", recs)
	}
	if len(f.authRequests()) != 1 || bearer(f.requests()[1]) != "Bearer other-process-access" {
		t.Fatal("unexpected exchange or credential")
	}
}

func TestAcceptedRefreshWithCredentialSaveFailure(t *testing.T) {
	var e *env
	f := newFake(t, textAnswer("never")).authScript(func(w http.ResponseWriter, r *http.Request) {
		dir := filepath.Dir(e.credPath("chatgpt"))
		if err := os.Rename(dir, dir+"-moved"); err != nil {
			t.Error(err)
			return
		}
		if err := os.WriteFile(dir, []byte("block directory"), 0600); err != nil {
			t.Error(err)
			return
		}
		tokenAnswer("rotated-access", "rotated-refresh", 3600)(w, r)
	})
	e = newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds("expires_at", int64(0)))
	obs := &observer{}
	_, err := e.c.Respond(context.Background(), e.s, Request{Role: fixtureRole, Instructions: "fixture"}, obs)
	se := mustErr(t, err)
	want := map[string]any{"route": "chatgpt_oauth", "refresh_outcome": "accepted", "failure_class": "local_stop"}
	if !reflect.DeepEqual(se.ProviderFailure["authentication"], want) || len(obs.records()) != 0 || len(f.authRequests()) != 1 || len(f.requests()) != 0 {
		t.Fatalf("failure %v, attempts %v", se, obs.records())
	}
}

func TestAuthenticationEvidenceForMissingAndManagedCredentials(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		creds                map[string]any
		route, class, detail string
		reauth               bool
	}{
		{"missing", nil, "chatgpt_oauth", "credential_unavailable", "not signed in; run kogen provider login chatgpt", true},
		{"invalid managed", map[string]any{"mode": "managed_access", "provider": "chatgpt"}, "managed_access", "local_stop", "managed access snapshot cannot be used: access_token", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFake(t, textAnswer("never"))
			e := newEnv(t, f)
			if tc.creds != nil {
				e.saveCreds("chatgpt", tc.creds)
			}
			obs := &observer{}
			_, err := e.c.Respond(context.Background(), e.s, Request{Role: fixtureRole, Instructions: "fixture"}, obs)
			se := mustErr(t, err)
			want := map[string]any{"route": tc.route, "refresh_outcome": "not_attempted", "failure_class": tc.class}
			if tc.reauth {
				want["reauthorization_required"] = true
			}
			if se.Detail != tc.detail || !reflect.DeepEqual(se.ProviderFailure["authentication"], want) || len(obs.records()) != 0 || len(f.authRequests()) != 0 || len(f.requests()) != 0 {
				t.Fatalf("failure = %+v, records = %v", se, obs.records())
			}
		})
	}
}

func TestRefreshTimeExcludedFromAttemptAndSnapshotsRemainDistinct(t *testing.T) {
	var e *env
	f := newFake(t, unauthorized(), textAnswer("ok")).authScript(func(w http.ResponseWriter, r *http.Request) {
		e.clk.advance(5 * time.Second)
		tokenAnswer("rotated-access", "rotated-refresh", 3600)(w, r)
	})
	e = newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds())
	obs := &observer{}
	if _, err := e.c.Respond(context.Background(), e.s, Request{Role: fixtureRole, Instructions: "fixture"}, obs); err != nil {
		t.Fatal(err)
	}
	recs := obs.records()
	if len(recs) != 2 || recs[0]["wall_ms"] != int64(0) || recs[1]["request_offset_ms"] != int64(5000) {
		t.Fatalf("records = %v", recs)
	}
	first := recs[0]["authentication"].(map[string]any)
	second := recs[1]["authentication"].(map[string]any)
	first["refresh_outcome"] = "changed by observer"
	if second["refresh_outcome"] != "accepted" {
		t.Fatal("attempts share authentication map")
	}
}
