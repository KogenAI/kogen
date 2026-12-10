# Attribute stage results to the owned build

Slug: kogen-attribute-stage-results-to-the-owned-build
Model: not applicable — the change picks which existing attempt a result file names; it has no state machine of its own
Acceptance:
- .kogen/intents/kogen-attribute-stage-results-to-the-owned-build/acceptance.feature
- features/steps/kogen-attribute-stage-results-to-the-owned-build__steps.js

The stage result that `kogen intent build` writes names the build ID and the commit of the attempt that invocation owns. Today `withResult` in `cli/result.go` compares the runs directory before and after the command and takes any new entry, so concurrent invocations and unrelated entries can make a result name another build or commit. The result now takes its build ID from the attempt the invoked Build reports on its own output, and reads the commit from that attempt's `result.json`. The before and after directory comparison (`runDirs`) is removed, with no fallback to it. A Build that reports no attempt writes a result without `build_id` and `commit`.

## Decisions
- The attempt identity is the ID in the `(Build <id>)` suffix of the line the invoked Build prints when it lands (`landed`, `already present`), fails (`failed`) or stops (`stopped`), noted where the session output already passes through `seenWriter`/`noteLine`; the build library exposes no other handle on the attempt to the CLI. (evidence: cli/result.go; cli/engine.go) (source: request)
- The `commit` of a result is read from `.kogen/local/runs/<build_id>/result.json` of that same attempt only; when the attempt has none, or the Build reported no attempt, `build_id` and/or `commit` stay absent and no other runs entry is consulted. (evidence: cli/result.go) (source: request)
- The existing `build_id`, `commit` JSON fields and the shape, approve and build behaviors that do not name a Build are unchanged. (evidence: cli/result.go; cli/result_test.go) (source: request)
- The attempt identity is the ID in the (Build <id>) suffix of the line the invoked Build prints when it lands, fails or stops, noted where session output already passes through seenWriter/noteLine; the build library's Outcome exposes no attempt ID. (decision: D1, round 1) (constraint: no directory-diff fallback) (evidence: cli/result.go; cli/engine.go) (assumption: Relies on the kogen-build library printing the (Build <id>) line, observed in the module cache source, not in repository files.) (source: request)
- The commit of a result is read only from runs/<build_id>/result.json of the owned attempt; otherwise build_id and/or commit stay absent. (decision: D2, round 1) (evidence: cli/result.go) (source: request)
- The existing build_id and commit JSON fields and the shape and approve results are unchanged. (decision: D3, round 1) (evidence: cli/result.go; cli/result_test.go) (source: request)

## Source comparison
- Request item 1 (carry the attempt identity from the invoked build into the stage result and derive its commit from that attempt): addressed by the decisions above and acceptance scenario "Concurrent results".
- Request acceptance 2 (checks in `.kogen/project.yaml` pass): addressed by scenario "Existing checks", which runs the format check, `go build ./...` and the existing `TestIntentStageResultFiles`; the full `suite` check is run by Kogen's verification.
- Superseded: the directory-diff choice of `r.BuildID` and its commit read at `cli/result.go` lines 75–81 and 129–138.

## Tests
- A result names the build ID and commit of the invocation's own attempt when invocations interleave beside an unrelated runs entry: scenario "Concurrent results" of acceptance.feature (scenario)
- Existing stage result files for shape and approve keep their fields: TestIntentStageResultFiles in cli/result_test.go (existing)
- Format, compile and the rest of the project's configured checks: scenario "Existing checks" of acceptance.feature (existing)

## Feasibility
- none
