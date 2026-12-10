# Report every failing check in make check

Slug: kogen-check-all-failures
Model: not applicable — a one-shot command runner with no state that evolves across steps
Acceptance:
- .kogen/intents/kogen-check-all-failures/acceptance.feature
- features/steps/kogen-check-all-failures__steps.js

This repository has no `Makefile` and no single check entry point. Add a `Makefile` whose `check` target runs, in order, every check command listed under `commands.checks` in `.kogen/project.yaml`, keeps going after a command fails, and then prints one summary. The owner sees every failing check in one run instead of only the first. Nothing existing is replaced or removed.

The runner is a script under `scripts/` that the `Makefile` calls; it adds no dependency (POSIX `sh` and tools already present on any machine that can run `sh test/suite.sh`). `make check` reads `.kogen/project.yaml` in the directory that holds the `Makefile`, so the runner can be exercised on its own command list in a temporary directory that holds a copy of the `Makefile`, `scripts/` and a `.kogen/project.yaml`.

Output contract of `make check`:
- Each command runs through `sh -c`, in the directory of the `Makefile`, with stdout and stderr captured together.
- For each failed command, its full captured output appears as soon as it finishes, preceded by the single line `== FAIL <command>`; the output ends on a line break so the next line starts cleanly.
- After the last command, one block: the line `check summary:` followed by exactly one line per command, in list order, either `PASS <command>` or `FAIL <command>`.
- The exit status is non-zero when any command failed and zero when all passed.

## Decisions
- The command list is read from the `commands.checks` entries of `.kogen/project.yaml` (the `run` value of each), not duplicated in the Makefile; the runner understands the YAML shape that file uses (plain, single-quoted with `''` escapes and double-quoted scalars). (evidence: .kogen/project.yaml) (source: request)
- `<command>` in `== FAIL`, `PASS` and `FAIL` lines is the `run` text of the check exactly as written in the configuration, after YAML unquoting. (assumption: the user confirms the command text, not the check `name`, is what the summary prints) (source: request)
- Passing commands print nothing above the summary; only failed commands show their output. (assumption: the user confirms passing output is not wanted) (source: request)
- The runner is `scripts/check.sh`, called from the `Makefile` `check` target as `sh scripts/check.sh`; it needs no execute bit. Acceptance drives it only through `make check` in a temporary copy, so the script name is not asserted. (evidence: test/suite.sh) (source: request)
- The acceptance for the all-pass case runs the repository's own `.kogen/project.yaml` check list in a temporary directory with inert stand-ins for `go`, `gofmt` and `test/suite.sh`, because the real checks include the full suite and cannot run within the acceptance step limit. (evidence: .kogen/project.yaml; test/suite.sh) (source: request)
- The command list is read from commands.checks run values of .kogen/project.yaml in the Makefile's directory; no duplicate list in the Makefile. (decision: D1, round 1) (constraint: runner understands plain, single-quoted ('' escape) and double-quoted scalars) (evidence: .kogen/project.yaml) (assumption: none) (source: request)
- PASS/FAIL/== FAIL lines print the run text of the check, not its name. (decision: D2, round 1) (assumption: User must confirm command text rather than check name is printed.) (source: request)
- Passing commands print nothing above the summary. (decision: D3, round 1) (assumption: User must confirm passing output is not wanted.) (source: request)
- Runner is scripts/check.sh called as sh scripts/check.sh from the Makefile; acceptance drives only make check in a temporary copy. (decision: D4, round 1) (evidence: test/suite.sh) (assumption: Probes ran in a scratch directory outside the checkout only; the real checkout was not modified.) (source: request)
- All-pass acceptance runs the repository's own check list in a temp dir with inert go, gofmt and test/suite.sh stand-ins because the real suite exceeds the 120 s step limit. (decision: D5, round 1) (evidence: .kogen/project.yaml; test/suite.sh) (assumption: The stand-ins are shaped to the current five checks; a check added later may need its own stand-in.) (source: request)

## Source comparison
- Build 1 (Makefile with `check` target running every command of `.kogen/project.yaml` in order, continuing after failures): addressed by the `Makefile` and the runner; all three scenarios run it.
- Build 2 (`check summary:` block, `PASS`/`FAIL` lines, `== FAIL <command>` with full output above the summary): addressed; scenarios "Two failures shown together" and "Later commands still run".
- Build 3 (exit non-zero iff any command failed): addressed; scenarios "All pass" and "Two failures shown together".
- Build 4 (runner under `scripts/` called from the Makefile, no new dependency): addressed by the design; acceptance runs a copy of both.
- Acceptance 1, 2, 3: the three scenarios "All pass", "Two failures shown together" and "Later commands still run".
- Check notes: acceptance uses temporary directories and does not run the repository's own tests; `.kogen/project.yaml` is not modified.

## Tests
- `make check` exits zero and lists every command of the repository's check list as PASS when all pass: scenario "All pass" (scenario)
- `make check` exits non-zero and lists every failed command as FAIL with its output under `== FAIL <command>` above the summary: scenario "Two failures shown together" (scenario)
- Commands after a failing command still run and appear in the summary: scenario "Later commands still run" (scenario)

## Feasibility
- none
