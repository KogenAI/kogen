package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// readStageResult reads .kogen/local/results/<slug>/<stage>.json of the fixture project.
func readStageResult(t *testing.T, c *approveCLI, stage string) map[string]any {
	t.Helper()
	dir := filepath.Join(c.Root, ".kogen", "local", "results", approveSlug)
	raw, err := os.ReadFile(filepath.Join(dir, stage+".json"))
	if err != nil {
		t.Fatalf("no %s result: %v", stage, err)
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("%s result is not JSON: %v\n%s", stage, err, raw)
	}
	if left, _ := filepath.Glob(filepath.Join(dir, ".*.tmp")); len(left) > 0 {
		t.Errorf("temporary result files left behind: %v", left)
	}
	return m
}

// A stage writes one machine-readable result, so the lane never parses the text: a card
// that awaits its hash, a refusal with its code and line, and a successful approval.
func TestIntentStageResultFiles(t *testing.T) {
	t.Parallel()
	c := buildApproveCLI(t, approveSpec{
		Setup:  []string{"sh ./setup.sh"},
		Accept: "sh ./accept.sh",
		Scripts: map[string]string{
			"setup.sh":  "#!/bin/sh\nexit 0\n",
			"accept.sh": "#!/bin/sh\ncp '@AUX@/green.ndjson' \"$KOGEN_ACCEPTANCE_REPORT\"\n",
		},
	})
	card := c.card(2 * time.Minute)
	hash := fullHashRe.FindString(card.Stdout)
	if card.Exit != 5 || hash == "" {
		t.Fatalf("card exit %d, hash %q\n%s\n%s", card.Exit, hash, card.Stdout, card.Stderr)
	}
	r := readStageResult(t, c, "approve")
	if r["schema"] != float64(1) || r["stage"] != "approve" || r["slug"] != approveSlug || r["outcome"] != "pending" ||
		r["exit"] != float64(5) || r["card_sha256"] != hash {
		t.Errorf("card result = %v", r)
	}

	bad := c.run(time.Minute, "intent", "approve", approveSlug, strings.Repeat("0", 64))
	if bad.Exit == 0 {
		t.Fatalf("a wrong hash was approved:\n%s", bad.Stdout)
	}
	line := strings.SplitN(bad.Stdout, "\n", 2)[0]
	r = readStageResult(t, c, "approve")
	if r["outcome"] != "refused" || r["line"] != line || r["exit"] != float64(bad.Exit) ||
		r["code"] != strings.SplitN(line, ":", 2)[0] || !strings.Contains(line, "/") {
		t.Errorf("refusal result = %v, want the refusal line %q", r, line)
	}

	ok := c.run(time.Minute, "intent", "approve", approveSlug, hash)
	if ok.Exit != 0 {
		t.Fatalf("approval exit %d\n%s\n%s", ok.Exit, ok.Stdout, ok.Stderr)
	}
	r = readStageResult(t, c, "approve")
	if r["outcome"] != "ok" || r["code"] != nil || r["exit"] != float64(0) || r["card_sha256"] != hash || r["next"] != "Next: kogen intent build "+approveSlug {
		t.Errorf("approval result = %v", r)
	}

	// A refusal before any model or command runs is covered too (the request file is absent).
	shape := c.run(time.Minute, "intent", "shape", approveSlug, filepath.Join(c.Aux, "absent.md"))
	r = readStageResult(t, c, "shape")
	if shape.Exit != 2 || r["outcome"] != "refused" || r["code"] != "intent/request_unavailable" {
		t.Errorf("shape refusal result = %v (exit %d)", r, shape.Exit)
	}
}
