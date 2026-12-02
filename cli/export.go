package main

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// The export reads only retained local evidence and writes one closed, versioned JSON receipt
// outside the checkout. It never calls a provider, needs no credentials or installed runtime,
// creates no usage store and changes no native evidence. Lineage selection, request-row
// normalization, deduplication, aggregation and coverage reuse the usage scan behind
// `kogen intent usage --lineage`.

var exportID = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,64}$`)
var exportDigest = regexp.MustCompile(`^[0-9a-f]{40}([0-9a-f]{24})?$`)

func exportSafeID(v any) any {
	if s, ok := v.(string); ok && exportID.MatchString(s) {
		return s
	}
	return nil
}
func exportSafeDigest(v any) any {
	if s, ok := v.(string); ok && exportDigest.MatchString(s) {
		return s
	}
	return nil
}
func exportSafeRun(v any) any {
	if s, ok := v.(string); ok && runID.MatchString(s) {
		return s
	}
	return nil
}
func exportSafeTime(v any) any {
	if s, ok := v.(string); ok {
		if _, e := time.Parse(time.RFC3339, s); e == nil {
			return s
		}
	}
	return nil
}
func exportInt(v any) any {
	if n, ok := tokenNumber(v); ok {
		return n
	}
	return nil
}
func exportBool(v any) any {
	if b, ok := v.(bool); ok {
		return b
	}
	return nil
}

// exportCount decodes a native non-negative integer exactly: float64 rounding could otherwise
// turn a fractional or overflowing counter into an apparently exact count.
func exportCount(raw map[string]json.RawMessage, key string) any {
	if raw == nil {
		return nil
	}
	var n *int64
	if json.Unmarshal(raw[key], &n) == nil && n != nil && *n >= 0 {
		return *n
	}
	return nil
}

var exportCheckID = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.-]*$`)

func exportEnum(v any, allowed ...string) any {
	s, ok := v.(string)
	if ok {
		for _, a := range allowed {
			if s == a {
				return s
			}
		}
	}
	return nil
}

// exportTerminalStop projects only the recorded stop, decoding pointer numbers exactly.
func exportTerminalStop(raw json.RawMessage) any {
	var m map[string]json.RawMessage
	if json.Unmarshal(raw, &m) != nil || m == nil {
		return nil
	}
	var values map[string]any
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if decoder.Decode(&values) != nil {
		return nil
	}
	phase := exportEnum(values["phase"], "startup", "build", "verification", "review", "commit")
	owner := exportEnum(values["next_owner"], "build", "review")
	var reason, repair, checkpoint, evidence any
	if r, ok := values["reason"].(map[string]any); ok {
		category, kind := exportSafeID(r["category"]), exportSafeID(r["kind"])
		if category != nil || kind != nil {
			reason = object{"category": category, "kind": kind}
		}
	}
	if r, ok := values["repair"].(map[string]any); ok {
		disposition := exportEnum(r["disposition"], "handed_off")
		why := exportEnum(r["reason"], "valid_blocking_verdict", "repair_limit_reached", "no_valid_verdict")
		if disposition != nil || why != nil {
			repair = object{"disposition": disposition, "reason": why}
		}
	}
	if c, ok := values["resume_checkpoint"].(map[string]any); ok {
		run := exportSafeRun(c["run_id"])
		stage := exportEnum(c["stage"], "startup", "builder", "builder_usage_limit", "builder_verify", "tool", "review", "review_verify", "review_retry_verify", "review_only", "commit", "commit_failed")
		if run != nil && stage != nil {
			checkpoint = object{"run_id": run, "stage": stage}
		}
	}
	if e, ok := values["evidence"].(map[string]any); ok {
		var eraw map[string]json.RawMessage
		json.Unmarshal(m["evidence"], &eraw)
		run := exportSafeRun(e["run_id"])
		switch e["kind"] {
		case "review_receipt":
			n := exportCount(eraw, "review")
			digest, _ := e["sha256"].(string)
			if run != nil && n != nil && n.(int64) > 0 && len(digest) == 64 && exportSafeDigest(digest) != nil {
				evidence = object{"kind": "review_receipt", "run_id": run, "review": n, "sha256": digest}
			}
		case "verification_failure":
			n := exportCount(eraw, "pass")
			tree := exportSafeDigest(e["tree"])
			var check any
			if s, ok := e["check"].(string); ok && len(s) <= 64 && exportCheckID.MatchString(s) {
				check = s
			}
			if run != nil && n != nil && n.(int64) > 0 && tree != nil {
				evidence = object{"kind": "verification_failure", "run_id": run, "pass": n, "tree": tree, "check": check, "status": exportCount(eraw, "status")}
			}
		}
	}
	if phase == nil && reason == nil && repair == nil && checkpoint == nil && owner == nil && evidence == nil {
		return nil
	}
	return object{"phase": phase, "reason": reason, "repair": repair, "resume_checkpoint": checkpoint, "next_owner": owner, "evidence": evidence}
}

func exportUsageFields(t object) object {
	return object{
		"requests": t["requests"], "completed": t["completed"], "failed": t["failed"], "cancelled": t["cancelled"],
		"unknown_usage": t["unknown_usage"], "inconsistent": t["inconsistent"],
		"known_input": t["known_input"], "known_cached": t["known_cached"], "known_write": t["known_write"],
		"known_output": t["known_output"], "known_reasoning": t["known_reasoning"], "unknown_fields": t["unknown_fields"],
	}
}

// readExportResult reads one attempt's result.json. state is "ok", "missing" or "invalid".
func readExportResult(path string) (object, map[string]json.RawMessage, string) {
	st, e := os.Lstat(path)
	if e != nil {
		if os.IsNotExist(e) {
			return nil, nil, "missing"
		}
		return nil, nil, "invalid"
	}
	if !st.Mode().IsRegular() {
		return nil, nil, "invalid"
	}
	f, e := os.Open(path)
	if e != nil {
		return nil, nil, "invalid"
	}
	defer f.Close()
	b, e := io.ReadAll(io.LimitReader(f, (4<<20)+1))
	if e != nil || len(b) > 4<<20 {
		return nil, nil, "invalid"
	}
	var raw map[string]json.RawMessage
	if json.Unmarshal(b, &raw) != nil || raw == nil {
		return nil, nil, "invalid"
	}
	// Decode the stop separately so malformed numeric components cannot make
	// otherwise readable result facts disappear through float64 overflow.
	stop := raw["terminal_stop"]
	delete(raw, "terminal_stop")
	filtered, _ := json.Marshal(raw)
	var m object
	if json.Unmarshal(filtered, &m) != nil {
		return nil, nil, "invalid"
	}
	if stop != nil {
		raw["terminal_stop"] = stop
	}
	return m, raw, "ok"
}

// exportFileDigest hashes the exact retained bytes of an identity file; the bytes are never copied.
func exportFileDigest(path string) any {
	st, e := os.Lstat(path)
	if e != nil || !st.Mode().IsRegular() {
		return nil
	}
	f, e := os.Open(path)
	if e != nil {
		return nil
	}
	defer f.Close()
	b, e := io.ReadAll(io.LimitReader(f, (4<<20)+1))
	if e != nil || len(b) > 4<<20 {
		return nil
	}
	return fmt.Sprintf("%x", sha256.Sum256(b))
}

// readExecutorStarted returns the safe role/executor/model/effort of the first executor_started
// event and whether the events file is a readable regular file. No other event content is copied.
func readExecutorStarted(path string) (object, bool) {
	fields := object{"role": nil, "executor": nil, "model": nil, "effort": nil}
	st, e := os.Lstat(path)
	if e != nil || !st.Mode().IsRegular() {
		return fields, false
	}
	f, e := os.Open(path)
	if e != nil {
		return fields, false
	}
	defer f.Close()
	reader := bufio.NewReaderSize(io.LimitReader(f, 256<<20), 64<<10)
	for {
		b, e := reader.ReadSlice('\n')
		if len(b) > 0 {
			var ev object
			if json.Unmarshal(b, &ev) == nil && stringValue(ev["event"]) == "executor_started" {
				fields["role"] = exportSafeID(ev["role"])
				fields["executor"] = exportSafeID(ev["executor"])
				fields["model"] = exportSafeID(ev["model"])
				fields["effort"] = exportSafeID(ev["effort"])
				return fields, true
			}
		}
		if e != nil {
			break
		}
	}
	return fields, true
}

func exportRoutes(rows []object) []object {
	counts := map[string]int{}
	keys := map[string]object{}
	for _, r := range rows {
		key := object{
			"role": exportSafeID(r["role"]), "phase": exportSafeID(r["phase"]),
			"configured_model": exportSafeID(r["configured_model"]), "effective_model": exportSafeID(r["effective_model"]),
			"configured_effort": exportSafeID(r["configured_effort"]), "effective_effort": exportSafeID(r["effective_effort"]),
		}
		b, _ := json.Marshal(key)
		k := string(b)
		keys[k] = key
		counts[k]++
	}
	names := []string{}
	for k := range counts {
		names = append(names, k)
	}
	sort.Strings(names)
	routes := []object{}
	for _, k := range names {
		entry := object{"requests": counts[k]}
		for fk, fv := range keys[k] {
			entry[fk] = fv
		}
		routes = append(routes, entry)
	}
	return routes
}

// Keep attributed routes first, while also reporting routes retained only in copied rows.
func exportRetainedRoutes(attributed, retained []object) []object {
	all := exportRoutes(retained)
	first := exportRoutes(attributed)
	result := []object{}
	used := map[string]bool{}
	routeKey := func(r object) string {
		k := object{}
		for key, value := range r {
			if key != "requests" {
				k[key] = value
			}
		}
		b, _ := json.Marshal(k)
		return string(b)
	}
	for _, r := range first {
		k := routeKey(r)
		for _, full := range all {
			if routeKey(full) == k {
				result = append(result, full)
				used[k] = true
				break
			}
		}
	}
	for _, r := range all {
		if !used[routeKey(r)] {
			result = append(result, r)
		}
	}
	return result
}

// publishExport writes payload atomically, never replacing an existing file nor following a
// symbolic link at the destination. Identical existing bytes are a successful reuse; different
// bytes are export_conflict; an unavailable destination is output_unavailable. A failed export
// leaves no partial or stray output at the destination.
func publishExport(dest, root string, payload []byte) (bool, string, int) {
	parent := filepath.Dir(dest)
	realParent, e := filepath.EvalSymlinks(parent)
	if e != nil {
		return false, "output_unavailable", 3
	}
	if st, e := os.Lstat(realParent); e != nil || !st.IsDir() {
		return false, "output_unavailable", 3
	}
	resolved := filepath.Join(realParent, filepath.Base(dest))
	if resolved == root || strings.HasPrefix(resolved, root+string(filepath.Separator)) {
		return false, "output_unavailable", 3
	}
	if st, e := os.Lstat(resolved); e == nil {
		if st.Mode()&os.ModeSymlink != 0 || st.IsDir() || !st.Mode().IsRegular() {
			return false, "output_unavailable", 3
		}
		existing, e := os.ReadFile(resolved)
		if e != nil {
			return false, "output_unavailable", 3
		}
		if bytes.Equal(existing, payload) {
			if st.Mode().Perm() != 0600 {
				return false, "output_unavailable", 3
			}
			return true, "", 0
		}
		return false, "export_conflict", 1
	} else if !os.IsNotExist(e) {
		return false, "output_unavailable", 3
	}
	tmp, e := os.CreateTemp(realParent, ".kogen-export-*")
	if e != nil {
		return false, "output_unavailable", 3
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, e := tmp.Write(payload); e != nil {
		tmp.Close()
		return false, "output_unavailable", 3
	}
	if e := tmp.Chmod(0600); e != nil {
		tmp.Close()
		return false, "output_unavailable", 3
	}
	if e := tmp.Sync(); e != nil {
		tmp.Close()
		return false, "output_unavailable", 3
	}
	if e := tmp.Close(); e != nil {
		return false, "output_unavailable", 3
	}
	if e := os.Link(tmpName, resolved); e != nil {
		if os.IsExist(e) {
			if st, e2 := os.Lstat(resolved); e2 == nil && st.Mode().IsRegular() && st.Mode().Perm() == 0600 {
				if existing, e3 := os.ReadFile(resolved); e3 == nil && bytes.Equal(existing, payload) {
					return true, "", 0
				}
			}
			return false, "export_conflict", 1
		}
		return false, "output_unavailable", 3
	}
	return false, "", 0
}

func exportCommand(args []string) int {
	project, output := "", ""
	textOpts := map[string]string{}
	textKeys := []string{"request-id", "request-revision", "studio-workspace", "studio-project", "studio-repo", "studio-queue-item"}
	studioKeys := []string{"studio-workspace", "studio-project", "studio-repo", "studio-queue-item"}
	pos := []string{}
	endOpts := false
	refuse := func(text string) int { return invalidArgument("export", nil, text) }
	for i := 0; i < len(args); i++ {
		a := args[i]
		if endOpts {
			pos = append(pos, a)
			continue
		}
		if a == "--" {
			endOpts = true
			continue
		}
		if strings.HasPrefix(a, "--") {
			key, val, has := strings.Cut(a, "=")
			name := strings.TrimPrefix(key, "--")
			if name != "project" && name != "output" && !contains(textKeys, name) {
				return refuse(unknownOptionText(key))
			}
			if !has {
				if i+1 == len(args) {
					return refuse(key + " needs a value")
				}
				i++
				val = args[i]
			}
			switch name {
			case "project":
				if val == "" {
					return refuse("--project must not be empty")
				}
				project = val
			case "output":
				if val == "" {
					return refuse("--output must not be empty")
				}
				output = val
			default:
				textOpts[name] = val
			}
		} else {
			pos = append(pos, a)
		}
	}
	if len(pos) > 1 {
		return refuse("unexpected argument '" + pos[1] + "'")
	}
	if len(pos) < 1 {
		return refuse("missing the run id")
	}
	if output == "" {
		return refuse("missing --output <file>")
	}
	for _, k := range textKeys {
		if v, ok := textOpts[k]; ok {
			if len(v) > 256 || !utf8.ValidString(v) || strings.ContainsFunc(v, unicode.IsControl) {
				return refuse("--" + k + " must be at most 256 bytes of UTF-8 without control characters")
			}
		}
	}
	present := 0
	for _, k := range studioKeys {
		if _, ok := textOpts[k]; ok {
			present++
		}
	}
	if present != 0 && present != 4 {
		return refuse("the four --studio-* options are given all together or not at all")
	}
	c, reason := discover(project)
	if reason != "" {
		return responseDetail("export", nil, nil, reason, projectDetail(reason, project), 3)
	}
	root := c["root"].(string)
	id := pos[0]
	if !runID.MatchString(id) {
		return runNotFound("export", c, notRunIDDetail)
	}
	var facts object
	e := localJSON(filepath.Join(root, ".kogen/local/facts", id+".json"), &facts)
	if os.IsNotExist(e) {
		return runNotFound("export", c, runAbsentDetail)
	}
	if e != nil || !validRun(facts) || facts["checkout_id"] != c["id"] || facts["run_id"] != id {
		return response("export", c, nil, "local_data_invalid", 3)
	}
	for _, key := range []string{"verification", "reviews", "blockers"} {
		if _, ok := facts[key].([]any); !ok {
			return response("export", c, nil, "local_data_invalid", 3)
		}
	}
	if _, ok := facts["locations"].(map[string]any); !ok {
		return response("export", c, nil, "local_data_invalid", 3)
	}
	for _, key := range []string{"resumed_from", "root_run", "verification_pass", "reason", "commit", "evidence_truncated"} {
		if _, ok := facts[key]; !ok {
			return response("export", c, nil, "local_data_invalid", 3)
		}
	}

	s := usageScan{root: root, limitations: map[string]bool{}, metadata: map[string]object{}, selected: map[string]bool{}}
	rows := s.scan(id, true)
	if !s.selected[id] {
		// An unfinalized attempt may have only a facts record and no run directory; it is still
		// the selected attempt, and any retained attempt resumed from it shares its lineage.
		s.selected[id] = true
		changed := true
		for changed {
			changed = false
			for run, m := range s.metadata {
				if !s.selected[run] && (s.selected[stringValue(m["resumed_from"])] || stringValue(m["root_build"]) == id) {
					s.selected[run] = true
					changed = true
				}
			}
		}
	}
	ids := []string{}
	for run := range s.selected {
		ids = append(ids, run)
	}
	sort.Strings(ids)

	limitations := map[string]bool{}
	for k := range s.limitations {
		limitations[k] = true
	}
	factsByRun := map[string]object{id: facts}
	resultByRun := map[string]object{}
	rawByRun := map[string]map[string]json.RawMessage{}
	finalized := map[string]bool{}
	for _, run := range ids {
		if run != id {
			var f object
			e := localJSON(filepath.Join(root, ".kogen/local/facts", run+".json"), &f)
			if e == nil && validFact(f) && f["checkout_id"] == c["id"] && f["run_id"] == run {
				factsByRun[run] = f
			} else {
				limitations["facts_unreadable"] = true
			}
		}
		res, raw, state := readExportResult(filepath.Join(root, ".kogen/local/runs", run, "result.json"))
		switch state {
		case "ok":
			resultByRun[run] = res
			rawByRun[run] = raw
			finalized[run] = true
		case "missing":
			limitations["unfinalized_attempt"] = true
		default:
			limitations["result_unreadable"] = true
		}
	}

	pred := map[string]string{}
	for _, run := range ids {
		p := ""
		if v, ok := exportSafeRun(factsByRun[run]["resumed_from"]).(string); ok {
			p = v
		}
		if p == "" {
			if v, ok := exportSafeRun(s.metadata[run]["resumed_from"]).(string); ok {
				p = v
			}
		}
		pred[run] = p
	}
	rootRun := id
	seen := map[string]bool{}
	for !seen[rootRun] {
		seen[rootRun] = true
		p := pred[rootRun]
		if p == "" || !s.selected[p] {
			break
		}
		rootRun = p
	}
	inOrder := map[string]bool{rootRun: true}
	ordered := []string{rootRun}
	remaining := []string{}
	for _, run := range ids {
		if run != rootRun {
			remaining = append(remaining, run)
		}
	}
	sort.Slice(remaining, func(i, j int) bool {
		a, b := stringValue(factsByRun[remaining[i]]["started_at"]), stringValue(factsByRun[remaining[j]]["started_at"])
		if a != b {
			return a < b
		}
		return remaining[i] < remaining[j]
	})
	for len(remaining) > 0 {
		progress := false
		next := []string{}
		for _, run := range remaining {
			p := pred[run]
			if p == "" || inOrder[p] || !s.selected[p] {
				ordered = append(ordered, run)
				inOrder[run] = true
				progress = true
			} else {
				next = append(next, run)
			}
		}
		remaining = next
		if !progress {
			break
		}
	}
	ordered = append(ordered, remaining...)
	continuation := []string{}
	for _, run := range ordered {
		if pred[run] != "" {
			continuation = append(continuation, run)
		}
	}

	rowsByRun := map[string][]object{}
	for _, r := range rows {
		run := stringValue(r["run_id"])
		rowsByRun[run] = append(rowsByRun[run], r)
	}
	lineageRows := []object{}
	for _, run := range ordered {
		lineageRows = append(lineageRows, rowsByRun[run]...)
	}
	dedup, dups := deduplicateUsage(lineageRows)
	attributed := map[string][]object{}
	for _, r := range dedup {
		run := stringValue(r["run_id"])
		attributed[run] = append(attributed[run], r)
	}
	lineageTotals := aggregateUsage(dedup)
	lineageTotals["duplicate_responses"] = dups
	coverage := s.coverage(dedup, lineageTotals, object{}, 20)
	lineageUsage := exportUsageFields(lineageTotals)
	lineageUsage["duplicate_responses"] = dups
	lineageUsage["coverage"] = object{
		"status":                         coverage["status"],
		"summary_unknown_requests":       coverage["summary_unknown_requests"],
		"unrepresented_unknown_requests": coverage["unrepresented_unknown_requests"],
		"retained_attempts":              coverage["retained_attempts"],
		"completed_operations":           coverage["completed_operations"],
	}
	usageTop := object{"lineage": lineageUsage, "provenance": "retained_request_log"}

	attempts := []object{}
	for _, run := range ordered {
		f := factsByRun[run]
		res := resultByRun[run]
		raw := rawByRun[run]
		verification := []object{}
		var candidateTree any
		bestTree := int64(-1)
		if vs, ok := f["verification"].([]any); ok {
			for _, v := range vs {
				vm, ok := v.(map[string]any)
				if !ok {
					continue
				}
				failing := []any{}
				if fs, ok := vm["failing"].([]any); ok {
					for _, name := range fs {
						if exportSafeID(name) != nil {
							failing = append(failing, name)
						} else {
							limitations["unsafe_failing_name"] = true
						}
					}
				}
				verification = append(verification, object{"n": exportInt(vm["n"]), "green": exportBool(vm["green"]), "tree": exportSafeDigest(vm["tree"]), "failing": failing})
				if n, ok := tokenNumber(vm["n"]); ok && n >= bestTree {
					bestTree = n
					candidateTree = exportSafeDigest(vm["tree"])
				}
			}
		}
		reviews := []object{}
		if vs, ok := f["reviews"].([]any); ok {
			for _, v := range vs {
				if vm, ok := v.(map[string]any); ok {
					var findings any
					if fa, ok := vm["findings"].([]any); ok {
						findings = len(fa)
					}
					reviews = append(reviews, object{"n": exportInt(vm["n"]), "verdict": exportSafeID(vm["verdict"]), "findings": findings})
				}
			}
		}
		phases := []object{}
		for _, d := range s.durations {
			if stringValue(d["run_id"]) == run {
				phases = append(phases, object{"phase": exportSafeID(d["phase"]), "started_at": exportSafeTime(d["timestamp"]), "elapsed_ms": d["wall_ms"]})
			}
		}
		var usage any
		if rs := attributed[run]; len(rs) > 0 {
			usage = exportUsageFields(aggregateUsage(rs))
		}
		var predecessor any
		if pred[run] != "" {
			predecessor = pred[run]
		}
		attempts = append(attempts, object{
			"run_id": run, "predecessor": predecessor, "root_run": rootRun,
			"state": exportSafeID(f["state"]), "phase": exportSafeID(f["phase"]),
			"outcome": exportSafeID(res["outcome"]), "finalized": finalized[run], "terminal_stop": exportTerminalStop(raw["terminal_stop"]),
			"reason": exportSafeID(f["reason"]), "started_at": exportSafeTime(f["started_at"]),
			"base_head": exportSafeDigest(res["start_head"]), "candidate_tree": candidateTree,
			"commit":            exportSafeDigest(f["commit"]),
			"approval_sha256":   exportFileDigest(filepath.Join(root, ".kogen/local/runs", run, "approval.json")),
			"checkpoint_sha256": exportFileDigest(filepath.Join(root, ".kogen/local/runs", run, "checkpoint.json")),
			"verification":      verification, "reviews": reviews, "phases": phases,
			"model_active_ms": exportCount(raw, "model_active_ms"), "unknown_requests": exportCount(raw, "unknown_requests"),
			"passes": exportCount(raw, "passes"), "repairs": exportCount(raw, "repairs"),
			"routes": exportRetainedRoutes(attributed[run], rowsByRun[run]), "usage": usage,
		})
	}

	firstRed := object{"state": "unknown"}
	for _, run := range ordered {
		comp, _ := resultByRun[run]["check_comparison"].(map[string]any)
		checks, _ := comp["checks"].([]any)
		found := false
		for _, ck := range checks {
			cm, ok := ck.(map[string]any)
			if !ok {
				continue
			}
			before, _ := cm["before"].(map[string]any)
			if stringValue(before["state"]) == "failed" {
				firstRed = object{"state": "observed", "attempt": run, "attribution": "baseline", "phase": "baseline", "pass": nil, "check": exportSafeID(cm["name"]), "code": exportInt(before["status"])}
				found = true
				break
			}
		}
		if found {
			break
		}
		var bestVM map[string]any
		bestN := int64(-1)
		if vs, ok := factsByRun[run]["verification"].([]any); ok {
			for _, v := range vs {
				vm, ok := v.(map[string]any)
				if !ok {
					continue
				}
				failing, _ := vm["failing"].([]any)
				if len(failing) > 0 {
					if n, ok := tokenNumber(vm["n"]); ok && (bestN < 0 || n < bestN) {
						bestN = n
						bestVM = vm
					}
				}
			}
		}
		if bestVM != nil {
			failing, _ := bestVM["failing"].([]any)
			name := exportSafeID(failing[0])
			n, _ := tokenNumber(bestVM["n"])
			afterPass, hasAfterPass := tokenNumber(comp["after_pass"])
			var code any
			for _, ck := range checks {
				cm, ok := ck.(map[string]any)
				if !ok || name == nil || exportSafeID(cm["name"]) != name {
					continue
				}
				after, _ := cm["after"].(map[string]any)
				if stringValue(after["state"]) == "failed" && hasAfterPass && afterPass == n {
					code = exportInt(after["status"])
				}
			}
			firstRed = object{"state": "observed", "attempt": run, "attribution": "candidate", "phase": "verification", "pass": n, "check": name, "code": code}
			break
		}
	}

	slug := stringValue(factsByRun[rootRun]["slug"])
	if slug == "" {
		slug = stringValue(facts["slug"])
	}
	shapeRefine := []object{}
	if slugRe.MatchString(slug) {
		if ex, exists := readExecutorStarted(filepath.Join(root, ".kogen/local/shaping", slug, "events.ndjson")); exists {
			shapeRefine = append(shapeRefine, object{"kind": "shape", "id": slug, "role": ex["role"], "executor": ex["executor"], "model": ex["model"], "effort": ex["effort"]})
		}
		refDir := filepath.Join(root, ".kogen/local/refinements")
		entries, _ := os.ReadDir(refDir)
		names := []string{}
		for _, en := range entries {
			if en.IsDir() && len(en.Name()) == 16 && hashRe.MatchString(en.Name()) {
				names = append(names, en.Name())
			}
		}
		sort.Strings(names)
		for _, name := range names {
			var rm object
			if localJSON(filepath.Join(refDir, name, "result.json"), &rm) == nil && stringValue(rm["slug"]) == slug {
				ex, _ := readExecutorStarted(filepath.Join(refDir, name, "events.ndjson"))
				shapeRefine = append(shapeRefine, object{"kind": "refine", "id": name, "role": ex["role"], "executor": ex["executor"], "model": ex["model"], "effort": ex["effort"]})
			}
		}
	}

	lastRun := ordered[len(ordered)-1]
	lf := factsByRun[lastRun]
	terminal := object{"run_id": lastRun, "state": exportSafeID(lf["state"]), "commit": exportSafeDigest(lf["commit"])}
	var studio any
	if present == 4 {
		studio = object{"workspace": textOpts["studio-workspace"], "project": textOpts["studio-project"], "repo": textOpts["studio-repo"], "queue_item": textOpts["studio-queue-item"]}
	}
	textOrNil := func(k string) any {
		if v, ok := textOpts[k]; ok {
			return v
		}
		return nil
	}
	lims := []string{}
	for k := range limitations {
		lims = append(lims, k)
	}
	sort.Strings(lims)
	payload := object{
		"schema": "kogen.run-trace", "schema_version": 1,
		"request":      object{"id": textOrNil("request-id"), "revision": textOrNil("request-revision"), "studio": studio},
		"selected_run": id,
		"intent":       object{"slug": slug, "base_head": exportSafeDigest(resultByRun[rootRun]["start_head"])},
		"lineage":      object{"root_run": rootRun, "attempts": ordered, "continuation_ids": continuation, "retry_count": len(continuation)},
		"terminal":     terminal, "attempts": attempts, "first_red": firstRed, "shape_refine": shapeRefine,
		"usage": usageTop, "limitations": lims,
	}
	b, e := json.Marshal(payload)
	if e != nil {
		return response("export", c, nil, "local_data_invalid", 3)
	}
	b = append(b, '\n')
	if len(b) > 262144 {
		return response("export", c, nil, "local_data_invalid", 3)
	}
	cwd, e := os.Getwd()
	if e != nil {
		return response("export", c, nil, "output_unavailable", 3)
	}
	reused, reason, code := publishExport(absFrom(cwd, output), root, b)
	if reason != "" {
		return response("export", c, nil, reason, code)
	}
	digest := fmt.Sprintf("%x", sha256.Sum256(b))
	data := object{"schema": "kogen.run-trace", "schema_version": 1, "receipt_id": "trace-" + digest[:16], "sha256": digest, "bytes": len(b), "reused": reused}
	return response("export", c, data, "", 0)
}
