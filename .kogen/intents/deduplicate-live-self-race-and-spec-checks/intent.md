# Deduplicate live self race and spec checks

Slug: deduplicate-live-self-race-and-spec-checks
Model: not applicable — this removes two duplicate shell commands from one test helper; it has no lifecycle or state.
Acceptance:
- .kogen/intents/deduplicate-live-self-race-and-spec-checks/acceptance.feature
- features/steps/deduplicate-live-self-race-and-spec-checks__steps.js

The live self journey (test/live/projects/kogen.sh) runs `verify_without_kogen()` on the landed self checkout, and then test/live/self-build-check.sh runs the complete test/suite.sh on that same checkout in an isolated HOME. The suite already runs `go test -race` and the spec check, so the helper repeats both. This change removes that repeat so the race and spec proof runs once in the external qualification of the self-built tree.

Change only `verify_without_kogen()` in test/live/projects/kogen.sh, plus this Intent's evidence. After the change the helper runs the existing Cucumber invocation on the self Intent's acceptance feature and then standalone `go vet ./...` in `cli`, and nothing else: no `go test -race ./...` and no `sh check.sh`. Either failure stops the helper with a nonzero status. test/suite.sh, test/live/self-build-check.sh, the installed provider-list behavior check, the source archive deterministic checks, native Build checks, the example journey, platform proof names and publisher rules stay as they are.

Ordering and custody (claimant workflow, not changed here): the staged signed Kogen release `v0.1.0-dev.30c0e523` must be published and its public tag and assets verified before this item is claimed or started. The existing publisher requires canonical GitHub `main` to match staged source `30c0e523`; that source and its existing Linux and Darwin receipts stay in custody through publication.

## Decisions
- Remove only the `go test -race ./...` and `sh check.sh` invocations from the `verify_without_kogen()` chain; keep the Cucumber command byte for byte and `(cd cli && go vet ./...)`, chained with `&&` so a failure stops the helper. (evidence: test/live/projects/kogen.sh; test/live/checked.sh) (source: request)
- Race and spec proof is owned once, by the complete test/suite.sh that self-build-check.sh runs on the same landed checkout in an isolated HOME; neither file changes. (evidence: test/suite.sh; test/live/self-build-check.sh) (source: request)
- Acceptance sources the real helper and runs it from a disposable project holding only recording stand-ins for cucumber-js, `go` and spec/check.sh, then observes the commands and working directories, and reads the suite layers statically. No model, account or release is used. (evidence: test/live/projects/kogen.sh; test/suite.sh; test/live/self-build-check.sh; features/steps/fix-self-fixture-steps-dir__configure.js) (source: request)
- The race and spec commands are not made a setting; they are simply removed. (assumption: none beyond the request) (source: request)
- Remove only the go test -race and sh check.sh invocations from verify_without_kogen(); keep the Cucumber command and standalone go vet chained with && so failures stop the helper. (decision: D1, round 1) (constraint: No change to test/suite.sh or test/live/self-build-check.sh) (evidence: test/live/projects/kogen.sh; test/live/checked.sh) (assumption: The correct and wrong overlays were run in a scratch copy outside the checkout (correct passes 5/5 scenarios; each wrong overlay fails its named scenario); Kogen's own readiness has not yet run.) (source: request)
- The race and spec proof is owned once by the full test/suite.sh that self-build-check.sh runs on the same landed checkout in an isolated HOME. (decision: D2, round 1) (evidence: test/suite.sh; test/live/self-build-check.sh) (source: request)
- Acceptance sources the real helper and runs it in a disposable project with recording stand-ins for cucumber-js, go and spec/check.sh; suite coverage is read statically from test/suite.sh and self-build-check.sh. (decision: D3, round 1) (evidence: test/live/projects/kogen.sh; test/suite.sh; test/live/self-build-check.sh; features/steps/fix-self-fixture-steps-dir__configure.js) (assumption: Static suite check depends on current layer source text.) (source: request)
- No setting or option; the two commands are removed outright. (decision: D4, round 1) (assumption: none beyond the request) (source: request)

## Source comparison
- Addressed: duplicate post-Build `go test -race ./...` and `sh check.sh` in `verify_without_kogen()` (test/live/projects/kogen.sh) are removed; Cucumber and standalone `go vet ./...` are kept.
- Addressed: the repack suite still covers both, proven by reading the go layer (`test -race ... ./...` in cli) and spec layer (`sh check.sh` in spec) of test/suite.sh and the isolated-HOME suite run in test/live/self-build-check.sh.
- Unchanged and omitted from local evidence: the signed qualifier, the live self journey's landed-commit recording and post-uninstall HEAD check, release publication and the requirement that canonical GitHub `main` match staged source `30c0e523`, Linux and Darwin receipts; these need the real signed release and live run and are not waived.

## Tests
- The helper runs Cucumber on the self Intent feature, then standalone vet in cli, and no race or spec command: helper fixture scenarios "Cucumber and standalone vet pass" and "The helper runs no race or spec command" (scenario)
- Cucumber or vet failure still stops the helper: scenarios "A failing Cucumber run stops the helper" and "A failing standalone vet stops the helper" (scenario)
- The repack suite still covers Go race and the spec check on the landed checkout: scenario "The repack suite on the landed checkout still owns race and spec" (scenario)
- Existing live helper regression for verify_project: test/live/check-verify.sh (existing)

## Feasibility
- none
