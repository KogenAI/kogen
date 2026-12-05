package main

import (
	"fmt"
	"strings"
)

type helpInfo struct{ usage, purpose, arguments, options, prerequisites, changes, next string }

var helpPages = map[string]helpInfo{
	"init":                    {"", "Prepare a repository for Kogen.", "None.", "None.", "A clean committed Git tree, Git identity and provider login.", "Writes and commits .kogen/project.yaml and .kogen/models.yaml.", "kogen intent shape <slug> <file>"},
	"uninstall":               {"", "Remove the installed Kogen.", "None.", "None.", "An installation made by install.sh.", "Removes the installation and Kogen's Claude Code runtime; retains logins.", "kogen help"},
	"version":                 {"", "Show the Kogen version.", "None.", "None.", "None.", "None.", "kogen help"},
	"context":                 {"[--json] [--project DIR]", "Read checkout-local facts as JSON.", "None.", "--json; --project DIR (default: current directory).", "None.", "None.", "kogen intent list"},
	"completion":              {"<command>", "Show completion commands.", "command: zsh.", "None.", "None.", "None.", "kogen completion zsh"},
	"completion zsh":          {"", "Print standalone Zsh completion.", "None.", "None.", "None.", "None.", "kogen help"},
	"intent":                  {"<command>", "Shape, approve and build an Intent.", "command: shape, recheck, approve, build, recover, resume, resume-corrected, list, usage, export, inspect or preflight.", "See each command's help.", "None.", "None for this listing.", "kogen intent shape --help"},
	"provider":                {"<command>", "Manage provider logins.", "command: login, list, test or update.", "See each command's help.", "None.", "None for this listing.", "kogen provider login --help"},
	"provider login":          {"[<provider>]", "Sign in to a provider. With no provider on an interactive terminal, ask Which account do you want to use? (ChatGPT, Claude subscription, Anthropic API key, SuperGrok, OpenCode Go, QwenCloud or Advanced setup) and guide the sign-in.", "provider: chatgpt, supergrok, opencode-go, anthropic, claude-code, openai-compatible or messages-compatible (experimental); omit it on an interactive terminal for the guided form (piped input needs the provider).", "None.", "ChatGPT or SuperGrok account for browser login; claude-code signs in with Kogen's Claude Code on an interactive terminal (installing its pinned runtime when missing), and piped claude-code input is storage only; other providers read credentials from stdin (openai-compatible and messages-compatible read base URL then key).", "Stores a local login, outside the repository.", "kogen provider list"},
	"provider test":           {"<provider>", "Test the connection of a provider: one minimal streaming request, no tools, to the configured endpoint. Opt-in; never run by Shape, Build or Review.", "provider: openai-compatible (the base_url of the first role in shape, build, review that uses it).", "None.", "An initialized project with an openai-compatible role and a saved key bound to that endpoint's origin.", "Records the result (time, ok or failed with the class, endpoint origin) next to the login in ~/.kogen/credentials, outside the repository; a failed test replaces an earlier success. Prints connection tested <time> (HTTP <status>) and exits 0, or connection test failed with class auth, endpoint, timeout or malformed reply and exits 4. Never prints the key or the reply.", "kogen provider list"},
	"provider update":         {"claude-code", "Check now for a newer Claude Code.", "provider: claude-code.", "None.", "Kogen's Claude Code folder under ~/.kogen/claude-code.", "Downloads a newer Claude Code version when one is announced and makes it active when it passes Kogen's hook self-test; a version that fails is removed and never downloaded again.", "kogen provider list"},
	"provider list":           {"[--json]", "Show local logins and official compatibility, then which of key saved, connection tested and role verified hold for each provider and each role.", "None.", "--json: output JSON.", "None.", "None.", "kogen init"},
	"intent shape":            {"<slug> <file|-> [--revise SHA256] [--project DIR]", "Shape a request, answer pending questions, or revise an exact ready package.", "slug: Intent name; file: request, answers or correction, or - for stdin.", "--revise SHA256: full lowercase SHA-256 from the review card; --project DIR (default: current directory).", "An initialized project and provider login.", "Writes Intent files and local shaping evidence. A successful changed revision requires fresh approval.", "kogen intent approve <slug>"},
	"intent recheck":          {"<slug> [<gate>] [--project DIR]", "Diagnose a retained Shape draft without a model or provider request.", "slug: Intent name; gate: wrong_implementation (default) or contract_review (retained finding only, unavailable for model-free recheck).", "--project DIR (default: current directory).", "A completed matching retained Shape session, current package and project HEAD.", "Read-only; a diagnostic pass does not grant readiness or approval. Exit 0: pass; 5: draft or reference refusal; 3: unavailable, open attribution or runner failure. No timeout is extended and no Build starts.", "kogen intent approve <slug>"},
	"intent approve":          {"<slug> [<hash>] [--by NAME] [--project DIR]", "Show the review card or approve an Intent.", "slug: Intent name; hash: optional card hash.", "--by NAME (default: Git identity); --project DIR (default: current directory).", "An existing Intent.", "Records readiness evidence and, when a hash is supplied, approval.", "kogen intent build <slug>"},
	"intent build":            {"<slug> [--project DIR] [--context FILE]", "Build, verify, review and commit an approved Intent.", "slug: Intent name.", "--project DIR (default: current directory); --context FILE: fresh diagnostic data.", "A clean committed project, current approval and provider login.", "Writes implementation and evidence and commits a successful Build.", "kogen intent inspect <run-id>"},
	"intent resume":           {"<build-id> [--project DIR]", "Continue a stopped Build.", "build-id: stopped Build identifier.", "--project DIR (default: current directory).", "A resumable Build and provider login.", "Continues implementation, verification, review and potentially commits.", "kogen intent inspect <run-id>"},
	"intent resume-corrected": {"<build-id> [<plan-sha256>] [--project DIR]", "Observe a corrected-candidate continuation of a stopped Build, or execute it with the exact digest of its plan.", "build-id: stopped Build identifier; plan-sha256: optional full lowercase SHA-256 digest of the prepared plan.", "--project DIR (default: current directory).", "A Build that stopped as no_progress; provider login for the execution form.", "Without the digest, prints the correction plan as one JSON object and its SHA-256 digest and changes nothing. With the matching digest, runs the original checks and a fresh independent review and commits the corrected tree as one new commit.", "kogen intent inspect <run-id>"},
	"intent recover":          {"<build-id> --output DIR [--project DIR]", "Preserve a protected blocker and clear implementation only.", "build-id: blocked Build identifier.", "--output DIR: required new directory outside checkout; --project DIR (default: current directory).", "A protected blocked Build.", "Writes recovery evidence and clears implementation state.", "kogen intent shape <slug> <file> --revise <sha256>"},
	"intent list":             {"[--json] [--project DIR] [--limit N] [--cursor CURSOR]", "List Intent packages and Build attempts.", "None.", "--json; --project DIR (default: current directory); --limit N (1..100, default: 20); --cursor CURSOR.", "An initialized project.", "None.", "kogen intent inspect <run-id>"},
	"intent inspect":          {"<run-id> [--json] [--project DIR]", "Inspect recorded Build evidence.", "run-id: Build identifier.", "--json; --project DIR (default: current directory).", "An initialized project with recorded evidence.", "None.", "kogen intent list"},
	"intent preflight":        {"<slug> [--json] [--project DIR]", "Observe read-only prerequisites.", "slug: Intent name.", "--json; --project DIR (default: current directory).", "An initialized project.", "None.", "kogen intent build <slug>"},
	"intent usage":            {"[run-id] [options]", "Explain local retained provider usage.", "run-id: optional Build identifier.", "--project DIR (default: current directory); --json; --lineage (requires run-id); --limit N (1..100, default: 20); --slug, --phase, --role, --model, --effective-model, --effort, --effective-effort, --outcome, --pass, --repair, --since, --until filters; --group-by (default: phase,role; fields: project,slug,lineage,phase,role,model,effective-model,effort,effective-effort,outcome,pass,repair). Times use UTC RFC3339.", "An initialized project.", "None.", "kogen intent list"},
	"intent export":           {"<run-id> --output <file> [--project DIR]", "Export one versioned JSON receipt of the retained native evidence of a Build lineage to a private file outside the checkout, before the runner cleans up the disposable checkout.", "run-id: Build identifier (8 lowercase hex characters).", "--output FILE (required): regular file outside the checkout; --project DIR (default: current directory); --request-id TEXT; --request-revision TEXT; --studio-workspace, --studio-project, --studio-repo, --studio-queue-item TEXT (all four together or none). Request and Studio values are copied exactly, each at most 256 bytes of UTF-8 without control characters.", "An initialized project with retained local evidence. No provider, credentials or installed runtime.", "Writes one private (0600) file outside the checkout; changes no native evidence. Identical existing bytes are reused; different bytes are export_conflict.", "kogen intent usage <run-id> --lineage"},
}

func commandHelp(path string) string {
	h := helpPages[path]
	suffix := ""
	if h.usage != "" {
		suffix = " " + h.usage
	}
	return fmt.Sprintf("Usage: kogen %s%s\n\nPurpose: %s\nArguments: %s\nOptions: %s\n  --help, -h: Show this help.\nPrerequisites: %s\nChanges: %s\nExit codes: 0 success; 1 operation failed; 2 invalid arguments; 3 environment error; 4 provider failure; 5 refusal or action required; signals use 128 plus signal number.\nNext: %s\n", path, suffix, h.purpose, h.arguments, h.options, h.prerequisites, h.changes, h.next)
}

// helpDispatch handles help before local reads or runtime lookup, while scanning all options.
func helpDispatch(args []string) (bool, int) {
	if len(args) == 0 {
		return false, 0
	}
	path, n := args[0], 1
	if len(args) > 1 && (path == "intent" || path == "provider" || path == "completion") {
		if _, ok := helpPages[path+" "+args[1]]; ok {
			path += " " + args[1]
			n = 2
		} else if !strings.HasPrefix(args[1], "-") {
			return false, 0
		}
	}
	if _, ok := helpPages[path]; !ok {
		return false, 0
	}
	rest := args[n:]
	allowed := map[string]bool{}
	for _, x := range helpOptions(path) {
		allowed[x] = true
	}
	hasHelp := false
	end := false
	for i := 0; i < len(rest); i++ {
		a := rest[i]
		if end {
			continue
		}
		if a == "--" {
			end = true
			continue
		}
		if isHelpFlag(a) {
			hasHelp = true
			continue
		}
		if strings.HasPrefix(a, "--") {
			name, _, eq := strings.Cut(strings.TrimPrefix(a, "--"), "=")
			if allowed[name] && !eq && name != "json" && name != "lineage" && i+1 < len(rest) {
				i++
			}
		}
	}
	if !hasHelp {
		return false, 0
	}
	end = false
	for i := 0; i < len(rest); i++ {
		a := rest[i]
		if end {
			continue
		}
		if a == "--" {
			end = true
			continue
		}
		if isHelpFlag(a) {
			continue
		}
		if strings.HasPrefix(a, "-") && a != "-" {
			name, _, eq := strings.Cut(strings.TrimPrefix(a, "--"), "=")
			if !strings.HasPrefix(a, "--") || !allowed[name] {
				fmt.Printf("kogen %s: unknown option '%s'\n", path, a)
				return true, 2
			}
			if !eq && name != "json" && name != "lineage" && i+1 < len(rest) {
				i++
			}
		}
	}
	fmt.Print(commandHelp(path))
	return true, 0
}

func helpOptions(path string) []string {
	if leaf, ok := leaves[path]; ok {
		return leaf.options
	}
	switch path {
	case "context", "intent inspect", "intent preflight":
		return []string{"project", "json"}
	case "intent list":
		return []string{"project", "json", "limit", "cursor"}
	case "intent usage":
		return []string{"project", "json", "lineage", "limit", "slug", "phase", "role", "model", "effective-model", "effort", "effective-effort", "outcome", "pass", "repair", "since", "until", "group-by"}
	case "intent export":
		return []string{"project", "output", "request-id", "request-revision", "studio-workspace", "studio-project", "studio-repo", "studio-queue-item"}
	}
	return nil
}
