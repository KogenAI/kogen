package provider

import (
	"errors"
	"net/url"
	"os"
	"strconv"
	"time"

	"github.com/KogenAI/kogen-loop/sys"
)

const (
	chatgptScope    = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
	chatgptResource = "https://api.openai.com/v1"
	chatgptRedirect = "http://127.0.0.1:1455/auth/callback"

	supergrokClient = "b1a00492-073a-47ea-816f-4c329264a828"
	supergrokScope  = "openid profile email offline_access grok-cli:access api:access"
)

type refreshReason int

const (
	refreshProactive refreshReason = iota
	refreshAfter401
)

// refreshClasses is the exact allowlist of token-endpoint OAuth error codes that become the
// bounded failure class of a native ChatGPT refresh refusal. Only a well-typed code on this
// list is recorded as itself; anything else falls back to a local class.
var refreshClasses = map[string]bool{
	"invalid_grant":             true,
	"refresh_token_expired":     true,
	"refresh_token_reused":      true,
	"refresh_token_invalidated": true,
	"temporarily_unavailable":   true,
	"server_error":              true,
	"invalid_request":           true,
	"invalid_client":            true,
	"unauthorized_client":       true,
	"unsupported_grant_type":    true,
	"invalid_scope":             true,
}

// reauthClasses are the recorded refresh causes that establish the sign-in must be made
// again. No other cause (a bare inference 401, an unclassified HTTP error, malformed or
// unknown provider data, or a local/transport stop) suggests reauthorization.
var reauthClasses = map[string]bool{
	"invalid_grant":             true,
	"refresh_token_expired":     true,
	"refresh_token_reused":      true,
	"refresh_token_invalidated": true,
}

func (k *call) unix() int64 { return k.c.now().Unix() }

// accessToken is the access token to use now, refreshed first when it expires within 60
// seconds (GPT-6).
func (k *call) accessToken() (string, error) {
	if err := k.check(); err != nil {
		return "", err
	}
	if k.info.key {
		// An API key does not expire or refresh. An optional key may be absent: "" sends no
		// Authorization header. A compatible key is bound to the origin it was saved for.
		if k.info.external() {
			return k.compatibleToken()
		}
		return storedKey(k.home, k.info)
	}
	c, err := storedCredentials(k.home, k.info)
	if err != nil {
		k.authNoCredentials()
		return "", k.attachAuth(err)
	}
	if k.info.chatgpt() && k.authRoute == "" {
		k.authRoute = "chatgpt_oauth"
		if c.hasMode() {
			k.authRoute = "managed_access"
		}
		k.authOutcome = "not_attempted"
	}
	if c.hasMode() {
		tok, err := k.managedToken(c)
		if err != nil {
			k.authLocalStop()
			return "", k.attachAuth(err)
		}
		return tok, nil
	}
	if c.expiresAt()-60 <= k.unix() {
		tok, err := k.refreshed(text(c["access_token"]), refreshProactive)
		if err != nil {
			return "", k.attachAuth(err)
		}
		return tok, nil
	}
	return text(c["access_token"]), nil
}

// managedToken is the access token of a valid managed access snapshot. It only reads: no
// lock, no token endpoint, no write. An expired or regressed snapshot stops the call until
// the external owner publishes a newer one.
func (k *call) managedToken(c credentials) (string, error) {
	k.managed = true
	exp := c.expiresAt()
	if !c.managedFresh(k.unix()) {
		return "", managedStop("expired")
	}
	if !k.c.acceptManaged(credentialsPath(k.home, k.info), exp) {
		return "", managedStop("regressed")
	}
	return text(c["access_token"]), nil
}

// managedStop is the refusal of a managed access snapshot that cannot serve a request.
func managedStop(what string) *sys.Error {
	return providerFail("login", "managed access snapshot "+what+"; owner refresh required")
}

// refreshed refreshes under the exclusive credentials lock; another Kogen may already have
// rotated the token, in which case its newer one is used.
func (k *call) refreshed(stale string, reason refreshReason) (string, error) {
	entered := false
	tok, err := k.withLock(func() (string, error) {
		entered = true
		c, err := storedCredentials(k.home, k.info)
		if err != nil {
			k.authNoCredentials()
			return "", err
		}
		if text(c["access_token"]) != stale && c.expiresAt()-60 > k.unix() {
			if k.info.chatgpt() {
				k.authOutcome, k.authClass, k.authStatus, k.authReauth = "not_attempted", "", 0, false
			}
			return text(c["access_token"]), nil
		}
		return k.refresh(c, reason)
	})
	if err != nil && k.info.chatgpt() && !entered {
		// A lock wait or budget stop before the lock was taken is a local stop, not a
		// provider refusal.
		k.authLocalStop()
		var pathErr *os.PathError
		if errors.As(err, &pathErr) {
			err = sys.Fail("loop", "failed", err.Error(), 1)
		}
	}
	return tok, err
}

func (k *call) refresh(c credentials, reason refreshReason) (string, error) {
	sg := k.info.supergrok()
	form := url.Values{"grant_type": {"refresh_token"}, "client_id": {text(c["client_id"])}, "refresh_token": {text(c["refresh_token"])}}
	ua := ""
	if sg {
		ua = k.c.userAgent()
	} else {
		form.Set("resource", chatgptResource)
	}
	status, tok, err := k.postForm(k.authBase()+k.tokenPath(), form, ua, time.Time{})
	if err != nil {
		k.authLocalStop()
		return "", err
	}
	if status == 200 && nonempty(tok["access_token"]) {
		k.authAccepted()
		next := make(credentials, len(c))
		for key, v := range c {
			next[key] = v
		}
		next["access_token"] = tok["access_token"]
		if rt, ok := tok["refresh_token"].(string); ok {
			next["refresh_token"] = rt
		}
		next["expires_at"] = k.unix() + expiresIn(tok["expires_in"])
		if err := writeCredentials(k.home, k.info, next); err != nil {
			// The exchange was accepted; only saving the rotating credentials stopped locally.
			k.authClass = "local_stop"
			if k.info.chatgpt() {
				return "", sys.Fail("loop", "failed", err.Error(), 1)
			}
			return "", err
		}
		return text(tok["access_token"]), nil
	}
	if status == 0 {
		// No token endpoint reply: a local/transport stop, not a provider refusal.
		k.authLocalStop()
	} else {
		k.authRefused(status, tok)
	}
	if tok["error"] == "invalid_grant" || reason == refreshAfter401 {
		return "", k.rejected(nil)
	}
	return "", providerFail("login", "the "+k.info.Label+" sign-in expired and could not be refreshed"+k.refreshHint())
}

func (k *call) tokenPath() string {
	if k.info.supergrok() {
		return "/oauth2/token"
	}
	return "/api/accounts/oauth/token"
}

// expiresIn is the lifetime in seconds of a token answer: the integer given, else an hour.
func expiresIn(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case float64:
		return int64(n)
	}
	return 3600
}

// rejected is the refusal when the sign-in no longer works; diag are the provider
// diagnostics of the failure that led here.
func (k *call) rejected(diag map[string]any) error {
	if k.managed {
		return withDiagnostics(managedStop("was rejected"), diag)
	}
	detail := "the " + k.info.Label + " sign-in was rejected"
	if !k.info.chatgpt() || k.authReauth {
		detail += "; " + loginHint(k.info)
	}
	return withDiagnostics(providerFail("login", detail), diag)
}

// refreshHint is the local login suffix of a native renewal failure: only when the recorded
// cause supports reauthorization. Other providers keep their unconditional hint.
func (k *call) refreshHint() string {
	if k.info.chatgpt() && !k.authReauth {
		return ""
	}
	return "; " + loginHint(k.info)
}

// tokenErrorCode reads only a well-typed flat OAuth error string or a nested error.code
// string from a token answer. Anything else yields "".
func tokenErrorCode(tok map[string]any) string {
	if s, ok := tok["error"].(string); ok {
		return s
	}
	if e, ok := asMap(tok["error"]); ok {
		if s, ok := e["code"].(string); ok {
			return s
		}
	}
	return ""
}

// authNoCredentials records the local stop when no usable saved login can serve a native
// ChatGPT call: a managed snapshot fault stops locally, an absent or unusable interactive
// login needs a new sign-in.
func (k *call) authNoCredentials() {
	if !k.info.chatgpt() {
		return
	}
	k.authOutcome = "not_attempted"
	k.authStatus = 0
	if readCredentials(k.home, k.info).hasMode() {
		k.authRoute, k.authClass, k.authReauth = "managed_access", "local_stop", false
		return
	}
	k.authRoute, k.authClass, k.authReauth = "chatgpt_oauth", "credential_unavailable", true
}

// authLocalStop records that refresh could not proceed locally (no exchange completed).
func (k *call) authLocalStop() {
	if !k.info.chatgpt() {
		return
	}
	k.authOutcome, k.authClass, k.authStatus, k.authReauth = "not_attempted", "local_stop", 0, false
}

// authAccepted records a completed token exchange (HTTP 200 with a usable access token).
func (k *call) authAccepted() {
	if !k.info.chatgpt() {
		return
	}
	k.authOutcome, k.authClass, k.authStatus, k.authReauth = "accepted", "", 0, false
}

// authRefused records a received token refusal with its bounded class and token status.
func (k *call) authRefused(status int, tok map[string]any) {
	if !k.info.chatgpt() {
		return
	}
	class := tokenErrorCode(tok)
	if !refreshClasses[class] {
		if status == 200 {
			class = "invalid_response"
		} else {
			class = "http_error"
		}
	}
	k.authOutcome, k.authClass, k.authStatus, k.authReauth = "refused", class, int64(status), reauthClasses[class]
}

// authentication is a fresh snapshot of the call's authentication evidence, or nil when the
// call is not a native ChatGPT one. Each recorded attempt and failure gets its own map.
func (k *call) authentication() map[string]any {
	if k.authRoute == "" {
		return nil
	}
	m := map[string]any{"route": k.authRoute, "refresh_outcome": k.authOutcome}
	if k.authClass != "" {
		m["failure_class"] = k.authClass
	}
	if k.authStatus != 0 {
		m["http_status"] = k.authStatus
	}
	if k.authReauth {
		m["reauthorization_required"] = true
	}
	return m
}

// authDiagnostics adds a fresh authentication snapshot to diag without mutating it. diag
// passes through unchanged when the call has no authentication evidence.
func (k *call) authDiagnostics(diag map[string]any) map[string]any {
	a := k.authentication()
	if a == nil {
		return diag
	}
	out := make(map[string]any, len(diag)+1)
	for key, v := range diag {
		out[key] = v
	}
	out["authentication"] = a
	return out
}

// attachAuth attaches the call's authentication evidence to a typed auth failure.
func (k *call) attachAuth(err error) error {
	return withDiagnostics(err, k.authDiagnostics(nil))
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }
