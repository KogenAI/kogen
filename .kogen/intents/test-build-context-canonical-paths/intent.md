# Canonicalize Build context test fixture paths

Slug: test-build-context-canonical-paths
Model: not applicable — the change only corrects how test fixtures derive an expected path; it has no meaningful state
Acceptance:
- .kogen/intents/test-build-context-canonical-paths/acceptance.feature
- features/steps/test-build-context-canonical-paths__steps.js

The Build context tests in `cli/run_test.go` compare the exact diagnostic and exit code of `kogen intent build <slug> --context <file>` against a path derived from the fixture directory. `t.TempDir()` can return an aliased spelling of the directory (on macOS `/var/folders/...`, while `os.Getwd` after the chdir reports the same directory as `/private/var/folders/...`), so the expected line differs from the correct runtime line. The fix is limited to fixture construction in `cli/run_test.go`: the existing temporary directory or its actual working directory is resolved to its canonical filesystem path before the expected absolute path is derived, and the filename is appended afterwards so that a deliberately absent target still produces the correct error. The repository's existing test-only idiom for this (`filepath.EvalSymlinks`) is used where practical.

Unchanged: production code, the diagnostic text, exit code 2, the scope guards, the exact 262144 byte limit, provider behavior, the runtime environment and every other test. The tests `TestRunRefusesBeforeAnythingStarts`, `TestBuildContextRefusalNamesAbsolutePathWhenMissing`, `TestBuildContextRefusalSaysNotARegularFile`, `TestBuildContextRefusalStatesTheByteLimit`, `TestBuildContextRefusalSeparatesBlankFromInvalidUtf8` and `TestBuildContextAcceptsFileOfExactlyTheByteLimit` keep every control: missing, directory, blank, empty, invalid UTF-8, oversized and the positive case of exactly 262144 bytes, each still requiring exit 2 and the complete message with filename, cause and trailing newline. The only file to change is `cli/run_test.go`. A fix that accepts either spelling, strips the path, hard-codes /private, skips Darwin, or changes production output fails the control.

## Decisions
- Canonicalize the fixture directory by resolving symlinks of the existing temporary directory before deriving the expected path; append the filename afterwards; keep exact single-spelling comparison. (decision: D1, round 1) (constraint: no /private literal, no runtime.GOOS or skip, no either-spelling acceptance, no path stripping) (evidence: cli/run_test.go; cli/main.go; cli/executor_hook_test.go) (assumption: A local probe (not Kogen's record) showed the six tests fail with TMPDIR set to a symlinked parent on the unchanged tree and pass with a canonicalizing helper under both symlinked and real TMPDIR on macOS; Linux was not run.) (source: request)
- Only cli/run_test.go changes; production unchanged. (decision: D2, round 1) (evidence: cli/main.go; cli/run_test.go) (source: request)
- Acceptance runs the six existing tests under real, symlinked and ordinary TMPDIR and mutates production via go test -overlay to prove cause, exit code, byte boundary, path directory and spelling are still enforced. (decision: D3, round 1) (evidence: cli/run_test.go; cli/main.go) (assumption: Probe showed each mutation fails the intended tests with the corrected test file; the step file itself was not run end to end.) (source: request)
- Static textual rejection of /private, runtime.GOOS, darwin, t.Skip and loss of control literals approximates hard-coding and skipping. (decision: D4, round 1) (evidence: cli/run_test.go) (assumption: Textual approximation requested by the caller's named failure modes.) (source: request)
- Process requirements (native Build and Review, retained candidate untouched, configured Go check) are not behavior acceptance can observe. (decision: D5, round 1) (assumption: Not observable by acceptance.) (source: request)
- Resolve the existing temporary directory or its actual working directory before deriving the expected absolute path, and append the filename afterwards so a deliberately absent target still produces the correct error; use the repository's existing test-only path idiom where practical. A fix that accepts either spelling, strips the path, hard-codes /private, skips Darwin, or changes production output fails the control. (decision: D6, round 2) (evidence: cli/run_test.go; cli/main.go; cli/executor_hook_test.go) (revises: D1 because the earlier wording added constraints beyond the request's own words) (source: request)

## Source comparison
- Canonical fixture paths on the macOS aliased temporary root, exact message with exit 2 and trailing newline: addressed by scenarios "A real temporary directory", "A symlinked parent temporary directory" and "The ordinary temporary root of this platform".
- Preserved controls (missing, directory, blank, empty, invalid UTF-8, oversized, exactly 262144 bytes): addressed by the six tests passing in those scenarios and by "The byte boundary and every control case are kept".
- A changed cause, exit code or byte boundary still fails: addressed by the scenarios "A changed cause still fails", "A changed exit code still fails" and "A changed byte boundary still fails".
- A fix accepting either spelling, stripping the path, hard-coding /private, skipping Darwin or changing production output fails: addressed by "Production names the aliased spelling of the working directory", "Production names a directory that is not the working directory", "Fixture paths are derived, not hard-coded or skipped" and "Production code and the build stay unchanged outside the test file".
- Real directory, symlinked parent and normal Linux temporary directory with portable model-free coverage, platform results reported: addressed by the first three scenarios, which use no model and the step attaches the platform.
- Use a normal native Build and independent Review, keep the Go check, do not use the retained candidate, publish only the signed reviewed test fix: process requirements of the Build and Review, not executable behavior; recorded in D5.
- Omitted by request: any change to production code, messages, provider behavior or runtime environment.

## Tests
- The six Build context tests run against a canonical fixture path and still pass with TMPDIR set to a real directory, a symlinked parent and the platform's ordinary value: TestRunRefusesBeforeAnythingStarts, TestBuildContextRefusalNamesAbsolutePathWhenMissing, TestBuildContextRefusalSaysNotARegularFile, TestBuildContextRefusalStatesTheByteLimit, TestBuildContextRefusalSeparatesBlankFromInvalidUtf8 and TestBuildContextAcceptsFileOfExactlyTheByteLimit in cli/run_test.go, exercised by the acceptance scenarios (regression)
- A changed cause, exit code, byte boundary, path directory or path spelling in production makes the corresponding test fail: the mutation scenarios of the acceptance feature (scenario)
- The test file derives paths without platform literals or skips and keeps every control case, and production files stay unchanged: the static scenarios of the acceptance feature (scenario)

## Feasibility
- none
