# Add opt-in messages-compatible login

Slug: login-messages-compatible
Model: not applicable — the change wires an existing provider route into a login command, a list line and documentation; it has no state machine of its own
Acceptance:
- .kogen/intents/login-messages-compatible/acceptance.feature
- features/steps/login-messages-compatible__steps.js
- features/steps/login-messages-compatible__driver/main.go
- features/steps/login-messages-compatible__driver/go.mod

`kogen provider login messages-compatible` becomes a supported opt-in login for the experimental streamed Messages adapter that the vendored loop already ships as `messages-compatible` (an explicit streamed Messages wire sent only to the role's `base_url`, no profile qualifies it). It reads the base URL on line 1 and the key on line 2, the way `openai-compatible` does, and saves a credential of its own bound to the origin of that base URL. It never reuses or overwrites the `openai-compatible` or `anthropic` credential, the credential file stays outside the repository and the key is never printed. `kogen provider list` shows `messages-compatible` with its own login state and the label `(experimental)` once a login is saved. A role in `.kogen/models.yaml` with `provider: messages-compatible` fails without a saved login with a message that names `kogen provider login messages-compatible`.

`docs/providers.md` and `docs/configuration.md` document the experimental login and configuration, make no role-qualification claim and use a clearly labeled configurable example host (no QwenCloud endpoint is documented for this route because none is verified for an intended account and region); `cli/providers_guide_test.go` stops forbidding the mention and instead asserts the experimental documentation and that every role is not qualified. `messages-compatible` stays out of every default lineup and out of `kogen init` choices. No existing provider changes.

## Decisions
- Accept `messages-compatible` in `kogen provider login <provider>` by adding it to `loginProviders`; it takes the same two input lines as `openai-compatible` and calls `LoginWithBaseURL` under its own provider name, so the loop saves `messages-compatible.json` bound to the HTTPS origin of the base URL. (decision: D1, round 1) (evidence: cli/main.go; cli/native.go; cli/third_party/kogen-loop/provider/login.go) (source: request)
- The messages-compatible login never reuses or overwrites the openai-compatible or anthropic credential: each provider saves under its own file, and logging in to one leaves the other's key unchanged. (decision: D2, round 1) (evidence: cli/third_party/kogen-loop/provider/origin.go; cli/third_party/kogen-loop/docs/contract/loop-v1.md) (source: request)
- The credential file stays outside the repository and the key is never printed: login output and `kogen provider list` contain no key, and the saved file lives under the home directory. (decision: D3, round 1) (evidence: cli/native.go) (source: request)
- `kogen provider list` ends the messages-compatible status line with `(experimental)`, and the line exists only once a login is saved, as the loop's status already omits a provider with no saved key; with no login the list output is unchanged, so the exact `kogen provider list` expectations of the specification stay valid. (decision: D4, round 1) (evidence: cli/native.go; cli/third_party/kogen-loop/provider/creds.go; spec/features/08-chatgpt.feature) (source: request)
- A role with `provider: messages-compatible` and no saved login fails naming `kogen provider login messages-compatible`; the loop's own refusal already names it, there is no fallback to another provider. (decision: D5, round 1) (evidence: cli/readiness/readiness.go; cli/third_party/kogen-loop/provider/origin.go) (assumption: kogen-coordinator's project config, a module outside this repository, already accepts messages-compatible with base_url, model and effort; this was read in the module cache and not run through a models.yaml) (source: request)
- Leave the unknown-provider message, the provider overview page and the shell completion list unchanged, because they are hand-kept copies mirrored byte for byte in spec/prose/09-cli-and-process.md, spec/features/09-cli-and-process.feature and test/acceptance/support/handlers.js; only the `provider login` command help in cli/help.go names the opt-in provider. (decision: D6, round 1) (evidence: cli/help_pages_spec_test.go; cli/parse_test.go; spec/features/09-cli-and-process.feature; cli/help.go) (source: request)
- Keep the guided login's Advanced setup offering Chat Completions only: `endpointChoices` returns just Chat Completions, which removes the conditional that offered Messages once the login existed, so `TestGuidedAdvancedOffersOnlyChatCompletions` stays unchanged and passes. (decision: D7, round 1) (evidence: cli/login_guided.go; cli/login_guided_test.go) (source: request)
- The experimental Messages-compatible documentation is one new section and one new table row in docs/providers.md with every role `not qualified`, plus lineup notes in docs/configuration.md; the example host is a labeled placeholder `https://messages.example.com`. (decision: D8, round 1) (evidence: docs/providers.md; docs/configuration.md; cli/providers_guide_test.go) (source: request)
- Acceptance serves local HTTPS fixtures with an embedded self-signed certificate because the loop sends a messages-compatible key only to a saved HTTPS origin; the login runs through the built kogen binary and the role runs through a small Go driver built on the same provider layer (`Client.Respond`) with the fixture certificate as its only root. (decision: D9, round 1) (evidence: cli/third_party/kogen-loop/provider/origin.go; test/migration/drivers/claude-api-key/main.go) (assumption: the role is exercised through the provider layer, not through a full `kogen intent build`, which needs the packaged runtime; the fixture certificate is valid from 2026-12-05 for 100 years) (source: request)

## Source comparison
- Login `kogen provider login messages-compatible` (base URL line 1, key line 2, separate origin-bound credential): addressed by scenarios 1 and 2 and the main.go and native.go edits.
- models.yaml role accepts messages-compatible with base_url, model and effort; no login fails naming the command: addressed by scenarios 1 and 3 through the provider layer; role validation itself is already present in the consumed coordinator and is not edited here.
- `kogen provider list` line with its own state and `experimental`, no key in any output: addressed by scenario 4.
- Update cli/providers_guide_test.go (the mention assertion at line 159 on the reviewed base), docs/configuration.md and docs/providers.md; no qualification claim; QwenCloud endpoint only if verified, otherwise a labeled configurable example: addressed with the labeled example host; no QwenCloud endpoint is documented for this route.
- Wrong-implementation requirements 1 (wrong path or not streamed) and 3 (silent fallback) concern vendored loop code, which is a protected path; the controls cover the shared credential, wrong-origin binding, missing label and printed key, and the scenarios assert the path, `stream` true and the absence of any other request.
- Constraint no change to existing providers; preserve currently working routes; messages-compatible out of default lineups and init: addressed by leaving them untouched and by the scenario that runs an existing openai-compatible login, role and list line on the unchanged tree.

## Tests
- messages-compatible login saves an origin-bound credential and the role completes a streamed tool round-trip at the Messages path with the key: scenario 1 of acceptance.feature (scenario)
- the messages-compatible and openai-compatible logins are separate credentials, each role using its own key: scenario 2 of acceptance.feature (scenario)
- a messages-compatible role without a saved login fails naming the login command and falls back to nothing: scenario 3 of acceptance.feature (scenario)
- provider list shows an experimental messages-compatible login line and never prints the key: scenario 4 of acceptance.feature (scenario)
- an existing openai-compatible login, its role run and its unlabeled list line keep working: scenario 5 of acceptance.feature (scenario)
- the documentation allows the experimental login and makes no role-qualification claim: TestProvidersGuideKeepsTheQwenCloudFacts in cli/providers_guide_test.go (regression)
- existing providers, the guided Advanced menu and the unknown-provider message keep working: TestGuidedAdvancedOffersOnlyChatCompletions and the parse tests of cli (existing)

## Feasibility
- none
