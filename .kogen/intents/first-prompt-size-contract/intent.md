# Test the first prompt size contract

Slug: first-prompt-size-contract
Model: not applicable — this adds unit tests of a pure length calculation, with no state or transitions
Acceptance:
- .kogen/intents/first-prompt-size-contract/acceptance.feature
- features/steps/first-prompt-size-contract__steps.js

Add direct regression tests in the new file `cli/internal/claudecode/session_test.go` for `FirstPromptBytes` in `cli/internal/claudecode/session.go`. The tests require the reported size to equal the byte length of the first prompt that `firstPrompt` renders (and a session sends in round 1) for a role and brief, for each supported role (`shape`, `build`, `review`), and to count multibyte text in UTF-8 bytes. `session.go` is in scope as the interface under test and needs no edit. `spec/reference/executor-contract.md` already describes this contract accurately and needs no edit. Prompt contents and later-round sizing are not changed. Nothing is replaced or removed.

## Decisions
- Add `cli/internal/claudecode/session_test.go` in package `claudecode` with direct tests of `(*adapter).FirstPromptBytes` using a zero `adapter`, `executor.Brief{Stable, Dynamic}` and each of `executor.RoleShape`, `executor.RoleBuild` and `executor.RoleReview`. (evidence: cli/internal/claudecode/session.go; cli/internal/claudecode/args.go) (source: request)
- For each role the test compares `FirstPromptBytes(role, brief)` with `len(firstPrompt(role, brief))` and with the length of the prompt a session returns for round 1 (`(&session{role: role, task: executor.Task{Brief: brief}}).prompt(1, executor.Input{})`), so the check fails if the sizer and the rendering diverge. (evidence: cli/internal/claudecode/session.go) (source: request)
- A brief with multibyte text (for example `é日😀` and `ü—`) must produce the exact UTF-8 byte count, computed in the test independently of `firstPrompt` as the role's framing length, the two separators, and the literal byte counts of the brief parts; counting runes must fail. (evidence: cli/internal/claudecode/session.go; cli/internal/claudecode/args.go) (source: request)
- No production edit and no document edit: the adapter already renders and sizes the prompt as `constraintsFor(role) + "\n\n" + Stable + "\n\n" + Dynamic`, which the contract document states. Prompt contents and later-round sizing stay unchanged. (constraint: Out of scope: changing prompt contents or later-round sizing) (evidence: cli/internal/claudecode/session.go; spec/reference/executor-contract.md) (source: request)
- Verify test strength using the real package test binary and temporary mutants of `session.go`, with no preselected new test names; each mutant must be rejected by an assertion in session_test.go, not by a build failure or panic. (constraint: Require a failing assertion in session_test.go, not a build failure or panic.) (evidence: cli/internal/claudecode/session.go; .kogen/project.yaml; cli/go.mod) (source: request)
- Shaper choice for acceptance harness safety only: bound the initial Go build at 85000 ms, each warmed mutation build at 12000 ms and each test binary run at 5000 ms, within Cucumber step timeouts of 95000 ms and 110000 ms. These are harness deadlines, not product requirements. (evidence: .kogen/project.yaml) (assumption: Neither the request nor the configuration establishes these deadline values; scratch-copy runs of the good and bad controls finished in under 30 s each on this machine.) (source: request)
- Add cli/internal/claudecode/session_test.go with direct tests of FirstPromptBytes for shape, build and review (decision: D1, round 1) (evidence: cli/internal/claudecode/session.go; cli/internal/claudecode/args.go) (source: request)
- Compare FirstPromptBytes with len(firstPrompt) and the round 1 session prompt per role (decision: D2, round 1) (evidence: cli/internal/claudecode/session.go) (source: request)
- Multibyte brief checked against an independently computed UTF-8 byte total (decision: D3, round 1) (evidence: cli/internal/claudecode/session.go; cli/internal/claudecode/args.go) (source: request)
- No production or document edit (decision: D4, round 1) (evidence: cli/internal/claudecode/session.go; spec/reference/executor-contract.md) (source: request)
- Verify test strength with temporary mutants of session.go (decision: D5, round 1) (evidence: cli/internal/claudecode/session.go; .kogen/project.yaml; cli/go.mod) (source: request)
- Harness deadlines 85000/12000/5000 ms are shaper choices (decision: D6, round 1) (evidence: .kogen/project.yaml) (assumption: Deadline values are not established by the request or configuration.) (source: request)

## Source comparison
- Addressed: `ev-a4b9dd16` identifies the gap: `FirstPromptBytes` has no direct test in the Claude Code adapter tests, while `spec/reference/executor-contract.md` says Kogen measures that length before sending. (evidence: cli/internal/claudecode/session.go; spec/reference/executor-contract.md)
- Addressed: request acceptance 1 maps to **The reported size equals the first prompt for every role**; the acceptance rejects a size estimated from a different rendering (for example `len(Stable) + len(Dynamic)`, a fixed role framing, or a missing separator) and a prompt rendering that drifts from the size.
- Addressed: request acceptance 2 maps to **Multibyte text is counted in UTF-8 bytes**; the acceptance rejects counting runes instead of bytes.
- Out of scope and preserved: prompt contents, later-round sizing and the contract document wording.

## Tests
- The reported size equals the exact first prompt for each supported role and brief: compare `FirstPromptBytes` with `len(firstPrompt)` and with the round 1 session prompt for shape, build and review (unit)
- A brief containing multibyte text produces the exact UTF-8 byte count: compare `FirstPromptBytes` with an independently computed byte total for each role (unit)

## Feasibility
- The configured Cucumber runner supplies Node and runs from the repository root. The observer compiles `./internal/claudecode` from `cli` with `go test -trimpath -c -o <temporary binary>` and an optional Go overlay (a new `session_test.go` and a mutant of `session.go`), then runs the native binary from the package directory. Mutants and weakened test bodies are confined to temporary overlays. In an external scratch copy, the good control passed and caught all six mutants and the bad control left each category's mutants alive.
- evidence: {"id":"first-prompt-size-observer","kind":"observer","inputs":[".kogen/intents/first-prompt-size-contract/controls.json","cli/internal/claudecode/session.go","cli/go.mod"],"observers":["features/steps/first-prompt-size-contract__steps.js"],"checks":[{"name":"good","command":"\"$KOGEN_NODE\" features/steps/first-prompt-size-contract__steps.js good","exit":0,"output":"First prompt size tests caught every mutation.\n"},{"name":"bad","command":"\"$KOGEN_NODE\" features/steps/first-prompt-size-contract__steps.js bad","exit":1,"output":"Incomplete first prompt size tests let the corresponding mutations survive.\n"}]}
