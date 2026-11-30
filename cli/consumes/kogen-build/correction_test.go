package consumes

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/KogenAI/kogen-build/build"
	"github.com/KogenAI/kogen-coordinator/project"
	"github.com/KogenAI/kogen-loop/sys"
)

// kogen cli/engine.go calls the typed correction methods of build.ResumeInput: PrepareCorrection
// for the read-only observe form of `kogen intent resume-corrected <build-id>`, and
// ExecuteCorrection with the prepared build.CorrectionPlan for the exact-digest form. The exit
// code is used only when the error is nil, as for Build, Resume and Recover.
var (
	_ func(build.ResumeInput, context.Context, *sys.Session) (build.CorrectionPlan, error)      = build.ResumeInput.PrepareCorrection
	_ func(build.ResumeInput, context.Context, *sys.Session, build.CorrectionPlan) (int, error) = build.ResumeInput.ExecuteCorrection
)

// says answers one builder request with text only: a round that makes no edits.
func says(text string) handler {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("X-Request-Id", "req-fixture")
		io.WriteString(w, frame(map[string]any{"type": "response.output_item.done", "output_index": 0, "item": map[string]any{
			"type": "message", "id": "msg-say", "role": "assistant",
			"content": []any{map[string]any{"type": "output_text", "text": text}}}}))
		io.WriteString(w, frame(map[string]any{"type": "response.completed", "response": map[string]any{"usage": map[string]any{
			"input_tokens": 1, "input_tokens_details": map[string]any{"cached_tokens": 0},
			"output_tokens": 1, "output_tokens_details": map[string]any{"reasoning_tokens": 0}}}}))
	}
}

// checkLog adds a project check that appends one line per verification pass, so a fresh check run
// is observable.
func checkLog(path string) func(*project.Config) {
	return func(cfg *project.Config) {
		cfg.Checks = append(cfg.Checks, project.Check{Name: "log", Run: "echo run >> '" + path + "'"})
	}
}

// noProgress is a Build that stopped as no_progress: the first round writes app.txt and raises the
// flag that turns the redWhile check red, and the next rounds make no edits after the builder was
// told the pass is red. The flag is removed afterwards, so a corrected candidate can pass the
// original checks. It returns the Build's id.
func (e *env) noProgress(t *testing.T, flag string) string {
	t.Helper()
	f := e.prov
	f.then(
		f.calls("write_file", map[string]any{"path": "app.txt", "content": "started\n"},
			"shell", map[string]any{"command": "touch '" + flag + "'"},
			"finish", map[string]any{"summary": "first round"}),
		says("The pass remains red; I made no correction."),
		says("Still nothing to add."),
		says("Nothing more."))
	a := e.build()
	if a.exit != 1 {
		t.Fatalf("exit %d, err %v\n%s", a.exit, a.err, a.shown())
	}
	ids := e.runIDs()
	equal(t, "runs", len(ids), 1)
	id := ids[0]
	var result struct {
		Outcome string `json:"outcome"`
	}
	if err := json.Unmarshal([]byte(e.read(filepath.Join(".kogen/local/runs", id, "result.json"))), &result); err != nil {
		t.Fatal(err)
	}
	equal(t, "outcome", result.Outcome, "no_progress")
	if err := os.Remove(flag); err != nil {
		t.Fatal(err)
	}
	return id
}

// readLog reads a file outside the checkout.
func readLog(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// correctionInput is the input kogen builds for both forms of resume-corrected.
func (e *env) correctionInput(id string) build.ResumeInput {
	return build.ResumeInput{Deps: e.deps(), Project: e.root, ID: id}
}

// TestPrepareCorrectionIsAReadOnlyRepeatableObservation: PrepareCorrection observes the stopped
// Build and the caller's corrected tree without a run, a provider request, a checkout write or a
// commit, and a repeat on unchanged state returns the same plan (the CLI prints its SHA-256).
func TestPrepareCorrectionIsAReadOnlyRepeatableObservation(t *testing.T) {
	flag := filepath.Join(physical(t, t.TempDir()), "red")
	log := filepath.Join(physical(t, t.TempDir()), "checks")
	e := newEnv(t, checkLog(log), redWhile(flag))
	start := e.head()
	id := e.noProgress(t, flag)
	e.write("app.txt", "candidate\n")
	checksBefore := readLog(t, log)
	runs, requests := len(e.runIDs()), len(e.prov.requests())
	status := e.gitOut("status", "--porcelain", "--untracked-files=all")
	checkpoint := e.read(filepath.Join(".kogen/local/runs", id, "checkpoint.json"))
	result := e.read(filepath.Join(".kogen/local/runs", id, "result.json"))

	in := e.correctionInput(id)
	s, _ := e.session()
	p, err := in.PrepareCorrection(context.Background(), s)
	if err != nil {
		t.Fatalf("prepare: %v\n%s", err, p.HeldReason)
	}
	equal(t, "plan Build", p.BuildID, id)
	equal(t, "plan slug", p.Slug, testSlug)
	equal(t, "plan start", p.Start, start)
	equal(t, "held reason", p.HeldReason, "")
	if !reflect.DeepEqual(p.ChangedPaths, []string{"app.txt"}) {
		t.Fatalf("changed paths %v, want [app.txt]", p.ChangedPaths)
	}
	if p.SavedCandidateTree == "" || p.CorrectedTree == "" || p.SavedCandidateTree == p.CorrectedTree {
		t.Fatalf("plan trees %q and %q, want two different observed trees", p.SavedCandidateTree, p.CorrectedTree)
	}
	again, err := in.PrepareCorrection(context.Background(), s)
	if err != nil || !reflect.DeepEqual(p, again) {
		t.Fatalf("repeat: %+v %v, want the same plan", again, err)
	}
	b1, _ := json.Marshal(p)
	b2, _ := json.Marshal(again)
	equal(t, "canonical plan", string(b1), string(b2))

	equal(t, "checks", readLog(t, log), checksBefore)
	equal(t, "HEAD", e.head(), start)
	equal(t, "app.txt", e.read("app.txt"), "candidate\n")
	equal(t, "status", e.gitOut("status", "--porcelain", "--untracked-files=all"), status)
	equal(t, "runs", len(e.runIDs()), runs)
	equal(t, "requests", len(e.prov.requests()), requests)
	equal(t, "parent checkpoint", e.read(filepath.Join(".kogen/local/runs", id, "checkpoint.json")), checkpoint)
	equal(t, "parent result", e.read(filepath.Join(".kogen/local/runs", id, "result.json")), result)
}

// TestExecuteCorrectionLandsOneCommitWithFreshChecksAndReview: ExecuteCorrection with the prepared
// plan runs the original checks again and one fresh independent review (no builder round), lands
// exactly one commit holding the whole final diff against the start HEAD, and leaves the original
// Build's records unchanged while the new run names it as its parent.
func TestExecuteCorrectionLandsOneCommitWithFreshChecksAndReview(t *testing.T) {
	flag := filepath.Join(physical(t, t.TempDir()), "red")
	log := filepath.Join(physical(t, t.TempDir()), "checks")
	e := newEnv(t, checkLog(log), redWhile(flag))
	start := e.head()
	id := e.noProgress(t, flag)
	e.write("app.txt", "candidate\n")
	checkpoint := e.read(filepath.Join(".kogen/local/runs", id, "checkpoint.json"))
	result := e.read(filepath.Join(".kogen/local/runs", id, "result.json"))
	checksBefore := strings.Count(readLog(t, log), "\n")

	in := e.correctionInput(id)
	s, out := e.session()
	p, err := in.PrepareCorrection(context.Background(), s)
	if err != nil {
		t.Fatalf("prepare: %v", err)
	}
	requests := len(e.prov.requests())
	e.prov.replace(e.prov.submitReview("approve"))
	code, err := in.ExecuteCorrection(context.Background(), s, p)
	if code != 0 || err != nil {
		t.Fatalf("exit %d, err %v\n%s", code, err, out)
	}
	contains(t, "stdout", out.String(), "landed fixture ")
	equal(t, "commits", e.gitOut("rev-list", "--count", start+"..HEAD"), "1")
	equal(t, "committed app.txt", e.gitOut("show", "HEAD:app.txt"), "candidate")
	names := e.gitOut("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD")
	for _, want := range []string{"app.txt", ".kogen/intents/fixture/intent.md", ".kogen/intents/fixture/acceptance.feature", stepsFile} {
		contains(t, "commit paths", names, want)
	}
	if got := strings.Count(readLog(t, log), "\n"); got <= checksBefore {
		t.Fatalf("check runs %d, want more than %d: the original checks did not run again", got, checksBefore)
	}
	fresh := e.prov.requests()[requests:]
	if len(fresh) != 1 || !strings.Contains(fresh[0], "You review code") {
		t.Fatalf("requests after execute %d, want exactly one fresh review request", len(fresh))
	}
	var child string
	for _, c := range e.runIDs() {
		if c != id {
			child = c
		}
	}
	if child == "" {
		t.Fatalf("no new run beside %s: %v", id, e.runIDs())
	}
	contains(t, "child lineage", e.read(filepath.Join(".kogen/local/runs", child, "log.jsonl")), `"parent":"`+id+`"`)
	equal(t, "parent checkpoint", e.read(filepath.Join(".kogen/local/runs", id, "checkpoint.json")), checkpoint)
	equal(t, "parent result", e.read(filepath.Join(".kogen/local/runs", id, "result.json")), result)
}

// TestExecuteCorrectionRefusesChangedEvidenceBeforeAnyEffect: a plan whose native evidence changed
// since PrepareCorrection (a substituted tree, a changed protected file) is refused as
// candidate/resume_refused with exit 1 before any run, provider request or commit.
func TestExecuteCorrectionRefusesChangedEvidenceBeforeAnyEffect(t *testing.T) {
	for _, c := range []struct {
		name, want string
		change     func(e *env)
	}{
		{"substituted tree", "correction plan changed", func(e *env) { e.write("app.txt", "substituted\n") }},
		{"changed protected file", "baseline changed: .kogen/intents/fixture/acceptance.feature",
			func(e *env) {
				e.write(".kogen/intents/fixture/acceptance.feature", testFeature+"\n# changed after the plan\n")
			}},
	} {
		t.Run(c.name, func(t *testing.T) {
			flag := filepath.Join(physical(t, t.TempDir()), "red")
			e := newEnv(t, redWhile(flag))
			start := e.head()
			id := e.noProgress(t, flag)
			e.write("app.txt", "candidate\n")
			in := e.correctionInput(id)
			s, _ := e.session()
			p, err := in.PrepareCorrection(context.Background(), s)
			if err != nil {
				t.Fatalf("prepare: %v", err)
			}
			c.change(e)
			app := e.read("app.txt")
			runs, requests := len(e.runIDs()), len(e.prov.requests())
			e.prov.replace(e.prov.submitReview("approve"))
			code, err := in.ExecuteCorrection(context.Background(), s, p)
			refusal := asRefusal(t, err)
			want := "candidate/resume_refused: Build " + id + ": " + c.want
			if code != 1 || refusal.Exit != 1 || !strings.HasPrefix(refusal.Render(), want) {
				t.Fatalf("exit %d, error %q (exit %d), want prefix %q", code, refusal.Render(), refusal.Exit, want)
			}
			equal(t, "HEAD", e.head(), start)
			equal(t, "app.txt", e.read("app.txt"), app)
			equal(t, "runs", len(e.runIDs()), runs)
			equal(t, "requests", len(e.prov.requests()), requests)
		})
	}
}
