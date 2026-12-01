package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/KogenAI/kogen-coordinator/git"
	"github.com/KogenAI/kogen-loop/sys"
	"github.com/KogenAI/kogen-shaping/shape"
)

type recheckEvent struct {
	Event      string `json:"event"`
	Head       string `json:"head"`
	Hash       string `json:"sha256"`
	Package    string `json:"package"`
	Result     string `json:"result"`
	Properties []struct {
		Name      string   `json:"property"`
		Kind      string   `json:"kind"`
		Scenarios []string `json:"scenarios"`
	} `json:"properties"`
	Items []struct {
		Scenario  string `json:"scenario"`
		Why       string `json:"why"`
		Evidenced bool   `json:"evidenced"`
	} `json:"items"`
	Environment []struct {
		Scenario  string `json:"scenario"`
		Why       string `json:"why"`
		Evidenced bool   `json:"evidenced"`
	} `json:"environment"`
}

func recheck(ctx context.Context, s *sys.Session, root, slug, gate string) (int, error) {
	fail := func(reason, text string, code int) (int, error) {
		return 0, sys.Fail("intent", reason, text+"\n  gate: "+gate, code)
	}
	if gate != "wrong_implementation" && gate != "contract_review" {
		return fail("recheck_unavailable", "unsupported gate", 3)
	}
	hash, err := shape.RecheckDraftHash(root, slug)
	if err != nil {
		return fail("recheck_unavailable", "current draft unavailable: "+err.Error(), 3)
	}
	repo := git.New(root, s.Env)
	head := repo.Head()
	if head == "" {
		return fail("recheck_unavailable", "project HEAD unavailable", 3)
	}
	name := filepath.Join(root, ".kogen", "local", "shaping", slug, "events.ndjson")
	if !localRecheckCustody(root, name) {
		return fail("recheck_unavailable", "retained custody is not checkout-local", 3)
	}
	f, err := os.Open(name)
	if err != nil {
		return fail("recheck_unavailable", "retained custody unavailable: "+err.Error(), 3)
	}
	defer f.Close()
	var current, selected []recheckEvent
	scan := bufio.NewScanner(f)
	scan.Buffer(make([]byte, 4096), 16*1024*1024)
	for scan.Scan() {
		var e recheckEvent
		if json.Unmarshal(scan.Bytes(), &e) != nil {
			return fail("recheck_unavailable", "unreadable retained custody", 3)
		}
		current = append(current, e)
		if e.Event == "session_end" {
			selected = current
			current = nil
		}
	}
	if scan.Err() != nil || len(current) > 0 || len(selected) == 0 {
		return fail("recheck_unavailable", "incomplete retained custody", 3)
	}
	var static *recheckEvent
	var props *recheckEvent
	var review *recheckEvent
	for i := range selected {
		e := &selected[i]
		switch e.Event {
		case "static_checks":
			static = e
			props = nil
			review = nil
		case "property_check":
			if static != nil && e.Package == hash {
				props = e
			}
		case "contract_review":
			if static != nil && e.Package == hash {
				review = e
			}
		}
	}
	if static == nil || static.Head != head || static.Hash != hash {
		return fail("recheck_unavailable", "retained custody does not match current HEAD and package", 3)
	}
	if gate == "contract_review" {
		text := "contract_review is unavailable for model-free recheck; retained findings are not a new verdict"
		if review != nil {
			text += "\n  retained result: " + review.Result
			for _, it := range review.Items {
				if it.Evidenced {
					text += "\n  scenario: " + it.Scenario + "\n  evidence: " + it.Why
				}
			}
			for _, it := range review.Environment {
				if it.Evidenced {
					text += "\n  scenario: " + it.Scenario + "\n  evidence: " + it.Why
				}
			}
		}
		return fail("recheck_unavailable", text, 3)
	}
	if props == nil || len(props.Properties) == 0 {
		return fail("recheck_unavailable", "retained properties unavailable", 3)
	}
	tree, err := repo.Resolve(head + "^{tree}")
	if err != nil {
		return fail("recheck_unavailable", "HEAD tree unavailable: "+err.Error(), 3)
	}
	dir, err := os.MkdirTemp("", "kogen-recheck-")
	if err != nil {
		return fail("recheck_runner_failure", err.Error(), 3)
	}
	defer os.RemoveAll(dir)
	if _, err = repo.Materialize(tree, dir); err != nil {
		return fail("recheck_runner_failure", err.Error(), 3)
	}
	in := shape.RecheckInput{Project: root, Pinned: dir, Slug: slug, DraftHash: hash}
	for _, p := range props.Properties {
		in.Properties = append(in.Properties, shape.RecheckProperty{Name: p.Name, Kind: p.Kind, Scenarios: p.Scenarios})
	}
	report, err := shape.Recheck(ctx, in)
	if err != nil {
		if ctx.Err() != nil {
			return 0, ctx.Err()
		}
		return fail("recheck_runner_failure", err.Error(), 3)
	}
	details := report.Text + "\n  gate: " + gate
	if report.Gate != "" && report.Gate != gate {
		details += "\n  reported gate: " + report.Gate
	}
	if report.Scenario != "" {
		details += "\n  scenario: " + report.Scenario
	}
	if report.Command != "" {
		details += "\n  command: " + report.Command + fmt.Sprintf("\n  command exit: %d", report.ExitCode)
	}
	if report.RunnerKind != "" {
		details += "\n  runner: " + report.RunnerKind
	}
	for _, e := range report.Evidence {
		details += "\n  evidence: " + e
	}
	switch {
	case report.Verdict == shape.RecheckRunnerFailure:
		return 0, sys.Fail("intent", "recheck_runner_failure", details, 3)
	case report.Verdict != "":
		return 0, sys.Fail("intent", "recheck_refused", details, 5)
	case report.Unavailable || report.AttributionOpen:
		return 0, sys.Fail("intent", "recheck_unavailable", details, 3)
	}
	fmt.Printf("recheck %s: pass (diagnostic only)\n  %s\n", slug, strings.TrimSpace(details))
	return 0, nil
}

// Custody must be at the selected checkout and slug, not redirected to another record.
func localRecheckCustody(root, name string) bool {
	original := root
	root, err := filepath.EvalSymlinks(root)
	if err != nil {
		return false
	}
	rel, err := filepath.Rel(original, name)
	// The caller may have supplied a symlinked checkout root.
	if err != nil || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return false
	}
	resolved, err := filepath.EvalSymlinks(name)
	if err != nil {
		return false
	}
	info, err := os.Stat(resolved)
	return err == nil && info.Mode().IsRegular() && resolved == filepath.Join(root, rel)
}
