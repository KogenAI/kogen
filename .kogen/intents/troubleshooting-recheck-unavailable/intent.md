# Explain the model-free recheck refusal in the

Slug: troubleshooting-recheck-unavailable
Model: not applicable — a documentation subsection and a string check in an existing Go test hold no state
Acceptance:
- .kogen/intents/troubleshooting-recheck-unavailable/acceptance.feature
- features/steps/troubleshooting-recheck-unavailable__steps.js

docs/troubleshooting.md gets a subsection headed `### Recheck unavailable`, placed after the subsection `### HEAD moved during a Build` and before `### Inspect outside a project`, inside "Build ids and Intents". It explains the refusal that `kogen intent recheck <slug> contract_review` prints with exit status 3, built by the `recheck` function in cli/recheck.go as the `intent/recheck_unavailable` error. The existing document test `TestProjectAnswersDocumentIsCurrent` in cli/facts_test.go is extended so that it fails when the refusal line is removed from the guide. No product code changes and nothing is removed.

The subsection holds:
- one plain fenced block (no info string) holding exactly `intent/recheck_unavailable: contract_review is unavailable for model-free recheck; retained findings are not a new verdict`;
- prose that says the command prints it with `exit status 3` for the gate `contract_review`, that a retained finding is listed below the first line with its scenario and evidence, and that no model request is made;
- prose that names `kogen intent shape <slug> --revise` as the next step (revise the Intent and shape again rather than rechecking), and says the gate `wrong_implementation`, which is the default, is the one that can be rechecked without a model.

The prose must not name another exit status and must not tell the reader to retry the recheck of `contract_review`.

The test extension adds the refusal line to the list of required strings in `TestProjectAnswersDocumentIsCurrent`, which already fails with `missing <string>` for each absent string.

## Decisions
- The subsection is added to docs/troubleshooting.md after "HEAD moved during a Build" and before "Inspect outside a project", with the heading `### Recheck unavailable`. (evidence: docs/troubleshooting.md) (source: request)
- The guide states exit status 3 for this refusal and names the gate `contract_review`; the refusal text, the exit status 3 and the retained scenario and evidence lines come from the contract_review branch of the recheck function. (decision: D2, round 1) (evidence: cli/recheck.go) (source: request)
- The guide states that no model request is made, and that the gate `wrong_implementation`, the default, is the one that can be rechecked without a model; the next step is `kogen intent shape <slug> --revise`, not a new recheck. (decision: D3, round 1) (evidence: cli/recheck.go; docs/getting-started.md) (source: request)
- The existing test `TestProjectAnswersDocumentIsCurrent` is extended with one more required string rather than adding a new test. (decision: D4, round 1) (evidence: cli/facts_test.go) (source: request)
- Acceptance proves the test guard by running the existing test in a scratch copy of cli/ and docs/ with `go test -count=1`, because go test caches results for files read outside the module folder; the earlier head-moved Intent used the same method. (decision: D5, round 1) (evidence: cli/facts_test.go; features/steps/troubleshooting-build-head-moved__steps.js) (assumption: the scratch copy of cli/ builds offline from the module cache within the 120 s step limit, as the head-moved Intent observed) (source: request)
- The subsection contains one fenced block only (the refusal line); the shape command is named inline in prose so that the one-plain-block rule is unambiguous. (decision: D6, round 1) (assumption: the reader is fine with the command inline rather than in a separate sh block) (source: request)
- Add subsection `### Recheck unavailable` after 'HEAD moved during a Build' and before 'Inspect outside a project' in docs/troubleshooting.md, and extend TestProjectAnswersDocumentIsCurrent with the refusal line; acceptance reads the guide and runs the existing test in a scratch copy with go test -count=1. (decision: D1, round 1) (constraint: No product code changes) (constraint: Scratch test run must use -count=1) (evidence: docs/troubleshooting.md; cli/recheck.go; cli/facts_test.go; features/steps/troubleshooting-build-head-moved__steps.js) (assumption: The scratch cli build time within the 120 s step limit follows the earlier head-moved Intent and was not measured here.) (source: request)

## Source comparison
- Refusal line `intent/recheck_unavailable: contract_review is unavailable for model-free recheck; retained findings are not a new verdict` in one plain fenced block: addressed in scenario 1; the line comes from cli/recheck.go.
- Placement as a third-level heading under "Build ids and Intents", after "HEAD moved during a Build" and before "Inspect outside a project": addressed in scenario 2.
- Exit status 3, gate `contract_review`, retained finding with scenario and evidence, no model request: addressed in scenario 3.
- Next command `kogen intent shape <slug> --revise`, gate `wrong_implementation` as the one recheckable without a model, no retry advice, and the guide test failing when the line is removed: addressed in scenario 4.
- Omitted by request: any change to cli/recheck.go or other product code.

## Tests
- The guide holds the refusal line in one plain fenced block under the new heading: scenario "The guide holds the recheck refusal line in a code block. Read docs/troubleshooting.md and find the subsection headed `Recheck unavailable`" (scenario)
- The subsection is a third-level heading in the right place: scenario "The subsection sits under the right heading and in the right place. Read the headings of docs/troubleshooting.md in order" (scenario)
- The prose gives exit status 3, the gate, no model request and the retained finding: scenario "The prose gives the exit status and the gate it applies to. Read the prose of the subsection" (scenario)
- The prose gives the way out and the document test guards the line: scenario "The prose points to the way out. Read the prose of the subsection", exercising TestProjectAnswersDocumentIsCurrent in cli/facts_test.go (scenario)

## Feasibility
- none
