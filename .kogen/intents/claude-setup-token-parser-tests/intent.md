# Add Claude setup token parser tests

Slug: claude-setup-token-parser-tests
Model: not applicable — this adds table cases to an existing pure-function test; there is no new state or transition
Acceptance:
- .kogen/intents/claude-setup-token-parser-tests/acceptance.feature
- features/steps/claude-setup-token-parser-tests__steps.js

Add four cases to the existing `TestParseSetupToken` table in `cli/internal/claudecode/setup_token_test.go`. `cli/internal/claudecode/setup_token.go` is read for the marker text (`Your OAuth token`), the terminal-escape form and the token pattern (ASCII letters, digits, `-` and `_`) and is not edited. The three existing cases (`trimmed token`, `missing marker`, `missing token`) stay unchanged. Nothing is replaced or removed. Out of scope: runtime installation, credential storage and the accepted token alphabet.

The four new cases, each a subtest of the table:
- a token wrapped over several lines and containing terminal escapes is joined into one token with the escapes removed;
- output after a blank line that follows the token is not appended to the token;
- output from the line starting with `Store this token securely` on is not appended to the token;
- a token containing a character outside the token pattern gives an empty result.

## Decisions
- The cases go into the existing `TestParseSetupToken` table and are asserted through `parseSetupToken(screen)` returning the expected string, as the existing cases do. (evidence: cli/internal/claudecode/setup_token_test.go; cli/internal/claudecode/setup_token.go) (source: request)
- Acceptance is one scenario with one step that runs `go test ./internal/claudecode -run TestParseSetupToken -vet=off -v` once from `cli`, with no race detector and no other tests, and judges only that command's verbose output: exit 0, no failed or skipped subtest, and exactly seven passing subtests of `TestParseSetupToken`, the three existing names plus four more. The new subtest names are not asserted because the Build chooses them. Git is not consulted. (evidence: cli/internal/claudecode/setup_token_test.go; .kogen/project.yaml) (source: request)
- No wrong-implementation controls are supplied: the request limits acceptance to a single go test run and forbids controls that run the tests again, so controls.json is deferred. (assumption: the Build, not Kogen's control runs, shows that the four cases fail on the wrong parsers named in the request) (source: request)

## Source comparison
- Addressed: evidence ev-687cfaf3 gap — `parseSetupToken` joining wrapped lines, stopping at a blank line, stopping at the `Store this token securely` line and rejecting disallowed characters is untested; the four cases above cover it. (evidence: cli/internal/claudecode/setup_token.go)
- Addressed: the single-run time budget and the "no file paths in step text" and "judge only by go test output" notes are followed by the one scenario and step.
- Addressed: out-of-scope items (runtime installation, credential storage, token alphabet) are not touched.

## Tests
- A wrapped token with terminal escapes is joined into one token: new `TestParseSetupToken` table case (unit)
- Output after a blank line following the token is not appended: new `TestParseSetupToken` table case (unit)
- Output from the `Store this token securely` line on is not appended: new `TestParseSetupToken` table case (unit)
- A token with a disallowed character gives an empty result: new `TestParseSetupToken` table case (unit)
- The three existing cases keep passing: existing `TestParseSetupToken` cases (existing)

## Feasibility
- A real run of `GOFLAGS=-trimpath go test ./internal/claudecode -run TestParseSetupToken -vet=off -v` from `cli` on the unchanged tree printed `=== RUN` lines, then `--- PASS: TestParseSetupToken (0.00s)` followed by indented `    --- PASS: TestParseSetupToken/<name_with_underscores> (0.00s)` lines for `trimmed_token`, `missing_marker` and `missing_token`, then `PASS` and `ok  \tkogen/internal/claudecode`; the step's parser was written from that output (observed in this shaping session; not a Kogen-recorded probe).
- none
