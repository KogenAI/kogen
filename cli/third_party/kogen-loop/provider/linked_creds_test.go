package provider

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/KogenAI/kogen-loop/sys"
)

// linkCreds makes home's credentials file for name a symbolic link to target.
func linkCreds(t *testing.T, home, name, target string) string {
	t.Helper()
	link := filepath.Join(home, ".kogen", "credentials", name+".json")
	if err := os.MkdirAll(filepath.Dir(link), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	return link
}

// sharedCreds writes a credentials file outside any home, as a lane setup hook shares it.
func sharedCreds(t *testing.T, c map[string]any) string {
	t.Helper()
	target := filepath.Join(t.TempDir(), "chatgpt.json")
	if err := os.WriteFile(target, mustEncode(c), 0o600); err != nil {
		t.Fatal(err)
	}
	return target
}

func readJSONFile(t *testing.T, path string) map[string]any {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	v, err := decodeJSON(data)
	if err != nil {
		t.Fatal(err)
	}
	return v.(map[string]any)
}

func mustBeLinkTo(t *testing.T, link, target string) {
	t.Helper()
	st, err := os.Lstat(link)
	if err != nil || st.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("%s is no longer a symbolic link (%v)", link, err)
	}
	if got, _ := os.Readlink(link); got != target {
		t.Fatalf("%s links to %q, want %q", link, got, target)
	}
}

// onlyEntries fails unless dir holds exactly the named entries (no temporary file or lock left).
func onlyEntries(t *testing.T, dir string, names ...string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, e := range entries {
		got = append(got, e.Name())
	}
	if len(got) != len(names) {
		t.Fatalf("%s holds %v, want %v", dir, got, names)
	}
	for i := range names {
		if got[i] != names[i] {
			t.Fatalf("%s holds %v, want %v", dir, got, names)
		}
	}
}

// A lane home links its chatgpt.json to one shared file: the refresh rotates the token in
// the shared file and the link stays a link.
func TestLinkedCredentialsAreRefreshedThroughTheLink(t *testing.T) {
	t.Parallel()
	f := newFake(t, textAnswer("ok")).authScript(tokenAnswer("rotated-access", "rotated-refresh", 3600))
	e := newEnv(t, f)
	target := sharedCreds(t, e.chatgptCreds("expires_at", int64(0)))
	link := linkCreds(t, e.home, "chatgpt", target)
	if _, err := e.respond(Request{}); err != nil {
		t.Fatal(err)
	}
	if len(f.authRequests()) != 1 || bearer(f.requests()[0]) != "Bearer rotated-access" {
		t.Fatalf("%d refreshes, bearer %q", len(f.authRequests()), bearer(f.requests()[0]))
	}
	mustBeLinkTo(t, link, target)
	saved := readJSONFile(t, target)
	if saved["access_token"] != "rotated-access" || saved["refresh_token"] != "rotated-refresh" {
		t.Fatalf("shared file = %v", saved)
	}
	if st, _ := os.Stat(target); st.Mode().Perm() != 0o600 {
		t.Fatalf("shared file mode %v", st.Mode().Perm())
	}
	onlyEntries(t, filepath.Dir(target), "chatgpt.json")
	onlyEntries(t, filepath.Dir(link), "chatgpt.json")
}

// A relative link and a chain of links are followed to the final file; writing a login
// replaces that file, not a link.
func TestLinkedCredentialsWriteFollowsRelativeAndChainedLinks(t *testing.T) {
	t.Parallel()
	e := newEnv(t, nil)
	p, _ := Lookup("chatgpt")
	dir := filepath.Join(e.home, ".kogen", "credentials")
	if err := os.MkdirAll(filepath.Join(e.home, "shared"), 0o700); err != nil {
		t.Fatal(err)
	}
	final := filepath.Join(e.home, "shared", "login.json")
	if err := os.WriteFile(final, mustEncode(e.chatgptCreds()), 0o600); err != nil {
		t.Fatal(err)
	}
	middle := filepath.Join(e.home, "shared", "current.json")
	if err := os.Symlink("login.json", middle); err != nil {
		t.Fatal(err)
	}
	link := linkCreds(t, e.home, "chatgpt", filepath.Join("..", "..", "shared", "current.json"))
	if got := credentialsPath(e.home, p); got != final {
		t.Fatalf("credentialsPath = %q, want %q", got, final)
	}
	if got := lockPath(e.home, p); got != filepath.Join(e.home, "shared", "login.lock") {
		t.Fatalf("lockPath = %q", got)
	}
	if err := writeCredentials(e.home, p, credentials(e.chatgptCreds("refresh_token", "new-refresh"))); err != nil {
		t.Fatal(err)
	}
	mustBeLinkTo(t, link, filepath.Join("..", "..", "shared", "current.json"))
	mustBeLinkTo(t, middle, "login.json")
	if readJSONFile(t, final)["refresh_token"] != "new-refresh" {
		t.Fatal("final target not written")
	}
	onlyEntries(t, filepath.Join(e.home, "shared"), "current.json", "login.json")
	onlyEntries(t, dir, "chatgpt.json")
}

// Two lane homes linked to one shared file refresh it once: they share the lock beside the
// target and the second adopts the first one's rotation.
func TestTwoHomesLinkedToOneFileRefreshOnce(t *testing.T) {
	t.Parallel()
	var mu sync.Mutex
	refreshes := 0
	waiting := make(chan struct{})
	var waitingOnce sync.Once
	slow := func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		refreshes++
		mu.Unlock()
		<-waiting // the other home has observed the held refresh lock
		tokenAnswer("rotated-access", "rotated-refresh", 3600)(w, r)
	}
	f := newFake(t, textAnswer("a"), textAnswer("b"))
	f.authAll = slow
	e := newEnv(t, f).realClock()
	target := sharedCreds(t, e.chatgptCreds("expires_at", int64(0)))
	homes := []string{e.home, t.TempDir()}
	links := make([]string, len(homes))
	for i, h := range homes {
		links[i] = linkCreds(t, h, "chatgpt", target)
	}
	p, _ := Lookup("chatgpt")
	if lockPath(homes[0], p) != lockPath(homes[1], p) || lockPath(homes[0], p) != filepath.Join(filepath.Dir(target), "chatgpt.lock") {
		t.Fatalf("lock paths %q and %q are not the one beside the target", lockPath(homes[0], p), lockPath(homes[1], p))
	}
	var wg sync.WaitGroup
	errs := make([]error, len(homes))
	for i, h := range homes {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s := sys.NewWith([]string{"HOME=" + h, "PATH=" + os.Getenv("PATH"), "KOGEN_PROVIDER_URL=" + f.srv.URL, "KOGEN_AUTH_URL=" + f.srv.URL}, h)
			s.Stdout, s.Stderr = &syncDiscard{}, &syncDiscard{}
			c := &Client{Version: e.c.Version, ResponseBudget: 20 * time.Second}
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
			_, errs[i] = c.Respond(context.Background(), s, Request{Role: fixtureRole, Instructions: "p"}, nil)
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
	reqs := f.requests()
	if len(reqs) != 2 {
		t.Fatalf("%d provider requests, want 2", len(reqs))
	}
	for _, r := range reqs {
		if bearer(r) != "Bearer rotated-access" {
			t.Fatalf("a request used %q", bearer(r))
		}
	}
	if readJSONFile(t, target)["refresh_token"] != "rotated-refresh" {
		t.Fatal("rotation not saved in the shared file")
	}
	for _, l := range links {
		mustBeLinkTo(t, l, target)
		onlyEntries(t, filepath.Dir(l), "chatgpt.json")
	}
	onlyEntries(t, filepath.Dir(target), "chatgpt.json")
}

// A regular credentials file keeps its paths, lock and atomic replace.
func TestRegularCredentialsFileIsUnchanged(t *testing.T) {
	t.Parallel()
	f := newFake(t, textAnswer("ok")).authScript(tokenAnswer("rotated-access", "rotated-refresh", 3600))
	e := newEnv(t, f)
	e.saveCreds("chatgpt", e.chatgptCreds("expires_at", int64(0)))
	p, _ := Lookup("chatgpt")
	if credentialsPath(e.home, p) != e.credPath("chatgpt") || lockPath(e.home, p) != lockFile(e, "chatgpt") {
		t.Fatalf("paths %q %q", credentialsPath(e.home, p), lockPath(e.home, p))
	}
	if _, err := e.respond(Request{}); err != nil {
		t.Fatal(err)
	}
	st, err := os.Lstat(e.credPath("chatgpt"))
	if err != nil || !st.Mode().IsRegular() || st.Mode().Perm() != 0o600 {
		t.Fatalf("credentials file %v %v", st, err)
	}
	if got := e.readCreds("chatgpt"); got["refresh_token"] != "rotated-refresh" {
		t.Fatalf("saved = %v", got)
	}
	onlyEntries(t, filepath.Dir(e.credPath("chatgpt")), "chatgpt.json")
}

// syncDiscard is a goroutine-safe sink for a session's output.
type syncDiscard struct{}

func (*syncDiscard) Write(b []byte) (int, error) { return len(b), nil }
