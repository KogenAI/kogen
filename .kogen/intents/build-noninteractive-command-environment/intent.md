# Give Build commands a noninteractive environment

Slug: build-noninteractive-command-environment
Model: not applicable — the change is a pure transformation of the environment list handed to the Build's command session, with no state
Acceptance:
- .kogen/intents/build-noninteractive-command-environment/acceptance.feature
- features/steps/build-noninteractive-command-environment__steps.js

The commands a native Build runs, the configured checks and the builder's shell tool, inherit the environment Kogen was started in. A parent that exports FORCE_COLOR, NO_COLOR, NPM_CONFIG_PROGRESS or npm_config_progress therefore changes their output and can break them (the observed Studio failure). This change gives `kogen intent build`, `kogen intent resume` and `kogen intent resume-corrected` one explicit, documented noninteractive default for exactly those four variables: FORCE_COLOR is removed, NO_COLOR is 1, and NPM_CONFIG_PROGRESS and npm_config_progress are false. The default is applied once, to the session the Build is assembled with in the Kogen CLI, so the checks and the shell tool, which both run on that session, get the same values on a normal Build and on a resume. The inherited environment is otherwise unchanged. A command that sets one of these variables itself keeps its own value. The checks, their exit status and raw output, the Verify gate and the commit safeguards are untouched. Mix and Hex paths, provider authentication, Studio scheduling and generic environment isolation are outside this change. Nothing is removed or replaced besides the pass-through of these four variables.

## Decisions
- The documented default is: FORCE_COLOR removed from the environment, NO_COLOR=1, NPM_CONFIG_PROGRESS=false and npm_config_progress=false, whatever the parent sets. Removing FORCE_COLOR (rather than setting it to 0) avoids Node's conflict warning between FORCE_COLOR and NO_COLOR. (evidence: cli/engine.go) (assumption: the user confirms this exact value set as the noninteractive default) (source: request)
- The policy is applied in the Kogen CLI assembly: `runEngine` rewrites the Env of the one session it creates, only for the build, resume and resume-corrected commands, and the Build's checks and builder shell tool run on that session. The general runner in cli/third_party/kogen-loop (protected) is not edited. (evidence: cli/engine.go; cli/third_party/kogen-loop/sys/sys.go; cli/third_party/kogen-loop/tools/tools.go) (source: request)
- Deliberate settings inside a project command are preserved: the policy only changes the inherited base environment, so an assignment in the command itself (for example `FORCE_COLOR=2 cmd`) and any per-command Env entry the runner appends later still win. Everything else in the inherited environment, including PATH and unrelated variables, is passed through unchanged. (decision: D3, round 1) (evidence: cli/third_party/kogen-loop/sys/sys.go) (source: request)
- The policy is documented in docs/configuration.md in a section on the command environment of a Build. (decision: D4, round 1) (evidence: docs/configuration.md) (source: request)
- No setting, flag or environment variable controls the policy; it is one fixed default. (decision: D5, round 1) (source: request)
- Acceptance drives the installed Kogen binary through the existing model-free fixture helpers with a scripted local provider: a normal Build, a Build that stops and is resumed, and a failing check. The general runner's per-command Env behavior is not changed and keeps its existing tests. (decision: D6, round 1) (evidence: features/steps/go_driver_support.js; cli/consumes/kogen-loop/sys_run_test.go) (source: request)
- The documented default is: FORCE_COLOR removed, NO_COLOR=1, NPM_CONFIG_PROGRESS=false and npm_config_progress=false, for build, resume and resume-corrected. (decision: D1, round 1) (evidence: cli/engine.go) (assumption: Exact value set is a shaping choice; the caller did not name values.) (source: request)
- Apply the policy in runEngine to the one session's Env, not in the protected kogen-loop runner. (decision: D2, round 1) (evidence: cli/engine.go; cli/third_party/kogen-loop/sys/sys.go; cli/third_party/kogen-loop/tools/tools.go) (assumption: Read-only inspection of the Build and Verify components (module cache, not tracked) showed they use the session passed from runEngine; not proven by a run. Whether the checks' clean-copy run inherits the session Env is confirmed only by Kogen readiness.) (source: request)

## Source comparison
- addressed: configured checks and the builder shell tool get the same noninteractive default for FORCE_COLOR, NO_COLOR, NPM_CONFIG_PROGRESS and npm_config_progress; source request; scenario "A normal Build gives the check and the shell tool the noninteractive defaults".
- addressed: supported Build resume gets the same default through the same boundary; source request; scenario "A resumed Build gives its shell tool and checks the same defaults".
- addressed: PATH resolution of a test executable, an unrelated caller sentinel and explicit in-command settings are preserved; source request; the same two scenarios.
- addressed: a check that fails for a real reason stays failed, nothing commits and its output is retained unchanged; source request; scenario "A check that fails for a real reason stays failed with its output".
- addressed: one explicit documented policy; source request; scenario "The policy is documented".
- omitted: Mix and Hex paths, provider authentication, Studio scheduling, generic environment isolation, workspace deployment and component version upgrades; source request, explicitly out of scope.

## Tests
- The Build's checks and builder shell tool get the documented default on a normal Build: acceptance scenario with a scripted provider and the installed binary (scenario)
- The same default applies after a supported resume: acceptance scenario that stops a Build after its shell command and resumes it (scenario)
- PATH, an unrelated caller variable and explicit in-command settings survive: assertions of the same scenarios (scenario)
- A real check failure stays failed with its output and no commit: acceptance scenario with a failing check (scenario)
- The policy is documented: acceptance check of docs/configuration.md (scenario)
- The environment transformation itself: a table test of the function that applies the default, covering each of the four variables present, absent and mixed with unrelated entries (unit)
- The general runner still honors explicit per-command Env entries: the existing sys.Options Env tests in cli/consumes/kogen-loop (existing)

## Feasibility
- none
