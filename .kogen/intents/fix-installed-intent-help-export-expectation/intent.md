# Fix the intent help export expectation

Slug: fix-installed-intent-help-export-expectation
Model: not applicable — the change is one static expected-text row in an acceptance fixture plus the removal of a test-local injector that compensated for its absence; it adds no state or transitions.
Acceptance:
- .kogen/intents/fix-installed-intent-help-export-expectation/acceptance.feature
- features/steps/fix-installed-intent-help-export-expectation__steps.js

On signed Kogen main 28ba65b14d4fe9bb1ed3340ea6224c4fa4af3060, the shared `intentHelp` expected help page in `test/acceptance/support/handlers.js` lacks the already supported CLI row `export <run-id> --output <file>  Export a native run trace before cleanup`, so the four chapter 09 usage examples whose page is `intent` (`kogen intent frob`, `kogen intent build`, `kogen intent build a --detach`, `kogen intent shape a b c`) fail against the installed package. The Go test `TestPrintedHelpPagesMatchChapter09AndHandlers` hides the same gap with a test-local `exportHelpFixture` injector in `cli/export_test.go`.

The exact source scope is the three-file canonical patch `canonical-fixture.patch` (SHA-256 51bf0e0e321ad664873b8eee0a105af7336f119e26b6b1298efe6f0f2fbf910a), applied to signed base 28ba65b14d4fe9bb1ed3340ea6224c4fa4af3060 (retained at /home/lanes/work.noindex/fix-installed-intent-help-export-expectation-860db7cd-r2-28ba65b1/canonical-fixture.patch). It changes exactly these three paths and no others outside this Intent:
- `test/acceptance/support/handlers.js`: add the export row to `intentHelp`, in the installed CLI's order — after the `usage [run-id]` row and before the `inspect <run-id>` row, with exactly two spaces between `<file>` and `Export`.
- `cli/export_test.go`: remove only the obsolete `exportHelpFixture` function and its comment; the rest of the file, including its remaining `strings` use, is untouched.
- `cli/help_pages_spec_test.go`: pass the canonical handlers text directly, `helpPageErrors(printedHelpPages(), string(chapter), string(handlers))`, instead of `exportHelpFixture(string(handlers))`.

No CLI behavior, installed validation, provider roles or unrelated assertion changes. The four failing examples stay in `spec/features/09-cli-and-process.feature` unchanged and must pass using the installed package. Acceptance must pass in Kogen's mandatory clean-candidate verification, where the candidate tree is HEAD and the worktree is clean, so it checks the candidate's file contents directly and never an uncommitted diff against HEAD or `git status`. Independent Review, the exact full supported suite green on the final candidate, and signed fast-forward GitHub landing with fresh readback remain required downstream. Recovery 365f4045 (retained at /home/lanes/work.noindex/fix-installed-intent-help-export-expectation-860db7cd-r1-28ba65b1/recovery-365f4045) and its original approval do not apply to this changed scope; the old attempt is retained and not resumed. The Build uses per-attempt TMPDIR /home/lanes/work.noindex/fix-installed-intent-help-export-expectation-860db7cd-r2-28ba65b1/tmp with no broad temp cleanup.

## Decisions
- Add exactly one row, `  export <run-id> --output <file>  Export a native run trace before cleanup\n`, to the `intentHelp` template literal, between the `usage [run-id]` and `inspect <run-id>` rows, matching the order of the CLI's own intent page. (decision: D1, round 1) (evidence: cli/main.go; test/acceptance/support/handlers.js) (source: request)
- Remove the `exportHelpFixture` injector from `cli/export_test.go` and make `cli/help_pages_spec_test.go` compare against the canonical handlers text directly, because the canonical expectation now carries the row. The scope is bounded to the three paths of the canonical patch. (decision: D3, round 2) (evidence: cli/export_test.go; cli/help_pages_spec_test.go; canonical-fixture.patch sha256 51bf0e0e321ad664873b8eee0a105af7336f119e26b6b1298efe6f0f2fbf910a) (source: request)
- Acceptance is clean-candidate safe: the expected command rows, the one canonical row and its order, the absence of `exportHelpFixture` from the Go sources under `cli/`, the direct handlers call in the Go help-page test, and the focused installed-package run of the four intent-page usage example rows of the chapter 09 outline. No acceptance step reads a diff against HEAD or git status. (decision: D2, round 2, supersedes the round 1 HEAD-diff check) (evidence: spec/features/09-cli-and-process.feature; test/acceptance/package.json; cli/help_pages_spec_test.go) (assumption: the acceptance environment has the installed release archive in dist/ or Go on PATH so the suite's coordinator can package it) (source: request)

## Source comparison
- Addressed: the `export <run-id> --output <file>  Export a native run trace before cleanup` row in installed CLI order is required by the Commands rows scenario and by the one-canonical-row check.
- Addressed: the three-file canonical patch (SHA-256 51bf0e0e…f910a, base 28ba65b1) is named as the exact source scope; the contents it produces are asserted directly: the handlers row, no `exportHelpFixture` in cli Go sources, and the direct `string(handlers)` call.
- Addressed: the old assertion treating the implementation as an uncommitted diff of handlers.js against HEAD and `git status` is removed and replaced with direct candidate-content checks, so it works when the candidate tree is HEAD and the worktree is clean.
- Addressed: the four chapter 09 intent usage examples are preserved unchanged in spec/features/09-cli-and-process.feature; the step also asserts their four commands and that they run against the installed package.
- Addressed: the scope limit (no CLI behavior, installed validation or unrelated assertion changes, no path outside the three) is stated in the Intent and enforced by Review; the controls fail a mapping of the intent page to the wrong expectation, a misordered row, a retained injector and a retained wrapper call.
- Superseded: round 1 decision that handlers.js is the only changed path and the exact-content-versus-HEAD scenario; the Go test files are now in scope and content is checked directly.
- Omitted (downstream, not behavior this Intent implements): independent Review, exact full supported suite, signed fast-forward GitHub landing with readback, fresh approval before Build, recovery 365f4045 handling, per-attempt TMPDIR.

## Tests
- intent help page lists the export row in installed order, exactly once between the usage and inspect rows: the Commands rows scenario compares the intentHelp rows to the exact ordered list and checks the raw row text (regression)
- the four intent-page usage errors print the help page: the focused scenario runs those four existing chapter 09 examples against the installed package (existing)
- the Go help-page test compares printed pages with the canonical handlers text directly and no `exportHelpFixture` remains in the cli Go sources: the third scenario reads the candidate files (regression)

## Feasibility
- none
