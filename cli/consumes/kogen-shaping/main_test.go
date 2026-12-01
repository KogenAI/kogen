package consumes

import (
	"context"
	"github.com/KogenAI/kogen-coordinator/git"
	"github.com/KogenAI/kogen-shaping/shape"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestMain isolates the process from the caller: no inherited GIT_* or KOGEN_* variable, no
// global or system Git configuration, and a HOME of its own. Shaping runs Git and the project's
// commands with the session's environment, which the fixtures build from this one.
func TestMain(m *testing.M) {
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		if strings.HasPrefix(k, "GIT_") || strings.HasPrefix(k, "KOGEN_") || k == "EMAIL" {
			os.Unsetenv(k)
		}
	}
	home, err := os.MkdirTemp("", "kogen-consumes-shaping-home-")
	if err != nil {
		panic(err)
	}
	os.Setenv("HOME", home)
	os.Setenv("GIT_CONFIG_GLOBAL", "/dev/null")
	os.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	os.Setenv("GIT_TERMINAL_PROMPT", "0")
	code := m.Run()
	os.RemoveAll(home)
	os.Exit(code)
}

func TestRecheckReferenceWitness(t *testing.T) {
	f := newFx(t, false)
	f.write("answer.txt", "green\n")
	f.write("green.ndjson", report("PASSED"))
	f.write("red.ndjson", report("FAILED"))
	f.write("accept.sh", "#!/bin/sh\ncase $(cat answer.txt) in green) cp green.ndjson \"$KOGEN_ACCEPTANCE_REPORT\"; exit 0;; red) cp red.ndjson \"$KOGEN_ACCEPTANCE_REPORT\"; exit 1;; esac\n")
	f.commitAll("reference fixture")
	f.write(".kogen/intents/fixture/intent.md", intentMD)
	f.write(".kogen/intents/fixture/acceptance.feature", feature)
	f.write("features/steps/fixture_steps.js", "// fixture\n")
	f.write(".kogen/intents/fixture/controls.json", `{"correct":{"files":{"answer.txt":"red\n"}},"wrong":[]}`)
	hash, err := shape.RecheckDraftHash(f.root, slug)
	if err != nil {
		t.Fatal(err)
	}
	repo := git.New(f.root, f.env)
	tree, err := repo.Resolve(repo.Head() + "^{tree}")
	if err != nil {
		t.Fatal(err)
	}
	pinned := filepath.Join(f.base, "pinned")
	if _, err = repo.Materialize(tree, pinned); err != nil {
		t.Fatal(err)
	}
	r, err := shape.Recheck(context.Background(), shape.RecheckInput{Project: f.root, Pinned: pinned, Slug: slug, DraftHash: hash, Properties: []shape.RecheckProperty{{Name: "Candidate succeeds", Kind: "new", Scenarios: []string{"First"}}}})
	if err != nil || r.Verdict != shape.RecheckReferenceFail || r.Scenario != "First" || r.Command != "sh accept.sh" || len(r.Evidence) == 0 {
		t.Fatalf("report: %+v error: %v", r, err)
	}
}
