# Explain build approval refusals in troubleshooting

Slug: troubleshooting-build-needs-current-approval
Model: not applicable — the change is documentation plus a test of that documentation, with no state
Acceptance:
- .kogen/intents/troubleshooting-build-needs-current-approval/acceptance.feature
- features/steps/troubleshooting-build-needs-current-approval__steps.js

`docs/troubleshooting.md` gets two new subsections under "Build ids and Intents", placed after the "Intent not found" subsection, one for each refusal that `kogen intent build <slug>` prints when it finds no current approval. Each subsection shows the exact first line of the refusal in a code block, says what caused it and gives the command to run next.

The first subsection covers `intent/not_approved: <slug> is not approved; review it with kogen intent approve <slug>` (exit 5). Its causes are that the Intent was never approved, or that it already landed: landing removes the approval, so building a landed Intent again gives the same refusal. It tells the user to run `kogen intent approve <slug>`.

The second subsection covers `intent/changed_since_approval: <slug> changed after approval and is now <sha8>; review it again with kogen intent approve <slug>` (exit 1). It says that a file of the Intent changed after approval, so the approval no longer matches, and tells the user to review and approve again.

The test `TestProjectAnswersDocumentIsCurrent` in `cli/facts_test.go`, which reads `docs/troubleshooting.md`, also requires both exact refusal lines, so deleting either subsection fails it and names the missing text. Nothing is removed or retired. No other file changes.

## Decisions
- The two subsections are headed "Intent not approved" and "Intent changed after approval" and sit directly after "Intent not found", inside "Build ids and Intents". (evidence: docs/troubleshooting.md) (source: request)
- The exact refusal lines, the exit statuses 5 and 1 and the causes follow the rule on building one Intent and the landed-Intent rule. (evidence: spec/prose/03-approval-and-build-start.md) (source: request)
- The not-approved refusal always carries exit status 5 and the changed-since-approval refusal always carries exit status 1; the guide gives each in its own subsection and never swaps them. (evidence: spec/prose/03-approval-and-build-start.md) (source: request)
- The document test is extended by adding the two exact refusal lines to the existing list of required strings in `TestProjectAnswersDocumentIsCurrent`; no new test and no new helper. (evidence: cli/facts_test.go) (source: request)
- Acceptance runs the existing test by building the cli test binary and running it from a scratch folder whose `../docs/troubleshooting.md` is the guide with every line naming one refusal removed, so the checkout is untouched; it also runs it on the unmodified guide, which must pass. (evidence: cli/facts_test.go) (assumption: the cli package compiles inside the 120 s step limit; a probe in this session built the test binary in about 41 s) (source: request)
- Troubleshooting guide documents both approval refusals of `kogen intent build`: never-approved or landed gives exit 5, changed after approval gives exit 1. (constraint: each subsection shows its exact first line in a code block) (constraint: the landed Intent is named as a cause of the not-approved refusal) (evidence: docs/troubleshooting.md; spec/prose/03-approval-and-build-start.md) (assumption: the probe showed the document test passing and failing as described when run from a scratch folder; this is not retained by Kogen) (source: request)
- Troubleshooting guide documents both approval refusals of kogen intent build: never-approved or landed gives exit 5, changed after approval gives exit 1. (decision: D1, round 1) (constraint: each subsection shows its exact first line in a code block) (constraint: the landed Intent is named as a cause of the not-approved refusal) (evidence: docs/troubleshooting.md; spec/prose/03-approval-and-build-start.md; cli/facts_test.go) (assumption: A probe in this session built the cli test binary (about 41 s) and ran TestProjectAnswersDocumentIsCurrent against a scratch docs copy: it passed on the unmodified guide and failed with 'missing <text>' when a line was removed; Kogen did not retain that.) (source: request)

## Source comparison
- Not-approved refusal: exact line in a code block, exit status 5, causes never approved and landed, command `kogen intent approve <slug>` (request, acceptance 1 and 2) — addressed in scenarios "The guide explains the not-approved refusal" and "The guide names a landed Intent as a cause".
- Changed-since-approval refusal: exact line, exit status 1, approval no longer matches, review and approve again, not exit 5 and not simply rerun build (request, acceptance 3) — addressed in scenario "The guide explains the changed-since-approval refusal".
- Document test guards both lines, not only one (request, acceptance 4) — addressed in scenario "The document test guards the new text".
- Omitted by request: any change to the build command, its messages, the specification and `cli/consumes/kogen-build/build_test.go`.

## Tests
- The guide explains the not-approved refusal with its exact line, exit status 5 and the fix: scenario "The guide explains the not-approved refusal" (scenario)
- The guide names a landed Intent as a cause: scenario "The guide names a landed Intent as a cause" (scenario)
- The guide explains the changed-since-approval refusal with its exact line, exit status 1 and the advice: scenario "The guide explains the changed-since-approval refusal" (scenario)
- The document test requires both refusal lines: TestProjectAnswersDocumentIsCurrent in cli/facts_test.go, run by scenario "The document test guards the new text" (existing)

## Feasibility
- none
