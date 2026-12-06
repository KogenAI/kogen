package main

import (
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/KogenAI/kogen-loop/sys"
)

// The lane that drives Kogen reads one machine-readable result per stage instead of parsing
// the text: .kogen/local/results/<slug>/<stage>.json, written atomically when `kogen intent
// shape|approve|build` exits, whatever the outcome (docs/configuration.md).
// outcome: ok, refused (a <class>/<reason> refusal), failed, stopped (interrupted or stopped
// Build) or pending (exit 5: the owner must answer, or the approval card awaits its hash).
type stageResult struct {
	Schema     int     `json:"schema"`
	Stage      string  `json:"stage"`
	Slug       string  `json:"slug"`
	Outcome    string  `json:"outcome"`
	Code       *string `json:"code"`
	Line       string  `json:"line,omitempty"`
	Next       string  `json:"next,omitempty"`
	Exit       int     `json:"exit"`
	Seconds    float64 `json:"seconds"`
	BuildID    string  `json:"build_id,omitempty"`
	CardSHA256 string  `json:"card_sha256,omitempty"`
	Commit     string  `json:"commit,omitempty"`
}

var cardLineRe = regexp.MustCompile(`^SHA-256: ([0-9a-f]{64})$`)

// stageSeen is what the running command printed or returned, kept by the one place each of
// them already passes through: the session's stdout and exitForPrefix.
var stageSeen struct {
	err              error
	partial          string
	next, card, last string
	stopped          string // the last `failed ...` or `stopped ...` line of a Build
}

// seenWriter passes the session's output through and notes the lines the result needs.
type seenWriter struct{ w io.Writer }

func (s seenWriter) Write(p []byte) (int, error) {
	lines := strings.Split(stageSeen.partial+string(p), "\n")
	stageSeen.partial = lines[len(lines)-1]
	for _, l := range lines[:len(lines)-1] {
		noteLine(l)
	}
	return s.w.Write(p)
}

func noteLine(l string) {
	if strings.TrimSpace(l) == "" {
		return
	}
	stageSeen.last = l
	if strings.HasPrefix(l, "Next: ") {
		stageSeen.next = l
	}
	if m := cardLineRe.FindStringSubmatch(l); m != nil {
		stageSeen.card = m[1]
	}
	if strings.HasPrefix(l, "failed ") || strings.HasPrefix(l, "stopped ") {
		stageSeen.stopped = l
	}
}

func runDirs(project string) map[string]bool {
	found := map[string]bool{}
	dirs, _ := filepath.Glob(filepath.Join(project, ".kogen", "local", "runs", "*"))
	for _, d := range dirs {
		found[filepath.Base(d)] = true
	}
	return found
}

// withResult runs one Intent command and writes its stage result. Commands that are not
// shape, approve or build, and a slug that is not a valid one, write nothing.
func withResult(inv *invocation, project string, command func() int) int {
	stage := inv.command
	if (stage != "shape" && stage != "approve" && stage != "build") || !slugRe.MatchString(inv.slug) {
		return command()
	}
	before, began := runDirs(project), time.Now()
	stageSeen.err, stageSeen.partial, stageSeen.next, stageSeen.card, stageSeen.last, stageSeen.stopped = nil, "", "", "", "", ""
	code := command()
	noteLine(stageSeen.partial)
	r := stageResult{Schema: 1, Stage: stage, Slug: inv.slug, Exit: code, Next: stageSeen.next, CardSHA256: stageSeen.card,
		Seconds: float64(time.Since(began).Milliseconds()) / 1000}
	var in *sys.Interrupted
	var e *sys.Error
	switch {
	case code == 0 && stageSeen.err == nil:
		r.Outcome = "ok"
	case errors.As(stageSeen.err, &in):
		r.Outcome, r.Line = "stopped", in.Error()
	case errors.As(stageSeen.err, &e):
		code := e.Class + "/" + e.Reason
		r.Outcome, r.Code, r.Line = "refused", &code, e.Error()
		for _, l := range e.Lines {
			if strings.HasPrefix(l, "Next: ") {
				r.Next = l
			}
		}
	default:
		r.Outcome, r.Line = "failed", stageSeen.last
		switch {
		case stageSeen.err != nil:
			r.Line = stageSeen.err.Error()
		case code == 5:
			r.Outcome = "pending"
		case stageSeen.stopped != "":
			r.Line = stageSeen.stopped
			if strings.HasPrefix(r.Line, "stopped ") {
				r.Outcome = "stopped"
			}
		}
	}
	if inv.hash != "" && stage == "approve" {
		r.CardSHA256 = inv.hash
	}
	for id := range runDirs(project) {
		if !before[id] {
			r.BuildID = id
		}
	}
	if raw, err := os.ReadFile(filepath.Join(project, ".kogen", "local", "runs", r.BuildID, "result.json")); err == nil && r.BuildID != "" {
		var m struct{ Commit string }
		if json.Unmarshal(raw, &m) == nil {
			r.Commit = m.Commit
		}
	}
	writeResult(project, r)
	return code
}

// writeResult is best effort: the command's own exit code is never changed by it.
func writeResult(project string, r stageResult) {
	if st, err := os.Stat(project); err != nil || !st.IsDir() {
		return
	}
	dir := filepath.Join(project, ".kogen", "local", "results", r.Slug)
	data, err := json.MarshalIndent(r, "", "  ")
	if err != nil || os.MkdirAll(dir, 0o755) != nil {
		return
	}
	tmp, err := os.CreateTemp(dir, "."+r.Stage+"-*.tmp")
	if err != nil {
		return
	}
	_, werr := tmp.Write(append(data, '\n'))
	if cerr := tmp.Close(); werr != nil || cerr != nil || os.Rename(tmp.Name(), filepath.Join(dir, r.Stage+".json")) != nil {
		os.Remove(tmp.Name())
	}
}
