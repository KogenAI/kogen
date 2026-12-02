package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

// The export tests drive the real `kogen intent export` read path through localRead in a
// subprocess (the existing TestLocalReadProcess helper) over a factProject checkout, and read
// back the private file it writes. They cover the payload rules the acceptance scenarios do not
// isolate: first-red selection, safe-identifier filtering, duplicate attribution, unknown versus
// zero counters, option validation and destination refusals.

const (
	exA    = "a1b2c3d4"
	exB    = "e5f6a7b8"
	exSlug = "trace-demo"
	exBase = "1111111111111111111111111111111111111111"
	exT1   = "3333333333333333333333333333333333333333"
	exT2   = "4444444444444444444444444444444444444444"
	exCmt  = "5555555555555555555555555555555555555555"
)

// runExport runs one export command line in a subprocess and returns its exit code and envelope.
func runExport(t *testing.T, args ...string) (int, object) {
	t.Helper()
	raw, _ := json.Marshal(args)
	cmd := exec.Command(os.Args[0], "-test.run=^TestLocalReadProcess$")
	cmd.Env = append(os.Environ(), "KOGEN_LOCAL_ARGS="+string(raw))
	out, e := cmd.CombinedOutput()
	code := 0
	if e != nil {
		if x, ok := e.(*exec.ExitError); ok {
			code = x.ExitCode()
		} else {
			t.Fatalf("%v: %v: %s", args, e, out)
		}
	}
	var report object
	if json.Unmarshal(out, &report) != nil {
		t.Fatalf("%v: not one JSON line: %s", args, out)
	}
	if report["kind"] != "export" {
		t.Fatalf("%v: kind %v", args, report["kind"])
	}
	return code, report
}

func exPut(t *testing.T, root, rel string, v any) {
	t.Helper()
	p := filepath.Join(root, rel)
	if e := os.MkdirAll(filepath.Dir(p), 0700); e != nil {
		t.Fatal(e)
	}
	b, e := json.Marshal(v)
	if e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(p, b, 0600); e != nil {
		t.Fatal(e)
	}
}

func exLines(events []object) string {
	parts := []string{}
	for _, e := range events {
		b, _ := json.Marshal(e)
		parts = append(parts, string(b))
	}
	return strings.Join(parts, "\n") + "\n"
}

func exFacts(t *testing.T, root, id string, extra object) {
	t.Helper()
	c, reason := discover(root)
	if reason != "" {
		t.Fatal(reason)
	}
	m := object{
		"checkout_id": c["id"], "slug": exSlug, "run_id": id, "resumed_from": nil, "root_run": id,
		"started_at": "2026-11-20T10:00:00Z", "state": "active", "phase": "building", "verification_pass": nil,
		"verification": []any{}, "reviews": []any{}, "reason": nil, "blockers": []any{}, "commit": nil,
		"resume_status": "unsupported", "evidence_truncated": false,
		"locations": object{"candidate": root, "run_dir": filepath.Join(root, ".kogen/local/runs", id)},
	}
	for k, v := range extra {
		m[k] = v
	}
	exPut(t, root, ".kogen/local/facts/"+id+".json", m)
}

func exRow(id, response string, usage object, extra object) object {
	p := object{"operation_id": "op-" + id, "attempt_id": "at-" + id, "provider_response_id": response,
		"timestamp": "2026-11-20T10:00:00Z", "outcome": "completed", "usage": usage, "wall_ms": 900}
	for k, v := range extra {
		p[k] = v
	}
	return object{"event": "provider_attempt", "provider": p}
}

// exLineage writes the two-attempt fixture; side selects where the first red is proven.
func exLineage(t *testing.T, side string) (object, string) {
	t.Helper()
	c := factProject(t)
	root := c["root"].(string)
	before := object{"state": "passed"}
	if side == "baseline" {
		before = object{"state": "failed", "status": 1}
	}
	comparison := object{"after_pass": 1, "checks": []any{
		object{"name": "build", "before": object{"state": "passed"}, "after": object{"state": "passed"}},
		object{"name": "test", "before": before, "after": object{"state": "failed", "status": 2}},
	}}
	green := object{"after_pass": 2, "checks": []any{
		object{"name": "build", "before": object{"state": "passed"}, "after": object{"state": "passed"}},
		object{"name": "test", "before": object{"state": "passed"}, "after": object{"state": "passed"}},
	}}
	exFacts(t, root, exA, object{"state": "no_progress", "phase": "verifying", "reason": "no_progress",
		"verification": []any{object{"n": 1, "green": false, "tree": exT1, "failing": []any{"test"}}}, "reviews": []any{}})
	exFacts(t, root, exB, object{"resumed_from": exA, "root_run": exA, "started_at": "2026-11-20T11:00:00Z",
		"state": "landed", "phase": "committing", "reason": "landed", "commit": exCmt,
		"verification": []any{object{"n": 2, "green": true, "tree": exT2, "failing": []any{}}},
		"reviews":      []any{object{"n": 1, "verdict": "approved", "findings": []any{object{"text": "one"}, object{"text": "two"}}}}})
	exPut(t, root, ".kogen/local/runs/"+exA+"/result.json", object{"slug": exSlug, "build": exA, "outcome": "no_progress",
		"start_head": exBase, "passes": 1, "repairs": 0, "model_active_ms": 1500, "unknown_requests": 0,
		"resumed_from": nil, "root_build": nil, "check_comparison": comparison})
	exPut(t, root, ".kogen/local/runs/"+exB+"/result.json", object{"slug": exSlug, "build": exB, "outcome": "landed",
		"start_head": exBase, "passes": 2, "repairs": 1, "unknown_requests": 0, "commit": exCmt,
		"resumed_from": exA, "root_build": exA, "check_comparison": green})
	exPut(t, root, ".kogen/local/runs/"+exA+"/log.jsonl", nil)
	os.WriteFile(filepath.Join(root, ".kogen/local/runs/"+exA+"/log.jsonl"), []byte(exLines([]object{
		object{"event": "phase_duration", "phase": "building", "timestamp": "2026-11-20T10:00:00Z", "wall_ms": 1200},
		object{"event": "phase_duration", "phase": "verifying", "timestamp": "2026-11-20T10:00:02Z", "wall_ms": 800},
		exRow("a1", "resp-a1", object{"input": 100, "cached": 0, "output": 20}, object{"phase": "building", "role": "build", "configured_model": "model-x", "effective_model": "model-x-2026", "configured_effort": "high"}),
	})), 0600)
	os.WriteFile(filepath.Join(root, ".kogen/local/runs/"+exB+"/log.jsonl"), []byte(exLines([]object{
		exRow("a1", "resp-a1", object{"input": 100, "cached": 0, "output": 20}, object{"phase": "building", "role": "build", "configured_model": "model-x", "effective_model": "model-x-2026", "configured_effort": "high"}),
		exRow("b1", "resp-b1", object{"input": 50, "cached": 10, "output": 5}, object{"timestamp": "2026-11-20T11:00:05Z", "phase": "reviewing", "role": "review", "configured_model": "model-y"}),
	})), 0600)
	for _, id := range []string{exA, exB} {
		exPut(t, root, ".kogen/local/runs/"+id+"/approval.json", object{"approved": exSlug, "hash": id})
		exPut(t, root, ".kogen/local/runs/"+id+"/checkpoint.json", object{"stage": "verify", "run": id})
	}
	return c, root
}

func exOutDir(t *testing.T) string {
	t.Helper()
	d := filepath.Join(t.TempDir(), "out")
	if e := os.MkdirAll(d, 0700); e != nil {
		t.Fatal(e)
	}
	return d
}

func exReadFile(t *testing.T, path string) object {
	t.Helper()
	b, e := os.ReadFile(path)
	if e != nil {
		t.Fatal(e)
	}
	var m object
	if json.Unmarshal(b, &m) != nil {
		t.Fatalf("not JSON: %s", b)
	}
	return m
}

func exPath(v any, dotted string) any {
	for _, k := range strings.Split(dotted, ".") {
		if arr, ok := v.([]any); ok {
			var i int
			fmt.Sscanf(k, "%d", &i)
			v = arr[i]
		} else {
			v = v.(map[string]any)[k]
		}
	}
	return v
}

func TestExportFirstRedSelection(t *testing.T) {
	for _, tc := range []struct {
		side string
		want object
	}{
		{"baseline", object{"state": "observed", "attempt": exA, "attribution": "baseline", "phase": "baseline", "pass": nil, "check": "test", "code": float64(1)}},
		{"candidate", object{"state": "observed", "attempt": exA, "attribution": "candidate", "phase": "verification", "pass": float64(1), "check": "test", "code": float64(2)}},
	} {
		_, root := exLineage(t, tc.side)
		out := exOutDir(t)
		code, _ := runExport(t, "intent", "export", exB, "--project", root, "--output", filepath.Join(out, "trace.json"))
		if code != 0 {
			t.Fatalf("%s: exit %d", tc.side, code)
		}
		doc := exReadFile(t, filepath.Join(out, "trace.json"))
		if !reflect.DeepEqual(doc["first_red"], tc.want) {
			t.Fatalf("%s: first_red %v, want %v", tc.side, doc["first_red"], tc.want)
		}
	}
	// No proving evidence: exactly {state:"unknown"}.
	_, root := exLineage(t, "candidate")
	exPut(t, root, ".kogen/local/runs/"+exA+"/result.json", object{"slug": exSlug, "build": exA, "outcome": "no_progress", "start_head": exBase})
	exFacts(t, root, exA, object{"state": "no_progress", "phase": "verifying", "reason": "no_progress", "verification": []any{}, "reviews": []any{}})
	out := exOutDir(t)
	if code, _ := runExport(t, "intent", "export", exA, "--project", root, "--output", filepath.Join(out, "trace.json")); code != 0 {
		t.Fatal(code)
	}
	doc := exReadFile(t, filepath.Join(out, "trace.json"))
	if !reflect.DeepEqual(doc["first_red"], object{"state": "unknown"}) {
		t.Fatalf("first_red %v", doc["first_red"])
	}
}

func TestExportSafeIdentifierFiltering(t *testing.T) {
	_, root := exLineage(t, "candidate")
	// An unsafe failing name is dropped with a limitation; an unsafe outcome/state becomes null.
	exFacts(t, root, exA, object{"state": "no progress!", "phase": "verifying", "reason": "no_progress",
		"verification": []any{object{"n": 1, "green": false, "tree": exT1, "failing": []any{"test", "bad name!"}}}, "reviews": []any{}})
	exPut(t, root, ".kogen/local/runs/"+exA+"/result.json", object{"slug": exSlug, "build": exA, "outcome": "no progress!", "start_head": exBase})
	out := exOutDir(t)
	if code, _ := runExport(t, "intent", "export", exA, "--project", root, "--output", filepath.Join(out, "trace.json")); code != 0 {
		t.Fatal(code)
	}
	doc := exReadFile(t, filepath.Join(out, "trace.json"))
	a0 := exPath(doc, "attempts.0").(map[string]any)
	if a0["outcome"] != nil || a0["state"] != nil {
		t.Fatalf("unsafe outcome/state copied: %v %v", a0["outcome"], a0["state"])
	}
	v0 := exPath(a0, "verification.0").(map[string]any)
	if !reflect.DeepEqual(v0["failing"], []any{"test"}) {
		t.Fatalf("failing %v", v0["failing"])
	}
	lims := doc["limitations"].([]any)
	found := false
	for _, l := range lims {
		if l == "unsafe_failing_name" {
			found = true
		}
	}
	if !found {
		t.Fatalf("limitations %v", lims)
	}
}

func TestExportDuplicateAttributionAndCounters(t *testing.T) {
	_, root := exLineage(t, "candidate")
	out := exOutDir(t)
	if code, _ := runExport(t, "intent", "export", exB, "--project", root, "--output", filepath.Join(out, "trace.json")); code != 0 {
		t.Fatal(code)
	}
	doc := exReadFile(t, filepath.Join(out, "trace.json"))
	// The shared response resp-a1 is counted once, in the earliest attempt.
	a0u := exPath(doc, "attempts.0.usage").(map[string]any)
	a1u := exPath(doc, "attempts.1.usage").(map[string]any)
	if a0u["requests"] != float64(1) || a1u["requests"] != float64(1) {
		t.Fatalf("per-attempt requests %v %v", a0u["requests"], a1u["requests"])
	}
	if a0u["known_input"] != float64(100) || a1u["known_input"] != float64(50) {
		t.Fatalf("per-attempt input %v %v", a0u["known_input"], a1u["known_input"])
	}
	lu := exPath(doc, "usage.lineage").(map[string]any)
	if lu["requests"] != float64(2) || lu["duplicate_responses"] != float64(1) || lu["known_input"] != float64(150) {
		t.Fatalf("lineage usage %v", lu)
	}
	// A measured zero stays 0; a missing reasoning count is unknown, never zero.
	if a0u["known_cached"] != float64(0) {
		t.Fatalf("measured zero cached %v", a0u["known_cached"])
	}
	uf := a0u["unknown_fields"].(map[string]any)
	if uf["reasoning"] != float64(1) {
		t.Fatalf("unknown_fields %v", uf)
	}
	if _, ok := lu["cost"]; ok {
		t.Fatal("cost present")
	}
	// model_active_ms recorded vs absent; unknown_requests measured zero.
	if exPath(doc, "attempts.0.model_active_ms") != float64(1500) || exPath(doc, "attempts.1.model_active_ms") != nil {
		t.Fatal("model_active_ms")
	}
	if exPath(doc, "attempts.0.unknown_requests") != float64(0) {
		t.Fatal("unknown_requests zero")
	}
	if exPath(doc, "attempts.1.phases") == nil || len(exPath(doc, "attempts.1.phases").([]any)) != 0 {
		t.Fatal("absent phases must be empty")
	}
}

func TestExportOptionValidation(t *testing.T) {
	_, root := exLineage(t, "candidate")
	out := exOutDir(t)
	dest := filepath.Join(out, "trace.json")
	base := []string{"intent", "export", exB, "--project", root, "--output", dest}
	for _, tc := range []struct {
		args []string
		code int
	}{
		{append(append([]string{}, base...), "--studio-workspace", "optimum"), 2},
		{append(append([]string{}, base...), "--request-id", strings.Repeat("x", 257)), 2},
		{append(append([]string{}, base...), "--request-id", "bad\x01char"), 2},
		{append(append([]string{}, base...), "--bogus", "1"), 2},
		{[]string{"intent", "export", exB, "--project", root}, 2},
		{[]string{"intent", "export", "--project", root, "--output", dest}, 2},
		{[]string{"intent", "export", "nothex", "--project", root, "--output", dest}, 1},
		{[]string{"intent", "export", "ffffffff", "--project", root, "--output", dest}, 1},
	} {
		code, report := runExport(t, tc.args...)
		if code != tc.code {
			t.Fatalf("%v: exit %d, want %d (%v)", tc.args, code, tc.code, report)
		}
		if tc.code != 0 && report["data"] != nil {
			t.Fatalf("%v: data on error %v", tc.args, report["data"])
		}
	}
	// All four Studio options together are accepted and copied exactly.
	code, _ := runExport(t, append(append([]string{}, base...),
		"--studio-workspace", "optimum", "--studio-project", "kogen", "--studio-repo", "KogenAI/kogen", "--studio-queue-item", "q-9001")...)
	if code != 0 {
		t.Fatal(code)
	}
	doc := exReadFile(t, dest)
	want := object{"id": nil, "revision": nil, "studio": object{"workspace": "optimum", "project": "kogen", "repo": "KogenAI/kogen", "queue_item": "q-9001"}}
	if !reflect.DeepEqual(doc["request"], want) {
		t.Fatalf("request %v", doc["request"])
	}
}

func TestExportDestinationRefusalsAndReuse(t *testing.T) {
	_, root := exLineage(t, "candidate")
	out := exOutDir(t)
	dest := filepath.Join(out, "trace.json")
	// A first successful export establishes the exact bytes.
	if code, _ := runExport(t, "intent", "export", exB, "--project", root, "--output", dest); code != 0 {
		t.Fatal(code)
	}
	good, _ := os.ReadFile(dest)
	// Identical bytes are a successful reuse.
	code, report := runExport(t, "intent", "export", exB, "--project", root, "--output", dest)
	if code != 0 || report["data"].(map[string]any)["reused"] != true {
		t.Fatalf("reuse: %d %v", code, report)
	}
	for _, tc := range []struct {
		name    string
		prepare func()
		dest    string
		reason  string
		code    int
	}{
		{"conflict", func() { os.WriteFile(dest, []byte("different\n"), 0600) }, dest, "export_conflict", 1},
		{"symlink", func() {
			os.Remove(dest)
			os.WriteFile(filepath.Join(out, "target.json"), []byte("target\n"), 0600)
			os.Symlink(filepath.Join(out, "target.json"), dest)
		}, dest, "output_unavailable", 3},
		{"missing-parent", func() {}, filepath.Join(out, "missing", "trace.json"), "output_unavailable", 3},
		{"inside-checkout", func() {}, filepath.Join(root, "trace.json"), "output_unavailable", 3},
		{"directory", func() { os.Remove(dest); os.MkdirAll(dest, 0700) }, dest, "output_unavailable", 3},
	} {
		os.Remove(dest)
		tc.prepare()
		code, report := runExport(t, "intent", "export", exB, "--project", root, "--output", tc.dest)
		if code != tc.code {
			t.Fatalf("%s: exit %d, want %d (%v)", tc.name, code, tc.code, report)
		}
		er, _ := report["error"].(map[string]any)
		if er == nil || er["reason"] != tc.reason {
			t.Fatalf("%s: error %v, want %s", tc.name, er, tc.reason)
		}
		if report["data"] != nil {
			t.Fatalf("%s: data on error", tc.name)
		}
	}
	// The source evidence is untouched and a retry to a fresh file succeeds with the same bytes.
	retry := filepath.Join(out, "retry.json")
	code, report = runExport(t, "intent", "export", exB, "--project", root, "--output", retry)
	if code != 0 {
		t.Fatal(code)
	}
	again, _ := os.ReadFile(retry)
	if string(again) != string(good) {
		t.Fatal("retry bytes differ from the first export")
	}
	if st, _ := os.Stat(retry); st.Mode().Perm() != 0600 {
		t.Fatalf("mode %v", st.Mode().Perm())
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(again))
	data := report["data"].(map[string]any)
	if data["sha256"] != digest || data["receipt_id"] != "trace-"+digest[:16] || data["bytes"] != float64(len(again)) {
		t.Fatalf("receipt %v over %d bytes", data, len(again))
	}
}

func TestExportRetainedRoutesAndUnprovenCode(t *testing.T) {
	_, root := exLineage(t, "candidate")
	exFacts(t, root, exA, object{"verification": []any{object{"n": 0, "green": false, "failing": []any{"test"}}}})
	exPut(t, root, ".kogen/local/runs/"+exA+"/result.json", object{"slug": exSlug, "build": exA, "check_comparison": object{"checks": []any{object{"name": "test", "after": object{"state": "failed", "status": 2}}}}})
	dest := filepath.Join(exOutDir(t), "trace.json")
	if code, report := runExport(t, "intent", "export", exB, "--project", root, "--output", dest); code != 0 {
		t.Fatal(code, report)
	}
	doc := exReadFile(t, dest)
	if exPath(doc, "first_red.code") != nil {
		t.Fatalf("unproven status: %v", doc["first_red"])
	}
	routes := exPath(doc, "attempts.1.routes").([]any)
	if len(routes) != 2 {
		t.Fatalf("retained duplicate route missing: %v", routes)
	}
	if err := os.Chmod(dest, 0644); err != nil {
		t.Fatal(err)
	}
	if code, report := runExport(t, "intent", "export", exB, "--project", root, "--output", dest); code != 3 || report["error"].(map[string]any)["reason"] != "output_unavailable" {
		t.Fatalf("nonprivate reuse: %d %v", code, report)
	}
}

func TestExportTextBoundary(t *testing.T) {
	_, root := exLineage(t, "candidate")
	dest := filepath.Join(exOutDir(t), "trace.json")
	value := strings.Repeat("x", 256)
	if code, report := runExport(t, "intent", "export", exA, "--project", root, "--output", dest, "--request-id", value, "--request-revision", ""); code != 0 {
		t.Fatal(code, report)
	}
	doc := exReadFile(t, dest)
	if exPath(doc, "request.id") != value || exPath(doc, "request.revision") != "" {
		t.Fatal(doc["request"])
	}
}

func TestExportTerminalStopProjection(t *testing.T) {
	tree := strings.Repeat("a", 40)
	digest := strings.Repeat("b", 64)
	cases := []struct{ name, input, want string }{
		{"missing", `null`, `null`},
		{"unknown", `{"phase":"secret","other":"private"}`, `null`},
		{"huge malformed number preserves phase", `{"phase":"review","evidence":{"pass":1e400},"other":1e400}`, `{"phase":"review","reason":null,"repair":null,"resume_checkpoint":null,"next_owner":null,"evidence":null}`},
		{"partial", `{"phase":"review","reason":{"category":"candidate","kind":"bad value"},"repair":{"reason":"no_valid_verdict"},"next_owner":"build"}`, `{"phase":"review","reason":{"category":"candidate","kind":null},"repair":{"disposition":null,"reason":"no_valid_verdict"},"resume_checkpoint":null,"next_owner":"build","evidence":null}`},
		{"receipt", fmt.Sprintf(`{"evidence":{"kind":"review_receipt","run_id":"%s","review":9223372036854775807,"sha256":"%s"}}`, exA, digest), fmt.Sprintf(`{"phase":null,"reason":null,"repair":null,"resume_checkpoint":null,"next_owner":null,"evidence":{"kind":"review_receipt","run_id":"%s","review":9223372036854775807,"sha256":"%s"}}`, exA, digest)},
		{"failure optional", fmt.Sprintf(`{"evidence":{"kind":"verification_failure","run_id":"%s","pass":1,"tree":"%s","check":"bad:name"}}`, exA, tree), fmt.Sprintf(`{"phase":null,"reason":null,"repair":null,"resume_checkpoint":null,"next_owner":null,"evidence":{"kind":"verification_failure","run_id":"%s","pass":1,"tree":"%s","check":null,"status":null}}`, exA, tree)},
		{"overflow", fmt.Sprintf(`{"evidence":{"kind":"verification_failure","run_id":"%s","pass":9223372036854775808,"tree":"%s"}}`, exA, tree), `null`},
		{"fraction", fmt.Sprintf(`{"evidence":{"kind":"review_receipt","run_id":"%s","review":1.0,"sha256":"%s"}}`, exA, digest), `null`},
		{"zero", fmt.Sprintf(`{"evidence":{"kind":"review_receipt","run_id":"%s","review":0,"sha256":"%s"}}`, exA, digest), `null`},
		{"bad digest", fmt.Sprintf(`{"evidence":{"kind":"review_receipt","run_id":"%s","review":1,"sha256":"%s"}}`, exA, tree), `null`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := json.Marshal(exportTerminalStop(json.RawMessage(tc.input)))
			if err != nil {
				t.Fatal(err)
			}
			var a, b any
			dec := json.NewDecoder(strings.NewReader(string(got)))
			dec.UseNumber()
			if err := dec.Decode(&a); err != nil {
				t.Fatal(err)
			}
			dec = json.NewDecoder(strings.NewReader(tc.want))
			dec.UseNumber()
			if err := dec.Decode(&b); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(a, b) {
				t.Fatalf("got %s; want %s", got, tc.want)
			}
		})
	}
	for _, tc := range []struct{ field, value, want string }{
		{"check", `"a._-Z9"`, `"a._-Z9"`}, {"check", `"-bad"`, `null`},
		{"check", fmt.Sprintf("%q", strings.Repeat("a", 64)), fmt.Sprintf("%q", strings.Repeat("a", 64))},
		{"check", fmt.Sprintf("%q", strings.Repeat("a", 65)), `null`},
		{"status", `0`, `0`}, {"status", `9223372036854775807`, `9223372036854775807`},
		{"status", `9223372036854775808`, `null`}, {"status", `-1`, `null`}, {"status", `1.5`, `null`},
	} {
		input := fmt.Sprintf(`{"evidence":{"kind":"verification_failure","run_id":%q,"pass":1,"tree":%q,%q:%s}}`, exA, tree, tc.field, tc.value)
		got := exportTerminalStop(json.RawMessage(input)).(object)["evidence"].(object)[tc.field]
		b, err := json.Marshal(got)
		if err != nil || string(b) != tc.want {
			t.Errorf("%s %s: got %s, error %v", tc.field, tc.value, b, err)
		}
	}
	for _, why := range []string{"valid_blocking_verdict", "repair_limit_reached", "no_valid_verdict"} {
		if exportTerminalStop(json.RawMessage(fmt.Sprintf(`{"repair":{"reason":%q}}`, why))) == nil {
			t.Errorf("repair reason %s", why)
		}
	}

	for _, phase := range []string{"startup", "build", "verification", "review", "commit"} {
		if exportTerminalStop(json.RawMessage(fmt.Sprintf(`{"phase":%q}`, phase))) == nil {
			t.Errorf("phase %s", phase)
		}
	}
	for _, stage := range []string{"startup", "builder", "builder_usage_limit", "builder_verify", "tool", "review", "review_verify", "review_retry_verify", "review_only", "commit", "commit_failed"} {
		if exportTerminalStop(json.RawMessage(fmt.Sprintf(`{"resume_checkpoint":{"run_id":%q,"stage":%q}}`, exA, stage))) == nil {
			t.Errorf("stage %s", stage)
		}
	}
}

func TestExportResultStopNumberOverflow(t *testing.T) {
	path := filepath.Join(t.TempDir(), "result.json")
	if err := os.WriteFile(path, []byte(`{"outcome":"review_blocked","terminal_stop":{"phase":"review","evidence":{"pass":1e400}}}`), 0600); err != nil {
		t.Fatal(err)
	}
	result, raw, state := readExportResult(path)
	if state != "ok" || result["outcome"] != "review_blocked" {
		t.Fatalf("result %v state %s", result, state)
	}
	stop := exportTerminalStop(raw["terminal_stop"]).(object)
	if stop["phase"] != "review" || stop["evidence"] != nil {
		t.Fatalf("stop %v", stop)
	}
}
