# Explain the build head-moved refusal in the guide

Slug: troubleshooting-build-head-moved
Model: not applicable — a documentation subsection and a string check in an existing Go test hold no state
Acceptance:
- .kogen/intents/troubleshooting-build-head-moved/acceptance.feature
- features/steps/troubleshooting-build-head-moved__steps.js

docs/troubleshooting.md gets a subsection headed `### HEAD moved during a Build`, placed directly after the subsection `### Intent changed after approval` and before `### Inspect outside a project`, inside "Build ids and Intents". It explains the refusal that `kogen intent build <slug>` prints with exit status 1 when another commit lands on the checked-out branch during the Build. The existing document test `TestProjectAnswersDocumentIsCurrent` in cli/facts_test.go is extended so that it fails when the refusal line is removed from the guide. No product code changes and nothing is removed.

The subsection follows the neighbouring subsections:
- a plain fenced block holding exactly `candidate/head_moved: HEAD moved from <a8> to <b8> during the Build; nothing was committed`;
- prose that says the command prints it with `exit status 1`, that `<a8>` is the first 8 characters of the HEAD recorded when the Build started, that `<b8>` is the first 8 characters of the HEAD found at commit time, and that the Build committed nothing;
- advice to look at the commits that moved HEAD, then run the Build again with `kogen intent build <slug>` in a fenced `sh` block. The subsection does not mention approving again or resuming.

The subsection must not quote a different refusal code such as `candidate/changed_since_approval`, or a different exit status.

The test extension adds the refusal line to the list of required strings in `TestProjectAnswersDocumentIsCurrent`, which already fails with `missing <string>` for each absent string.

## Decisions
- The subsection is added to docs/troubleshooting.md directly after "Intent changed after approval" and before "Inspect outside a project", with the heading `### HEAD moved during a Build`. (evidence: docs/troubleshooting.md) (source: request)
- The guide states exit status 1 for this refusal and the meaning of `<a8>` and `<b8>` as the first 8 characters of the HEAD recorded at Build start and the HEAD found at commit time, as the request words them. (decision: D2, round 1) (evidence: spec/prose/07-committing.md) (source: request)
- The next step is to look at the commits that moved HEAD and run `kogen intent build <slug>` again; no approve or resume advice. The request words it that way and the spec says nothing was committed. (decision: D3, round 1) (evidence: spec/prose/07-committing.md; docs/troubleshooting.md) (source: request)
- The existing test `TestProjectAnswersDocumentIsCurrent` is extended with one more required string rather than adding a new test. (decision: D4, round 1) (evidence: cli/facts_test.go) (source: request)
- Acceptance proves the test guard by running the existing test in a scratch copy of cli/ and docs/ with `go test -count=1`, because go test caches results for files read outside the module folder. (decision: D5, round 1) (evidence: cli/facts_test.go; cli/go.mod) (assumption: the scratch copy of cli/ builds offline from the module cache, as observed in a local run, and takes well under the 120 s step limit) (source: request)
- Add subsection `### HEAD moved during a Build` after 'Intent changed after approval' in docs/troubleshooting.md and extend TestProjectAnswersDocumentIsCurrent with the refusal line; acceptance reads the guide and runs the existing test in a scratch copy with go test -count=1. (decision: D1, round 1) (constraint: No product code changes) (constraint: Test run in scratch copy must use -count=1) (evidence: docs/troubleshooting.md; cli/facts_test.go; cli/go.mod; spec/prose/07-committing.md) (assumption: A local run showed go test caches ../docs reads (stale ok result); the scratch copy compile took ~20 s locally.) (source: request)

## Source comparison
- Refusal line `candidate/head_moved: HEAD moved from <a8> to <b8> during the Build; nothing was committed`, exit 1: addressed, in the new subsection and the test; specified in spec/prose/07-committing.md (GIT-3) and spec/features/07-committing.feature, which stay unchanged.
- Placement after "Intent changed after approval": addressed in acceptance scenario 1.
- Meaning of `<a8>`, `<b8>` and the uncommitted result: addressed in acceptance scenario 2.
- Next step: addressed in acceptance scenario 3.
- Document test guarding the subsection: addressed in acceptance scenario 4.
- A subsection quoting `candidate/changed_since_approval` or another exit status: rejected by acceptance scenario 1.

## Tests
- The guide shows the head-moved refusal line and exit status 1 under the new heading: scenario "The guide shows the exact head-moved refusal line" (scenario)
- The guide explains `<a8>`, `<b8>` and that nothing was committed: scenario "The guide explains the two hashes and the uncommitted result" (scenario)
- The guide gives the next step: scenario "The guide gives the next step" (scenario)
- The document test fails when the refusal line is removed from the guide: scenario "The document test guards the new subsection", exercising TestProjectAnswersDocumentIsCurrent in cli/facts_test.go (scenario)

## Feasibility
- none
