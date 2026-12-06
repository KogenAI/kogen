package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"

	"github.com/KogenAI/kogen-coordinator/project"
	"github.com/KogenAI/kogen-loop/provider"
	"github.com/KogenAI/kogen-loop/sys"
	"kogen/internal/claudecode"
)

// runNative runs the commands implemented in Go. ok is false for commands that are not.
func runNative(inv *invocation, root string) (code int, ok bool) {
	switch inv.command {
	case "version":
		line := versionLine(root)
		if line == "" {
			fmt.Print("environment/installation_damaged: " + filepath.Join(root, "lib", "VERSION") + " is missing; reinstall Kogen\n")
			return 3, true
		}
		fmt.Println(line)
		return 0, true
	case "list":
		if inv.json {
			json.NewEncoder(os.Stdout).Encode(provider.Profiles())
			return 0, true
		}
		home, _ := os.UserHomeDir()
		status := provider.Status(home)
		for _, line := range status {
			if strings.HasPrefix(line, "messages-compatible: ") {
				line += " (experimental)"
			}
			fmt.Println(line)
		}
		if _, saved := provider.ClaudeCodeToken(home); !saved {
			fmt.Println("claude-code: not signed in")
			status = append(status, "claude-code: not signed in")
		}
		fmt.Println(runtimeStatus(home))
		fmt.Print(provider.OfficialText())
		var lineup *project.Config
		if cwd, err := os.Getwd(); err == nil {
			if cfg, err := project.LoadConfig(cwd); err == nil {
				lineup = cfg
			}
		}
		for _, line := range stateLines(home, root, status, lineup) {
			fmt.Println(line)
		}
		return 0, true
	case "test":
		return providerTest(inv), true
	case "update":
		return exitFor(updateClaudeCode()), true
	case "login":
		s := sys.New()
		if err := provider.CheckSeams(s); err != nil {
			return exitFor(err), true
		}
		stop := s.WatchSignals()
		defer stop()
		client := provider.NewClient(versionLine(root))
		return exitFor(login(s, client, inv.provider)), true
	}
	return 0, false
}

// runtimeStatus reports the local presence of the runtime a role start would run (the active
// version, otherwise the pin) without running it.
func runtimeStatus(home string) string {
	version, path := claudecode.Active(home)
	if st, err := os.Stat(path); err == nil && st.Mode().IsRegular() {
		return "claude-code runtime: Claude Code " + version + " installed (" + path + ")"
	}
	return "claude-code runtime: Claude Code " + version + " not installed"
}

// updateClaudeCode is `kogen provider update claude-code`: one check at once, whatever the age
// of the last one (LOOP-15).
func updateClaudeCode() error {
	s := sys.New()
	stop := s.WatchSignals()
	defer stop()
	// Nothing the check started outlives it: stop every command group.
	defer func() { sys.Terminate(s.Groups()) }()
	exe, err := os.Executable()
	if err != nil {
		return sys.Fail("environment", "claude_code_update_unfinished", "cannot locate this program for the executor hooks: "+err.Error(), 3)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return sys.Fail("environment", "claude_code_update_unfinished", "cannot find the home directory for Kogen's Claude Code runtime", 3)
	}
	opts := claudecode.Options{Home: home, HookCommand: []string{exe, claudecode.HookSubcommand}}
	if err := claudecode.Update(s.Context(), opts, os.Stdout); err != nil {
		if ie := s.Err(); ie != nil {
			return ie
		}
		return err
	}
	return nil
}

// login signs in to one provider. Only openai-compatible and messages-compatible differ: they
// read the base URL the key is for, then the key, and the loop binds the key to that URL's
// origin under the provider's own name (K-CRED-ORIGIN). Every other provider goes through
// Client.Login unchanged.
func login(s *sys.Session, client *provider.Client, name string) error {
	if name == "" {
		return loginGuided(s, client, provider.StdinInput())
	}
	if name == provider.ClaudeCodeName && interactiveLogin() {
		return loginClaudeCode(s, client)
	}
	if name == "openai-compatible" || name == "messages-compatible" {
		return loginCompatible(s, client, name)
	}
	return client.Login(s.Context(), s, name, browserRedirect(s))
}

// setupToken and interactiveLogin are the seams of the Claude Code sign-in: the real sign-in needs
// network access and a browser, and the terminal check needs a terminal on both ends.
var (
	setupToken       = claudecode.SetupToken
	interactiveLogin = func() bool { return isTerminal(os.Stdin) && isTerminal(os.Stdout) }
)

// loginClaudeCode signs Kogen's own Claude Code runtime in (installing the pinned runtime when it
// is missing) and saves the token it prints through the same private store as the piped path.
// A failed install or sign-in returns before the store is touched, so a saved login stays as it
// was; the token is never printed.
func loginClaudeCode(s *sys.Session, client *provider.Client) error {
	home, err := os.UserHomeDir()
	if err != nil {
		return sys.Fail("provider", "login_failed", "cannot find the home directory; run kogen provider login claude-code to retry", 4)
	}
	token, err := setupToken(s.Context(), home, os.Stdout)
	if err != nil {
		if ie := s.Err(); ie != nil {
			return ie
		}
		return err
	}
	client.Input = &provider.Input{Reader: strings.NewReader(token)}
	return client.Login(s.Context(), s, provider.ClaudeCodeName, nil)
}

// loginCompatible prompts `Base URL:` and reads a line, then prompts `API key:` and leaves the
// key to the loop's private key input, for openai-compatible and messages-compatible alike. Both
// come from one buffered reader over the same input source, so a key line already buffered with
// the URL line is not lost. The URL is the user's own: it is never taken from the repository.
// The loop saves the credential under the provider's own name, bound to the URL's origin.
func loginCompatible(s *sys.Session, client *provider.Client, name string) error {
	in := provider.StdinInput()
	if client.Input != nil {
		in = *client.Input
	}
	lines := bufio.NewReader(in.Reader)
	in.Reader = lines
	client.Input = &in
	s.Puts("Base URL:")
	what := "OpenAI-compatible base URL input"
	if name == "messages-compatible" {
		what = "Messages-compatible base URL input"
	}
	baseURL, err := readLine(s, lines, what)
	if err != nil {
		return err
	}
	s.Puts("API key:")
	return client.LoginWithBaseURL(s.Context(), s, name, baseURL, nil)
}

// readLine reads one line without its line ending, giving up when the caller interrupts;
// what names the input in the interrupted refusal.
func readLine(s *sys.Session, r *bufio.Reader, what string) (string, error) {
	type read struct {
		line string
		err  error
	}
	got := make(chan read, 1)
	go func() {
		line, err := r.ReadString('\n')
		got <- read{line, err}
	}()
	select {
	case x := <-got:
		if x.err != nil && x.err != io.EOF {
			return "", sys.Fail("provider", "login_failed", what+" interrupted; saved login unchanged", 4)
		}
		return strings.TrimSuffix(strings.TrimSuffix(x.line, "\n"), "\r"), nil
	case <-s.Context().Done():
		if err := s.Err(); err != nil {
			return "", err
		}
		return "", s.Context().Err()
	}
}

// exitFor prints a Kogen error line (CLI-6) and returns the exit code: 0, the error's exit,
// the signal exit after an interrupt, or 70 for an internal failure.
func exitFor(err error) int { return exitForPrefix(err, "") }

// exitForPrefix is exitFor with a prefix on the error line. The corrected-candidate continuation
// prints its refusals as `kogen: <class>/<reason>: ...`, the structured refusal form of that command.
func exitForPrefix(err error, prefix string) int {
	if err == nil {
		return 0
	}
	stageSeen.err = err
	var in *sys.Interrupted
	if errors.As(err, &in) {
		return in.ExitCode()
	}
	if e, ok := sys.AsError(err); ok {
		fmt.Print(prefix + e.Render())
		return e.Exit
	}
	fmt.Printf("%scontroller/internal_error: %s\n", prefix, strings.SplitN(err.Error(), "\n", 2)[0])
	return 70
}

// versionLine is the installed VERSION line, `kogen <id> (<date>[, uncommitted source])`.
func versionLine(root string) string {
	if b, err := os.ReadFile(filepath.Join(root, "lib", "VERSION")); err == nil {
		return strings.TrimSpace(string(b))
	}
	return ""
}

// versionID is the second word of the VERSION line (8 hex, or dev+<hash8>).
func versionID(line string) string {
	if f := strings.Fields(line); len(f) > 1 {
		return f[1]
	}
	return ""
}

// browserRedirect opens the authorization address once and returns each sign-in redirect
// received on the loopback listener or pasted on stdin (GPT-2).
func browserRedirect(s *sys.Session) provider.RedirectFunc {
	var once sync.Once
	redirects := make(chan string, 8)
	return func(authURL string) (url.Values, error) {
		once.Do(func() {
			listen(s, redirects)
			openBrowser(s, authURL)
		})
		select {
		case raw := <-redirects:
			u, err := url.Parse(raw)
			if err != nil {
				return url.Values{}, nil
			}
			return u.Query(), nil
		case <-s.Context().Done():
			return nil, s.Err()
		}
	}
}

func listen(s *sys.Session, redirects chan<- string) {
	ln, err := net.Listen("tcp", "127.0.0.1:1455")
	if err != nil {
		fmt.Fprintf(s.Stderr, "kogen: cannot listen on 127.0.0.1:1455 (%v); paste the redirect URL here instead\n", err)
	} else {
		mux := http.NewServeMux()
		mux.HandleFunc("/auth/callback", func(w http.ResponseWriter, r *http.Request) {
			io.WriteString(w, "Kogen received the sign-in. You can close this tab and return to the terminal.\n")
			redirects <- "http://127.0.0.1:1455" + r.URL.RequestURI()
		})
		go http.Serve(ln, mux)
	}
	go func() {
		sc := bufio.NewScanner(os.Stdin)
		sc.Buffer(make([]byte, 64<<10), 1<<20)
		for sc.Scan() {
			if line := strings.TrimSpace(sc.Text()); line != "" {
				redirects <- line
			}
		}
	}()
}

// openBrowser opens the address unless KOGEN_NO_BROWSER=1 (GPT-2).
func openBrowser(s *sys.Session, u string) {
	if s.Getenv("KOGEN_NO_BROWSER") == "1" {
		return
	}
	opener := "xdg-open"
	if runtime.GOOS == "darwin" {
		opener = "open"
	}
	cmd := exec.Command(opener, u)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if cmd.Start() == nil {
		go cmd.Wait()
	}
}
