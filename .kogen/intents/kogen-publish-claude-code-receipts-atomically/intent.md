# Publish Claude Code receipts atomically

Slug: kogen-publish-claude-code-receipts-atomically
Model: not applicable — the change is one file replacement with no state machine
Acceptance:
- .kogen/intents/kogen-publish-claude-code-receipts-atomically/acceptance.feature
- features/steps/kogen-publish-claude-code-receipts-atomically__steps.js

The Claude Code receipt (`claude_code_version`, `claude_code_source`) that `stampClaudeCode` adds to the result.json of every Build attempt is published by an atomic replacement of result.json, and a failed publication is surfaced instead of discarded. The old behavior rewrote result.json in place with `os.WriteFile` and ignored its error, so a failed stamp could leave a truncated result that later readers cannot decode. That in-place write is removed. Nothing else about the receipt changes: which attempts are stamped, the two fields and their values, and the fact that a Build whose builder is not Claude Code has no receipt.

Interface: `stampClaudeCode(project string, before map[string]time.Time) error` in `cli/receipt.go`. It returns nil when every receipt was published (or none was due). Each failed publication contributes an error whose text contains the word `receipt` and the path of the result.json it could not replace; several failures are joined into one error. The caller in `cli/engine.go` prints a non-nil error to stderr as `kogen: <error>`; the Build's exit code is unchanged by it.

## Decisions
- The completed receipt is published by writing the full new content to a temporary file in the same folder as result.json and renaming it over result.json; the preexisting result.json is replaced only by that rename. (decision: D1, round 1) (constraint: no write to result.json in place) (evidence: cli/receipt.go; cli/result.go; cli/credential_states.go) (source: request)
- A failed publication leaves the preexisting result.json readable and byte for byte as it was, and leaves no temporary file in its folder. (decision: D2, round 1) (constraint: the preexisting result.json is never truncated or partially written) (evidence: cli/receipt.go) (source: request)
- A failed publication is returned by `stampClaudeCode` as an error naming the receipt write and the result.json path, not discarded; the engine prints it to stderr and keeps the exit code. (decision: D3, round 1) (constraint: publication errors are never discarded) (evidence: cli/receipt.go; cli/engine.go) (assumption: confirm that a failed receipt stamp is reported on stderr without changing the Build's exit code, since the Build has already landed) (source: request)
- A successful publication keeps the permission bits of the preexisting result.json, as the in-place write did. (decision: D4, round 1) (evidence: cli/receipt.go) (source: request)
- Read, decode and encode failures of a result.json keep their present behavior (that file is skipped); only publication is surfaced. (decision: D5, round 1) (evidence: cli/receipt.go) (assumption: confirm only the publication failure, not unreadable or undecodable result files, must be surfaced) (source: request)
- Acceptance injects the failure with a 512-byte file-size limit on a throwaway driver process, so the stamped content is larger than the limit and the preexisting 500-byte file is smaller; this fails the old in-place write after truncating, and fails an atomic write without touching result.json. The driver is added only by a Go build overlay and is not part of the product. (decision: D6, round 1) (evidence: cli/receipt.go) (source: request)
- "Existing checks" runs the configured `format`, `compile` and `no-home-paths` checks of `.kogen/project.yaml` as written; the `suite` check is run by Kogen's own verification. (decision: D7, round 1) (evidence: .kogen/project.yaml) (source: request)

## Source comparison
- Request Build 1 (atomic publication, surfaced failure): addressed by D1-D3; `cli/receipt.go` and `cli/engine.go`.
- Request Acceptance 1 "Atomic receipt": addressed by the scenario of that name in acceptance.feature.
- Request Acceptance 2 "Existing checks": addressed by the scenario of that name in acceptance.feature.
- Superseded: the in-place `os.WriteFile` with a discarded error at `cli/receipt.go:59`; removed, no fallback to it.

## Tests
- A failed publication leaves the preexisting result.json readable and unchanged, with no temporary file, and returns a receipt-write error naming the file: the "Atomic receipt" scenario through a throwaway driver calling `stampClaudeCode` (scenario)
- A successful publication keeps the original fields and adds the two receipt fields: the "Atomic receipt" scenario, second half (scenario)
- The configured checks still pass: the "Existing checks" scenario (existing)

## Feasibility
- none
