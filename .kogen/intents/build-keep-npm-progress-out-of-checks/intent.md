# Stop setting npm progress in Build commands

Slug: build-keep-npm-progress-out-of-checks
Model: not applicable — this changes which inherited environment entries pass through, not the Build lifecycle.
Acceptance:
- .kogen/intents/build-keep-npm-progress-out-of-checks/acceptance.feature
- features/steps/build-keep-npm-progress-out-of-checks__env.js
- features/steps/build-keep-npm-progress-out-of-checks__driver/compare.cjs

A non-npm check must not acquire npm settings merely by running inside Kogen. Remove both npm progress keys from the shared CLI constructor's filter and its appended defaults. Neither key is removed, inserted, normalized nor copied to the other spelling. Update “The command environment of a Build” in docs/configuration.md and the constructor comment to distinguish inherited settings from fixed color defaults.

## Decisions
- Leave both npm progress keys to the caller and to explicit command assignments on native Build and its existing resume routes. (decision: D1, round 1) (evidence: cli/build_env.go; cli/engine.go; docs/configuration.md) (source: request)
- Keep existing FORCE_COLOR and NO_COLOR handling and all other command, working-directory, and installed-tool behavior. (decision: D2, round 1) (evidence: cli/build_env_test.go; cli/engine.go; cli/consumes/kogen-verification/tools_test.go) (source: request)
- Keep this a CLI fix with no new flag, profile or host change, and no Studio source, browser acquisition security check, or npm installer change. (decision: D3, round 1) (evidence: cli/build_env.go) (source: request)

## Source comparison
- Addressed: the request reports Studio native Build 524b4ece on signed Studio main 2c06eae failed its baseline mix test before its retained browser fixture could reach the installer or lock-race control. Signed Kogen main 5b2f288e retained the setter. The feature reproduces the relevant boundary with a non-npm baseline subprocess in a real native Build; it does not claim to rerun Studio.
- Superseded: the two forced false values in cli/build_env.go, their TestNoninteractiveBuildEnv expectations, and the four-variable policy in docs/configuration.md. D1 and the feature table cover absence, inheritance and assignment precedence separately for NPM_CONFIG_PROGRESS and npm_config_progress. The change applies to configured setup, fixers, checks and builder shell commands via the existing common environment on `kogen intent build`, `kogen intent resume` and `kogen intent resume-corrected`.
- Addressed: D2 retains removal of FORCE_COLOR, NO_COLOR=1, unchanged PATH and the order and values of unrelated entries; an assignment inside a command still wins. D3 excludes project-specific workarounds. No requested outcome is omitted.

## Tests
- An empty caller acquires neither key and either spelling passes through independently: extend the existing TestNoninteractiveBuildEnv in cli/build_env_test.go, including its nil and mixed-input rows; the old unconditional injection must fail the updated test (regression)
- Color defaults and unrelated entries remain unchanged: retain TestNoninteractiveBuildEnv assertions for absent, present and duplicate color entries, PATH, sentinel and ordering (unit)
- A non-npm baseline check and native builder shell observe absence, and resumed children observe caller values unless a command overrides them: run the acceptance scenario through the candidate CLI with the existing local scripted-provider and approved Git project fixture (scenario)
- Verification still uses installed tools: retain the installed CLI baseline tests in cli/buildprogram/baseline_installed_test.go, install-path tests in cli/consumes/kogen-verification/tools_test.go and configured checks (existing)
- Documentation distinguishes the two caller-owned keys from the two fixed color rules on Build and resume: review the updated command environment section against D1 and D2 (existing)

## Feasibility
- The probe of the existing local fixture reached the baseline check, first shell and resumed shell. A configured check must be part of the approved fixture baseline; changing configuration after approval without obtaining a new approval was refused. The scenario approves the final private fixture and resumes the run ID observed on disk. A scripted HTTP 400 ends each invocation with exit 4; the pass condition is child observations, not the refusal. No real provider, browser acquisition or npm install is needed. The candidate CLI is compiled from cli/go.mod (Go 1.27.2); the fixture uses Git, sh and the Node/Cucumber/Quint paths supplied by the acceptance runner.
- evidence: {"id":"child-environment","kind":"observer","inputs":["features/steps/build-keep-npm-progress-out-of-checks__driver/compare.cjs"],"observers":["features/steps/build-keep-npm-progress-out-of-checks__driver/compare.cjs"],"checks":[{"name":"good","command":"node features/steps/build-keep-npm-progress-out-of-checks__driver/compare.cjs good","exit":0,"output":"matched child environments\n"},{"name":"bad","command":"node features/steps/build-keep-npm-progress-out-of-checks__driver/compare.cjs bad","exit":1,"output":"child environment mismatch\n"}]}
