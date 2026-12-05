package provider

import (
	"context"
	"strings"
	"time"

	"github.com/KogenAI/kogen-loop/sys"
)

// CheckLogin reports whether the role's saved sign-in can supply an access token now,
// without sending a model request. It applies the same role, seam, base_url and response
// budget preflight as Respond, then runs the credential path: a fresh saved login needs no
// request, one expiring within 60 seconds is refreshed and saved under the credentials
// lock, and a key provider reads its saved key (an optional key may be absent). Success
// says the credential path could supply a token, not that the model endpoint would accept
// the sign-in. Failures are the credential path's own errors (*sys.Error, provider/login
// exit 4 for a rejected or missing sign-in) with their authentication diagnostics; the
// token itself is never returned.
func (c *Client) CheckLogin(ctx context.Context, s *sys.Session, role Role) error {
	info, ok := Lookup(role.Provider)
	if !ok {
		return sys.Fail("provider", "refused", "unknown provider "+role.Provider, 4)
	}
	if err := CheckSeams(s); err != nil {
		return err
	}
	budget := ResponseBudget
	if c.ResponseBudget != 0 {
		if c.ResponseBudget < time.Second || c.ResponseBudget > ResponseBudget {
			return sys.Fail("provider", "refused", "response budget must be zero or between 1s and 30m0s", 4)
		}
		budget = c.ResponseBudget
	}
	if info.external() && role.BaseURL == "" {
		return sys.Fail("provider", "refused", info.Name+" needs base_url in .kogen/project.yaml", 4)
	}
	if info.messagesCompatible() && s.Getenv("KOGEN_PROVIDER_URL") != "" {
		return sys.Fail("provider", "refused", info.Name+" is sent only to the role's base_url; KOGEN_PROVIDER_URL is not used for it, unset it", 4)
	}
	k := c.newCall(ctx, s, info, budget)
	defer k.cancel()
	if c.ResponseBudget != 0 {
		k.expiry = budget.String()
	}
	k.baseURL = strings.TrimRight(role.BaseURL, "/")
	_, err := k.accessToken()
	return err
}
