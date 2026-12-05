package buildprogram

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// forcedRead is the tool choice of a reminder that sends the reviewer back to its unread pinned parts.
var forcedRead = map[string]any{"type": "function", "name": "read_file"}

// strandEdits is a reviewer turn that edits the checkout in every way (modification, deletion,
// addition, mode) before the reviewer goes verdictless. The modification keeps the builder's
// large app.txt and appends to it (strandRepaired), so that the retained repair, which later
// reviews judge, still has a source pinned in many parts.
func strandEdits(f *fakeProvider) handler {
	return f.calls("write_file", map[string]any{"path": "app.txt", "content": strandRepaired()},
		"shell", map[string]any{"command": "rm README.md && printf 'scratch\\n' > notes.txt && chmod +x features/steps/integration_steps.js"})
}

// strandFile is the strand candidate: twice bigFile(), so that its source, delivered once, still
// exceeds the reviewer's input window and is pinned in parts.
func strandFile() string { return strings.Repeat(bigFile(), 2) }

// strandRepaired is app.txt after review 1's retained repair.
func strandRepaired() string { return strandFile() + "reviewer edit\n" }

// strandBuilder is the builder's one response: a candidate whose pinned source needs many parts.
func strandBuilder(f *fakeProvider) handler {
	return f.calls("write_file", map[string]any{"path": "app.txt", "content": strandFile()}, "finish", map[string]any{"summary": "done"})
}

// strandParts reads the pinned part files <runs dir>/review-source/<review>-<tree>/<n>.json that
// kogen-build wrote for one review: n = 1..N without gaps, each with an empty input and a
// review_source of that review, part n and parts N. It returns their paths in part order.
func strandParts(t *testing.T, dir string, review int) []string {
	t.Helper()
	paths := partPaths(dir)
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	eq(t, "files in "+dir, len(entries), len(paths))
	for i, path := range paths {
		var doc struct {
			Input        any `json:"input"`
			ReviewSource struct {
				Review int    `json:"review"`
				Part   int    `json:"part"`
				Parts  int    `json:"parts"`
				Text   string `json:"text"`
			} `json:"review_source"`
		}
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(data, &doc); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		src := doc.ReviewSource
		if jsonOf(doc.Input) != "[]" && doc.Input != nil && doc.Input != "" || src.Review != review || src.Part != i+1 || src.Parts != len(paths) {
			t.Fatalf("%s: input %v, review_source review %d part %d parts %d, want an empty input, review %d part %d parts %d",
				path, doc.Input, src.Review, src.Part, src.Parts, review, i+1, len(paths))
		}
	}
	return paths
}

// partPaths are the part files 1.json, 2.json, ... in dir up to the first missing number.
func partPaths(dir string) []string {
	var paths []string
	for n := 1; ; n++ {
		path := filepath.Join(dir, strconv.Itoa(n)+".json")
		if _, err := os.Stat(path); err != nil {
			return paths
		}
		paths = append(paths, path)
	}
}

// partNumber is n of a path <review>-<tree>/<n>.json under the part directory named dirName, or 0.
func partNumber(path, dirName string) int {
	if filepath.Base(filepath.Dir(path)) != dirName {
		return 0
	}
	n, err := strconv.Atoi(strings.TrimSuffix(filepath.Base(path), ".json"))
	if err != nil {
		return 0
	}
	return n
}

// undeliveredParts are the numbers of the parts, among the part files paths of the review whose
// directory is named name, that the request itself does not show as delivered: by a completed
// read_file in its window, by a native prefill message, or (in a current reset handoff) by not
// being listed as unread.
func undeliveredParts(t *testing.T, req map[string]any, paths []string, name string) []int {
	known := map[int]bool{}
	read, _ := inWindow(req)
	for path := range read {
		known[partNumber(path, name)] = true
	}
	for path := range prefilledParts(t, req) {
		known[partNumber(path, name)] = true
	}
	if reset := resetHandoff(t, req); reset != nil {
		if d, ok := reset["review_delivery"].(map[string]any); ok {
			if source, ok := d["source"].(map[string]any); ok && source["current"] == true {
				unread := map[int]bool{}
				for _, n := range source["unread"].([]any) {
					unread[int(n.(float64))] = true
				}
				for n := range paths {
					if !unread[n+1] {
						known[n+1] = true
					}
				}
			}
		}
	}
	var out []int
	for n := range paths {
		if !known[n+1] {
			out = append(out, n+1)
		}
	}
	return out
}

// confirmingReviewer is a reviewer that approves only after it has read what it cannot confirm
// was delivered. In each request it reads, at most 8 per response, the parts of the review whose
// part files match partsGlob that the request itself does not show as delivered (see
// undeliveredParts). When no part is left it approves.
func confirmingReviewer(t *testing.T, f *fakeProvider, partsGlob string) handler {
	return func(w http.ResponseWriter, r *http.Request) {
		reqs := f.reviewRequests()
		req := reqs[len(reqs)-1]
		var paths []string
		if dirs, _ := filepath.Glob(partsGlob); len(dirs) == 1 {
			paths = partPaths(dirs[0])
		}
		var pairs []any
		for _, n := range undeliveredParts(t, req, paths, filepath.Base(partsGlob)) {
			if len(pairs) < 16 {
				pairs = append(pairs, "read_file", map[string]any{"path": paths[n-1]})
			}
		}
		if len(pairs) > 0 {
			f.calls(pairs...)(w, r)
			return
		}
		submit(f, "approve")(w, r)
	}
}

// TestKReviewVerdictStrandPinnedResume: four successive verdictless reviewers of one completed
// green pass, the first of which repairs the checkout. The repair is retained (never discarded),
// verified once by ordinary Verify, and reviews 2-4 judge that verified repaired tree, with pinned
// source delivered by native prefill around review 2's forced turn. They leave a review-only
// checkpoint of the green base with the automatic retries spent and the repair in the checkout;
// the real `kogen intent resume` starts one fresh review of the repaired tree whose early
// approval, with pinned parts unread, is refused and names them, and which then obtains a valid
// verdict and lands exactly the reviewed repaired tree, with no builder round and no verification
// rerun of the already-verified repair. It asserts outcomes (kogen-build's part files, prefill
// and reset handoff, events, results, Git state), not kogen-review's request layout, request
// counts or bytes, or its prompt and refusal wording.
func TestKReviewVerdictStrandPinnedResume(t *testing.T) {
	t.Parallel()
	bin := buildKogen(t)
	e := newEnv(t)
	e.credentials()
	f := e.prov
	f.then(strandBuilder(f))
	// Review 1: edits, then two prose-only turns (the second answers the forced request).
	f.then(strandEdits(f), prose("done"), prose("really done"))
	// Review 2, the automatic retry on the verified repaired tree and unchanged by its reviewer: tools,
	// filler that fills the window so that native prefill delivers pinned parts in window after
	// window, a prose turn and a text-only answer to the forced request after the reset.
	f.then(f.calls("shell", map[string]any{"command": "git status --short; ls"}),
		filler(f, 150_000), filler(f, 150_000), filler(f, 150_000),
		prose(strings.Repeat("Everything is fine. ", 5_000)), prose("really done"))
	// Reviews 3 and 4, the further automatic retries: two prose-only turns each.
	f.then(prose("a"), prose("b"), prose("c"), prose("d"))
	start := e.head()
	code, out := e.cli(bin, "intent", "build", testSlug)
	if code != 1 || !strings.Contains(out, "candidate/review_invalid") {
		t.Fatalf("build exit %d\n%s", code, out)
	}
	id := buildIDOf.FindStringSubmatch(out)[1]
	events := e.events(id)
	reqs := f.reviewRequests()
	// green is the builder's green pass, the base of the review session (review 1 judged it);
	// repaired is the checkout as review 1 left it, the tree reviews 2-5 judge.
	_, state := e.checkpoint(id)
	cont := state["continuation"].(map[string]any)
	green, _ := cont["pass"].(map[string]any)["tree"].(string)
	repaired := treeOfCandidate(e)
	if green == "" || repaired == green {
		t.Fatalf("green base %q, checkout %q: want review 1's retained repair to differ from the green base", green, repaired)
	}
	// reviewedTree is the tree review n judged.
	reviewedTree := func(n int) string {
		if n == 1 {
			return green
		}
		return repaired
	}
	// The pinned source is the actual generated fixture's: many parts, in kogen-build's part files.
	parts2 := strandParts(t, filepath.Join(e.runPath(id, "review-source"), "2-"+repaired), 2)
	if len(parts2) < 20 {
		t.Fatalf("only %d pinned parts", len(parts2))
	}
	prefills := 0
	for _, ev := range eventsNamed(events, "review_source_prefill") {
		if ev["review"] != float64(2) {
			continue
		}
		prefills++
		for _, p := range ev["parts"].([]any) {
			if n, _ := p.(float64); n < 1 || n > float64(len(parts2)) {
				t.Fatalf("review 2 prefill lists part %v, outside 1..%d", p, len(parts2))
			}
		}
	}
	if prefills == 0 {
		t.Fatal("no review_source_prefill event of review 2")
	}
	faults := eventsNamed(events, "provider_fault")
	eq(t, "provider faults, one per review", len(faults), 4)
	for i, ev := range faults {
		eq(t, "fault of review", ev["review"], any(float64(i+1)))
		eq(t, "fault", ev["fault"], any("forced_tool_not_called"))
	}
	// The stopped run's reviewer requests belong to exactly two conversations, review 1's then
	// review 2's, each with a forced reminder: a request that names submit_review as the tool
	// choice, or read_file while that review has pinned parts the request does not show as
	// delivered. Review 2's last forced reminder carries the working-window reset.
	var keys []string
	lastForced := map[string]map[string]any{}
	for _, req := range reqs {
		key := cacheKey(req)
		if len(keys) == 0 || keys[len(keys)-1] != key {
			for _, k := range keys {
				if k == key {
					t.Fatalf("conversation %s resumed after another began", key)
				}
			}
			keys = append(keys, key)
		}
		choice := jsonOf(req["tool_choice"])
		forced := choice == jsonOf(forcedSubmit)
		if choice == jsonOf(forcedRead) {
			name := strconv.Itoa(len(keys)) + "-" + reviewedTree(len(keys))
			paths := partPaths(filepath.Join(e.runPath(id, "review-source"), name))
			forced = len(undeliveredParts(t, req, paths, name)) > 0
		}
		if forced {
			lastForced[key] = req
		}
	}
	eq(t, "reviewer conversations", len(keys), 4)
	for i, key := range keys {
		if lastForced[key] == nil {
			t.Fatalf("review %d's conversation has no forced reminder: no request names submit_review, or read_file while pinned parts are unread, as its tool choice", i+1)
		}
	}
	if resetHandoff(t, lastForced[keys[1]]) == nil {
		t.Fatal("review 2's last forced reminder carries no working-window reset")
	}

	// The stopped result: nothing was discarded; the first reviewer's repair (all four kinds of
	// change) is retained in the checkout, verified green once, and is the tree every later
	// review judged; the review-only checkpoint keeps the green base of the session.
	eq(t, "discard events", len(eventsNamed(events, "review_edits_discarded")), 0)
	only := eventsNamed(events, "review_only")
	eq(t, "review-only events", len(only), 4)
	eq(t, "first next", only[0]["next"], any("automatic"))
	eq(t, "second eligible", only[3]["eligible"], any(true))
	eq(t, "second next", only[3]["next"], any("stop"))
	for i, ev := range only {
		eq(t, "review-only tree of review "+strconv.Itoa(i+1)+": the green base", ev["tree"], any(green))
	}
	retried := eventsNamed(events, "review_retry")
	eq(t, "no further review started", len(retried), 3)
	for i, ev := range retried {
		eq(t, "automatic retry "+strconv.Itoa(i+1)+" reviews the repaired tree", ev["tree"], any(repaired))
	}
	// Exactly one new pass: ordinary Verify of the repaired tree after review 1, reused by the
	// later retries (no rerun for the unchanged repair).
	passEvents := eventsNamed(events, "pass")
	eq(t, "pass events: the builder's and the repair's verification", len(passEvents), 2)
	eq(t, "repair verification", passEvents[1]["pass"], any(float64(2)))
	eq(t, "verified repair green", passEvents[1]["green"], any(true))
	eq(t, "stage", cont["stage"], any("review_only"))
	eq(t, "preserved green pass", cont["pass"].(map[string]any)["green"], any(true))
	eq(t, "session base", cont["base"].(map[string]any)["tree"], any(green))
	// The checkpoint's last pass is that verification (pass 2) of exactly the repaired tree.
	lastPass := state["last_pass"].(map[string]any)
	eq(t, "reusable repair evidence", lastPass["tree"], any(repaired))
	eq(t, "reusable repair evidence pass", lastPass["n"], any(float64(2)))
	eq(t, "reusable repair evidence green", lastPass["green"], any(true))
	rr := state["review_retry"].(map[string]any)
	eq(t, "retry record concerns the green base", rr["tree"], any(green))
	eq(t, "automatic spent", rr["automatic"], any(true))
	eq(t, "invalid reviews", len(rr["invalid"].([]any)), 4)
	res := e.result(id)
	eq(t, "outcome", res["outcome"], any("review_invalid"))
	eq(t, "reviews", res["reviews"], any(float64(4)))
	eq(t, "passes: the builder's and the repair's", res["passes"], any(float64(2)))
	eq(t, "repaired candidate retained", e.read("app.txt"), strandRepaired())
	if _, err := os.Stat(filepath.Join(e.root, "README.md")); !os.IsNotExist(err) {
		t.Fatalf("the reviewer's deletion of README.md was not retained: %v", err)
	}
	eq(t, "reviewer addition retained", e.read("notes.txt"), "scratch\n")
	if fi, err := os.Stat(filepath.Join(e.root, "features/steps/integration_steps.js")); err != nil || fi.Mode()&0o111 == 0 {
		t.Fatalf("the reviewer's mode change was not retained: %v %v", fi, err)
	}
	// Tracked changes against HEAD (features/ is the candidate's own untracked addition, so its
	// mode change is checked on disk above and in the landed tree below).
	eq(t, "modified files", e.gitOut("diff", "--name-only"), "README.md\napp.txt")
	eq(t, "untracked reviewer addition", e.gitOut("ls-files", "--others", "--exclude-standard", "--", "notes.txt"), "notes.txt")
	eq(t, "head", e.head(), start)
	buildRequests := f.count() - len(reqs)
	eq(t, "builder requests", buildRequests, 1)

	// Explicit resume: one fresh reviewer approves at once, with pinned parts unread, and is
	// refused; it then reads every part it cannot confirm was delivered and approves.
	before, reviewBefore := f.count(), len(reqs)
	early := f.call("submit_review", map[string]any{"verdict": "approve", "findings": []any{}})
	partsGlob := filepath.Join(e.root, ".kogen/local/runs/*/review-source/5-"+repaired)
	f.then(sse(early))
	f.then(repeatHandler(confirmingReviewer(t, f, partsGlob), 80)...)
	code, out = e.cli(bin, "intent", "resume", id)
	if code != 0 || !strings.Contains(out, "landed "+testSlug+" ") {
		t.Fatalf("resume exit %d\n%s", code, out)
	}
	resumed := e.runNotIn(id)
	eq(t, "every new request is the fresh review's", f.count()-before, len(f.reviewRequests())-reviewBefore)
	reqs = f.reviewRequests()
	third := reqs[reviewBefore]
	parts3 := strandParts(t, filepath.Join(e.runPath(resumed, "review-source"), "5-"+repaired), 5)
	if len(parts3) < 20 {
		t.Fatalf("only %d pinned parts in review 5", len(parts3))
	}
	dirName := "5-" + repaired
	// The early approval is refused, naming at least one part that the first request's prefill
	// did not carry.
	var refusal string
	for _, req := range reqs[reviewBefore+1:] {
		for _, it := range requestInput(req) {
			m, _ := it.(map[string]any)
			if m["type"] == "function_call_output" && m["call_id"] == early["call_id"] {
				refusal, _ = m["output"].(string)
				if refusal == "" {
					refusal = jsonOf(m["output"])
				}
			}
		}
		if refusal != "" {
			break
		}
	}
	if refusal == "" {
		t.Fatal("the approval with unread parts was accepted: no later request carries the output of its submit_review call")
	}
	carried := map[int]bool{}
	for path := range prefilledParts(t, third) {
		carried[partNumber(path, dirName)] = true
	}
	named := 0
	for n := range parts3 {
		if !strings.Contains(refusal, "/"+dirName+"/"+strconv.Itoa(n+1)+".json") {
			continue
		}
		named++
		if carried[n+1] {
			t.Fatalf("the refusal names part %d, which the first request's prefill carried", n+1)
		}
	}
	if named == 0 {
		t.Fatalf("the refusal of the approval with unread parts names no review 5 part path:\n%s", refusal)
	}
	for i := 0; i < reviewBefore; i++ {
		if cacheKey(reqs[i]) == cacheKey(third) {
			t.Fatalf("review 5 reused the conversation identity of request %d", i)
		}
	}
	lacks(t, "review 5", requestText(third), "function_call")
	revents := e.events(resumed)
	for _, name := range []string{"pass", "command", "command_result", "executor_round"} {
		eq(t, name+" events in the resumed run", len(eventsNamed(revents, name)), 0)
	}
	rres := e.result(resumed)
	eq(t, "outcome", rres["outcome"], any("landed"))
	eq(t, "resumed from", rres["resumed_from"], any(id))
	eq(t, "reviews", rres["reviews"], any(float64(5)))
	eq(t, "no new pass: the verified repair is reused", rres["passes"], any(float64(2)))
	eq(t, "discard events in the resumed run", len(eventsNamed(revents, "review_edits_discarded")), 0)
	lacks(t, "resume output", out, "discarded review")
	retries := eventsNamed(revents, "review_retry")
	eq(t, "retry events", len(retries), 1)
	eq(t, "retry kind", retries[0]["kind"], any("resume"))
	eq(t, "resume retry tree", retries[0]["tree"], any(repaired))
	verdicts := eventsNamed(revents, "review")
	eq(t, "verdict events", len(verdicts), 1)
	eq(t, "approved review", verdicts[0]["review"], any(float64(5)))
	eq(t, "approved tree", verdicts[0]["tree"], any(repaired))
	var material map[string]any
	for _, ev := range eventsNamed(revents, "review_material") {
		material = ev
	}
	eq(t, "every part read before approval", material["parts_read"], any(float64(len(parts3))))
	eq(t, "commits", e.commitsSince(start), "1")
	eq(t, "committed tree: the reviewed repaired tree", e.gitOut("rev-parse", "HEAD^{tree}"), repaired)
	eq(t, "committed", e.gitOut("show", "HEAD:app.txt")+"\n", strandRepaired())
	lacks(t, "the reviewer's deletion landed", e.gitOut("ls-tree", "--name-only", "HEAD"), "README.md")
	eq(t, "the reviewer's addition landed", e.gitOut("show", "HEAD:notes.txt"), "scratch")
	eq(t, "the reviewer's mode change landed", strings.Fields(e.gitOut("ls-tree", "HEAD", "features/steps/integration_steps.js"))[0], "100755")
	eq(t, "status", e.gitOut("status", "--porcelain"), "")
	eq(t, "the first run keeps its own failed result", e.result(id)["outcome"], any("review_invalid"))
}
