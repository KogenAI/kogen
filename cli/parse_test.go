package main

import "testing"

func TestParseHelpPagesCLI3(t *testing.T) {
	tests := []struct {
		name string
		args []string
		want string
	}{
		{name: "implicit top page", want: `Commands:
  context    Read checkout-local facts (JSON)
  completion zsh  Print standalone Zsh completion
  init       Prepare this Git repository for Kogen
  intent     Shape, approve and build an Intent
  provider   Sign in to a provider and show logins
  uninstall  Remove the installed kogen
  version    Show the Kogen version
  help       List commands

Run kogen <command> to see its subcommands and options.
`},
		{name: "explicit top page", args: []string{"help"}, want: `Commands:
  context    Read checkout-local facts (JSON)
  completion zsh  Print standalone Zsh completion
  init       Prepare this Git repository for Kogen
  intent     Shape, approve and build an Intent
  provider   Sign in to a provider and show logins
  uninstall  Remove the installed kogen
  version    Show the Kogen version
  help       List commands

Run kogen <command> to see its subcommands and options.
`},
		{name: "intent page", args: []string{"intent"}, want: `Usage: kogen intent <command> <slug> [arguments] [options]

Commands:
  shape <slug> <file|->     Shape an Intent or revise it with --revise (file - reads stdin)
  approve <slug> [<hash>]   Show the review card, or approve the Intent
  build <slug>              Build, verify, review and commit the approved Intent
  recover <build-id> --output <directory>  Preserve a protected blocker and clear implementation only
  resume <build-id>         Continue a stopped Build in this checkout
  resume-corrected <build-id> [<plan-sha256>]  Observe a corrected-candidate continuation, or execute it with its plan digest
  list                     List packages and Build attempts
  usage [run-id]          Explain local retained provider usage
  export <run-id> --output <file>  Export a native run trace before cleanup
  inspect <run-id>         Inspect recorded Build evidence
  preflight <slug>         Observe read-only prerequisites

Options:
  --project <checkout>  Project checkout (default: current directory)
  --by <name>           Approver (default: your Git identity)
  --revise <sha256>     Shape only: revise the exact existing ready package
  --context <file>      Fresh Build diagnostic data only (not resume)
  --output <directory>  Recover only: NEW directory outside the checkout (required)
`},
		{name: "provider page", args: []string{"provider"}, want: `Usage: kogen provider <command>

Commands:
  login                    On an interactive terminal, ask which account to use and guide the sign-in
  login chatgpt            Sign in with a ChatGPT account
  login supergrok          Sign in with a SuperGrok subscription
  login opencode-go        Save your OpenCode Go workspace key from stdin
  login anthropic          Save your Anthropic API key privately from stdin
  login claude-code        Sign in with Kogen's Claude Code on an interactive terminal; piped input is token storage only
  login openai-compatible  Save a key for an OpenAI-compatible host: its base URL line, then the key line (stdin or terminal)
  list [--json]            Show local logins and official compatibility
  test <provider>          Opt in: send one minimal request to the configured endpoint and record the result

Logins belong to this machine, never to a repo.
`},
		{name: "long top help flag", args: []string{"--help"}, want: topPage},
		{name: "short top help flag", args: []string{"-h"}, want: topPage},
		{name: "help command help flag", args: []string{"help", "--help"}, want: topPage},
		{name: "init help flag", args: []string{"init", "--help"}, want: commandHelp("init")},
		{name: "intent group help flag", args: []string{"intent", "--help"}, want: commandHelp("intent")},
		{name: "intent leaf help flag", args: []string{"intent", "build", "--help"}, want: commandHelp("intent build")},
		{name: "provider leaf help flag", args: []string{"provider", "list", "-h"}, want: commandHelp("provider list")},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			inv, page, err := parse(tt.args)
			if inv != nil || err != nil {
				t.Fatalf("parse(%q) = (%+v, %q, %v), want a help page", tt.args, inv, page, err)
			}
			if page != tt.want {
				t.Fatalf("parse(%q) help bytes differ\n--- got ---\n%q\n--- want ---\n%q", tt.args, page, tt.want)
			}
		})
	}
}

func TestParseCommandTreeCLI1(t *testing.T) {
	tests := []struct {
		name string
		args []string
		want invocation
	}{
		{name: "init", args: []string{"init"}, want: invocation{command: "init"}},
		{name: "shape revision", args: []string{"intent", "shape", "feature", "request.md", "--revise", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}, want: invocation{command: "shape", slug: "feature", hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", file: "request.md"}},
		{name: "shape", args: []string{"intent", "shape", "feature", "request.md"}, want: invocation{command: "shape", slug: "feature", file: "request.md"}},
		{name: "approve without optional hash", args: []string{"intent", "approve", "feature"}, want: invocation{command: "approve", slug: "feature"}},
		{name: "approve with optional hash", args: []string{"intent", "approve", "feature", "abcdef"}, want: invocation{command: "approve", slug: "feature", hash: "abcdef"}},
		{name: "build", args: []string{"intent", "build", "feature"}, want: invocation{command: "build", slug: "feature"}},
		{name: "anthropic private login", args: []string{"provider", "login", "anthropic"}, want: invocation{command: "login", provider: "anthropic"}},
		{name: "provider login", args: []string{"provider", "login", "chatgpt"}, want: invocation{command: "login", provider: "chatgpt"}},
		{name: "provider login without a provider is the guided form", args: []string{"provider", "login"}, want: invocation{command: "login"}},
		{name: "supergrok login", args: []string{"provider", "login", "supergrok"}, want: invocation{command: "login", provider: "supergrok"}},
		{name: "messages-compatible login", args: []string{"provider", "login", "messages-compatible"}, want: invocation{command: "login", provider: "messages-compatible"}},
		{name: "provider list JSON", args: []string{"provider", "list", "--json"}, want: invocation{command: "list", json: true}},
		{name: "provider list", args: []string{"provider", "list"}, want: invocation{command: "list"}},
		{name: "provider test openai-compatible", args: []string{"provider", "test", "openai-compatible"}, want: invocation{command: "test", provider: "openai-compatible"}},
		{name: "provider update claude-code", args: []string{"provider", "update", "claude-code"}, want: invocation{command: "update", provider: "claude-code"}},
		{name: "uninstall", args: []string{"uninstall"}, want: invocation{command: "uninstall"}},
		{name: "version", args: []string{"version"}, want: invocation{command: "version"}},
		{name: "version flag", args: []string{"--version"}, want: invocation{command: "version"}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			inv, page, err := parse(tt.args)
			if err != nil || page != "" {
				t.Fatalf("parse(%q) = (%+v, %q, %v), want command %+v", tt.args, inv, page, err, tt.want)
			}
			if inv == nil || *inv != tt.want {
				t.Fatalf("parse(%q) invocation = %+v, want %+v", tt.args, inv, tt.want)
			}
		})
	}
}

func TestParseGrammarCLI2(t *testing.T) {
	valid := []struct {
		name string
		args []string
		want invocation
	}{
		{name: "json option", args: []string{"provider", "list", "--json"}, want: invocation{command: "list", json: true}},
		{name: "option value form", args: []string{"intent", "build", "feature", "--project", "/checkout"}, want: invocation{command: "build", slug: "feature", project: "/checkout"}},
		{name: "option equals form", args: []string{"intent", "build", "feature", "--project=/checkout"}, want: invocation{command: "build", slug: "feature", project: "/checkout"}},
		{name: "options before positionals", args: []string{"intent", "shape", "--project", "/checkout", "feature", "request.md"}, want: invocation{command: "shape", slug: "feature", file: "request.md", project: "/checkout"}},
		{name: "options after positionals", args: []string{"intent", "approve", "feature", "abcdef", "--by=Sam", "--project", "/checkout"}, want: invocation{command: "approve", slug: "feature", hash: "abcdef", by: "Sam", project: "/checkout"}},
		{name: "last repeated options win", args: []string{"intent", "approve", "feature", "--project", "first", "--by=First", "--project=last", "--by", "Last"}, want: invocation{command: "approve", slug: "feature", project: "last", by: "Last"}},
		{name: "double dash ends options", args: []string{"intent", "shape", "feature", "--", "-request.md"}, want: invocation{command: "shape", slug: "feature", file: "-request.md"}},
		{name: "lone dash is a positional", args: []string{"intent", "shape", "feature", "-"}, want: invocation{command: "shape", slug: "feature", file: "-"}},
		{name: "minimum hash length", args: []string{"intent", "approve", "feature", "abcdef"}, want: invocation{command: "approve", slug: "feature", hash: "abcdef"}},
		{name: "maximum hash length", args: []string{"intent", "approve", "feature", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}, want: invocation{command: "approve", slug: "feature", hash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}},
	}
	for _, tt := range valid {
		t.Run(tt.name, func(t *testing.T) {
			inv, page, err := parse(tt.args)
			if err != nil || page != "" || inv == nil {
				t.Fatalf("parse(%q) = (%+v, %q, %v), want command %+v", tt.args, inv, page, err, tt.want)
			}
			if *inv != tt.want {
				t.Fatalf("parse(%q) invocation = %+v, want %+v", tt.args, inv, tt.want)
			}
		})
	}

	invalid := []struct {
		name string
		args []string
		msg  string
		page string
	}{
		{name: "removed doctor command", args: []string{"doctor", "--quick", "--json", "--project", "."}, msg: "kogen: unknown command 'doctor'", page: "top"},
		{name: "unknown command", args: []string{"frobnicate"}, msg: "kogen: unknown command 'frobnicate'", page: "top"},
		{name: "first unknown command wins", args: []string{"queue", "start"}, msg: "kogen: unknown command 'queue'", page: "top"},
		{name: "unknown intent command", args: []string{"intent", "frob"}, msg: "kogen intent: unknown command 'frob'", page: "intent"},
		{name: "group command match precedes option parsing", args: []string{"intent", "--project", "/checkout"}, msg: "kogen intent: unknown command '--project'", page: "intent"},
		{name: "unknown provider command", args: []string{"provider", "frob"}, msg: "kogen provider: unknown command 'frob'", page: "provider"},
		{name: "help takes no arguments", args: []string{"help", "extra", "later"}, msg: "kogen help: unexpected argument 'extra'", page: "top"},
		{name: "unknown long option", args: []string{"intent", "build", "feature", "--detach"}, msg: "kogen intent build: unknown option '--detach'", page: "intent"},
		{name: "unknown equals option", args: []string{"intent", "build", "feature", "--detach=yes"}, msg: "kogen intent build: unknown option '--detach'", page: "intent"},
		{name: "short option", args: []string{"intent", "build", "feature", "-p", "/checkout"}, msg: "kogen intent build: unknown option '-p'", page: "intent"},
		{name: "option missing value", args: []string{"intent", "build", "feature", "--project"}, msg: "kogen intent build: --project needs a value", page: "intent"},
		{name: "option unsupported by command", args: []string{"version", "--project", "/checkout"}, msg: "kogen version: unknown option '--project'", page: "top"},
		{name: "shape missing slug", args: []string{"intent", "shape"}, msg: "kogen intent shape: missing <slug>", page: "intent"},
		{name: "shape missing file", args: []string{"intent", "shape", "feature"}, msg: "kogen intent shape: missing <file|->", page: "intent"},
		{name: "approve missing slug", args: []string{"intent", "approve"}, msg: "kogen intent approve: missing <slug>", page: "intent"},
		{name: "build missing slug", args: []string{"intent", "build"}, msg: "kogen intent build: missing <slug>", page: "intent"},
		{name: "shape extra positional", args: []string{"intent", "shape", "feature", "request.md", "extra"}, msg: "kogen intent shape: unexpected argument 'extra'", page: "intent"},
		{name: "version extra positional", args: []string{"version", "extra"}, msg: "kogen version: unexpected argument 'extra'", page: "top"},
		{name: "list extra positional", args: []string{"provider", "list", "extra"}, msg: "kogen provider list: unexpected argument 'extra'", page: "provider"},
		{name: "double dash makes option-looking token positional", args: []string{"intent", "build", "feature", "--", "--project"}, msg: "kogen intent build: unexpected argument '--project'", page: "intent"},
		{name: "test missing provider", args: []string{"provider", "test"}, msg: "kogen provider test: missing <provider>", page: "provider"},
		{name: "test other provider", args: []string{"provider", "test", "chatgpt"}, msg: "kogen provider test: unknown provider 'chatgpt' (only openai-compatible can be tested)", page: "provider"},
		{name: "update missing provider", args: []string{"provider", "update"}, msg: "kogen provider update: missing <provider>", page: "provider"},
		{name: "update unknown provider", args: []string{"provider", "update", "chatgpt"}, msg: "kogen provider update: unknown provider 'chatgpt' (only claude-code updates)", page: "provider"},
		{name: "unknown provider", args: []string{"provider", "login", "grok"}, msg: "kogen provider login: unknown provider 'grok' (supported: chatgpt, supergrok, opencode-go, anthropic, claude-code, openai-compatible)", page: "provider"},
		{name: "revision needs full hash", args: []string{"intent", "shape", "feature", "-", "--revise", "abcdef"}, msg: "kogen intent shape: --revise must be 64 lowercase hex characters", page: "intent"},
		{name: "revision rejects uppercase hash", args: []string{"intent", "shape", "feature", "-", "--revise", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}, msg: "kogen intent shape: --revise must be 64 lowercase hex characters", page: "intent"},
		{name: "standalone refine removed", args: []string{"intent", "refine"}, msg: "kogen intent: unknown command 'refine'", page: "intent"},
		{name: "hash too short", args: []string{"intent", "approve", "feature", "abcde"}, msg: "kogen intent approve: <hash> must be 6 to 64 lowercase hex characters", page: "intent"},
		{name: "hash too long", args: []string{"intent", "approve", "feature", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0"}, msg: "kogen intent approve: <hash> must be 6 to 64 lowercase hex characters", page: "intent"},
		{name: "hash uppercase", args: []string{"intent", "approve", "feature", "ABCDEF"}, msg: "kogen intent approve: <hash> must be 6 to 64 lowercase hex characters", page: "intent"},
		{name: "hash non-hex", args: []string{"intent", "approve", "feature", "abcdeg"}, msg: "kogen intent approve: <hash> must be 6 to 64 lowercase hex characters", page: "intent"},
		{name: "resume-corrected missing build id", args: []string{"intent", "resume-corrected"}, msg: "kogen intent resume-corrected: missing <build-id>", page: "intent"},
		{name: "resume-corrected malformed digest", args: []string{"intent", "resume-corrected", "1de86a76", "abc"}, msg: "kogen intent resume-corrected: <plan-sha256> must be 64 lowercase hex characters", page: "intent"},
	}
	for _, tt := range invalid {
		t.Run(tt.name, func(t *testing.T) {
			inv, page, err := parse(tt.args)
			if inv != nil || page != "" || err == nil {
				t.Fatalf("parse(%q) = (%+v, %q, %v), want usage error %q", tt.args, inv, page, err, tt.msg)
			}
			if err.msg != tt.msg || err.page != tt.page {
				t.Fatalf("parse(%q) error = (%q, page %q), want (%q, page %q)", tt.args, err.msg, err.page, tt.msg, tt.page)
			}
		})
	}
}

func TestResumeGrammar(t *testing.T) {
	inv, _, err := parse([]string{"intent", "resume", "1de86a76", "--project", "/checkout"})
	if err != nil || inv.command != "resume" || inv.slug != "1de86a76" || inv.project != "/checkout" {
		t.Fatalf("resume: %+v %v", inv, err)
	}
	for _, args := range [][]string{{"intent", "resume"}, {"intent", "resume", "abc", "extra"}, {"intent", "resume", "abc", "--by", "other"}} {
		if _, _, err := parse(args); err == nil {
			t.Fatalf("accepted %v", args)
		}
	}
}

func TestResumeCorrectedGrammar(t *testing.T) {
	digest := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	inv, _, err := parse([]string{"intent", "resume-corrected", "1de86a76"})
	if err != nil || inv.command != "resume-corrected" || inv.slug != "1de86a76" || inv.hash != "" {
		t.Fatalf("observe form: %+v %v", inv, err)
	}
	inv, _, err = parse([]string{"intent", "resume-corrected", "1de86a76", digest, "--project", "/checkout"})
	if err != nil || inv.command != "resume-corrected" || inv.slug != "1de86a76" || inv.hash != digest || inv.project != "/checkout" {
		t.Fatalf("execute form: %+v %v", inv, err)
	}
	for _, args := range [][]string{
		{"intent", "resume-corrected"},
		{"intent", "resume-corrected", "abc", "extra", "more"},
		{"intent", "resume-corrected", "abc", "--by", "other"},
	} {
		if _, _, err := parse(args); err == nil {
			t.Fatalf("accepted %v", args)
		}
	}
	// A malformed digest is a usage refusal: not 64 lowercase hex characters.
	for _, bad := range []string{digest[:63], digest + "0", "ABCDEF0123456789abcdef0123456789abcdef0123456789abcdef0123456789", digest[:63] + "g"} {
		_, _, err := parse([]string{"intent", "resume-corrected", "1de86a76", bad})
		if err == nil || err.msg != "kogen intent resume-corrected: <plan-sha256> must be 64 lowercase hex characters" {
			t.Fatalf("digest %q: %v", bad, err)
		}
	}
}

func TestRecoverUsage(t *testing.T) {
	inv, _, err := parse([]string{"intent", "recover", "abcdef12", "--output", "../archive", "--project", "/checkout"})
	if err != nil || inv.command != "recover" || inv.slug != "abcdef12" || inv.output != "../archive" || inv.project != "/checkout" {
		t.Fatalf("recover: %+v %v", inv, err)
	}
	for _, args := range [][]string{
		{"intent", "recover"}, {"intent", "recover", "abcdef12"},
		{"intent", "recover", "abcdef12", "extra", "--output", "archive"},
		{"intent", "recover", "abcdef12", "--output", "archive", "--context", "file"},
		{"intent", "recover", "abcdef12", "--output", "archive", "--by", "person"},
	} {
		if _, _, err := parse(args); err == nil {
			t.Fatalf("accepted %v", args)
		}
	}
}

func TestParseRejectsEmptyPathOptions(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"intent", "shape", "demo", "request.md", "--project="}, "kogen intent shape: --project must not be empty"},
		{[]string{"intent", "resume", "build-1", "--project", ""}, "kogen intent resume: --project must not be empty"},
		{[]string{"intent", "resume-corrected", "build-1", "--project", ""}, "kogen intent resume-corrected: --project must not be empty"},
		{[]string{"intent", "build", "demo", "--context="}, "kogen intent build: --context must not be empty"},
		{[]string{"intent", "build", "demo", "--context", ""}, "kogen intent build: --context must not be empty"},
		{[]string{"intent", "recover", "build-1", "--output="}, "kogen intent recover: --output must not be empty"},
		{[]string{"intent", "recover", "build-1", "--output", ""}, "kogen intent recover: --output must not be empty"},
		{[]string{"intent", "recover", "build-1"}, "kogen intent recover: missing --output <directory>"},
	} {
		_, _, err := parse(tc.args)
		if err == nil || err.msg != tc.want {
			t.Fatalf("parse(%q) = %v, want usage error %q", tc.args, err, tc.want)
		}
	}
}

func TestParseNonemptyPathOptionsPopulate(t *testing.T) {
	for _, args := range [][]string{
		{"intent", "build", "demo", "--project=/work/repo", "--context=/tmp/ctx.json"},
		{"intent", "build", "demo", "--project", "/work/repo", "--context", "/tmp/ctx.json"},
	} {
		inv, _, err := parse(args)
		if err != nil || inv.project != "/work/repo" || inv.context == nil || *inv.context != "/tmp/ctx.json" {
			t.Fatalf("parse(%q) = %+v %v", args, inv, err)
		}
	}
	for want, args := range map[string][]string{
		"/tmp/out":  {"intent", "recover", "build-1", "--output=/tmp/out"},
		"/tmp/out2": {"intent", "recover", "build-1", "--output", "/tmp/out2"},
	} {
		inv, _, err := parse(args)
		if err != nil || inv.output != want {
			t.Fatalf("parse(%q) = %+v %v", args, inv, err)
		}
	}
}
