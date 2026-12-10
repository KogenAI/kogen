# Derive valid short Intent slugs

Slug: kogen-derive-valid-slug-instead-of-refusing
Model: .kogen/intents/kogen-derive-valid-slug-instead-of-refusing/model.qnt invariants=Unique,ContinuationIdentity seed=17 samples=100 steps=20
Acceptance:
- .kogen/intents/kogen-derive-valid-slug-instead-of-refusing/acceptance.feature
- features/steps/kogen-derive-valid-slug-instead-of-refusing__steps.js
- features/steps/kogen-derive-valid-slug-instead-of-refusing__driver/fixture.cjs

Accept arbitrarily long lowercase kebab-case caller slugs by deterministically deriving a valid short internal identity, rather than refusing them at the old 48-character input cap. Preserve lookup by the original input throughout Shape, approval, recheck and Build. Use the settled identity for the Intent directory, step ownership and Kogen-Intent: commit trailer, and report the original-to-settled relationship to the caller. Keep valid existing short identities unchanged. This replaces length-only rejection, not malformed-input rejection or approval, protection and verification gates.

## Decisions
- Choose the request's deterministic-shortening alternative; keep the existing 48-character internal format for the pinned components, with a comment explaining that reason next to its constant. Long caller inputs have no arbitrary application length cap. (decision: D1, round 1) (evidence: cli/main.go; cli/go.mod) (source: request)
- Keep shortened identities unique within the project and stable when the same original input is used again; never silently select a different Intent on continuation. Report the settled slug when a caller uses the original slug. (decision: D2, round 1) (evidence: cli/main.go) (source: request)
- A slug that is not lowercase letters, digits and single dashes still fails, listing every problem found in one pass, naming offending characters or positions and showing a corrected suggestion; do not auto-accept that suggestion. Retain the existing minimum length of three characters. (decision: D3, round 1) (evidence: cli/main.go; cli/run_test.go) (source: request)
- The same slug rule applies identically in shape, approve, recheck, build, resume and recover. Preserve the existing Build-ID interfaces for resume and recover: continue or recover the recorded settled Intent identity rather than adding a slug argument. (decision: D4, round 1) (evidence: cli/main.go) (source: request)
- Exercise lifecycle behavior with the real compiled CLI, isolated Git repositories and the existing loopback provider seam, without live credentials or provider calls. The fixture's model replies qualify command plumbing, not model intelligence. (decision: D5, round 1) (evidence: cli/main.go; .kogen/project.yaml) (source: request)

## Source comparison
- superseded: the Background diagnostic `intent/invalid_slug: Slug must be 3 to 48 characters and use lowercase letters, digits and dashes.` no longer describes valid long caller inputs; D1 accepts them and D3 supplies detailed malformed-input diagnostics instead.
- addressed: Request Background's `kogen intent shape|approve|recheck|build` 48-character refusal and supplied coordinator slug are replaced by deterministic shortening in Decisions D1–D2 and the publishing scenarios; the historical 81/81 failures on 10 Dec 2026 are context, not a claim that the fixture reenacts the Factory hosts.
- addressed: Request Build's invalid uppercase, underscore and double-dash input remains a single CLI refusal with all problems and a suggestion, in D3 and Report every malformed slug problem.
- addressed: Request Build's shared identity across shape, approve, recheck, build, resume and recover is covered by D2/D4, lifecycle scenarios and the model. The existing resume/recover Build-ID syntax is preserved, not superseded with invented slug arguments.
- addressed: Request Build's Kogen-Intent: trailer, .kogen/intents/ directory and reporting by original slug are observed through published files, CLI output, recheck and Git history. Distinct long common-prefix inputs are exercised in Land and resume using the original long slug.
- addressed: Request Acceptance's 69-character input, end-to-end approval/build and configured .kogen/project.yaml checks remain required. Existing checks are not replaced by fixture acceptance.
- omitted: no requested behavior is deliberately omitted; accepting long slugs verbatim is the unchosen alternative explicitly allowed by Request Build, not a compatibility route to retain.

## Tests
- deterministic valid shortening and malformed validation: add focused callable unit tests for the transformation, former boundary and adjacent valid lengths, stability and all diagnostics (unit)
- formerly refused long slugs: run Publish the supplied formerly refused slug through the compiled CLI (regression)
- complete invalid-input diagnostics: run Report every malformed slug problem and assert no provider call or published Intent (scenario)
- project identity uniqueness and repeat lookup: run Land and resume using the original long slug against one local Git repository (integration)
- original-slug approval, recheck, Build, trailer and resume: run Land and resume using the original long slug (scenario)
- recovery of a stopped Build: run Land and resume using the original long slug with the recorded Build ID (scenario)
- unchanged project quality gates: retain format, compile, test, no-home-paths and suite in .kogen/project.yaml (existing)

Update the invalid-slug expectation in cli/run_test.go:TestRunRefusesBeforeAnythingStarts for the richer diagnostic; keep its useful refusal-before-start coverage. Replace the length-only refusal branch in cli/main.go:prepare with shared settlement. Do not retain a fallback that refuses valid long caller inputs. (evidence: cli/run_test.go; cli/main.go)

## Feasibility
- The authoritative documentation discovery attempt for the pinned shaping API returned unsupported, with no source URL or body; it establishes no external support. Repository interfaces and actual local CLI execution are the evidence here.
- evidence: {"id":"cli-observer","kind":"observer","inputs":["features/steps/kogen-derive-valid-slug-instead-of-refusing__driver/fixture.cjs"],"observers":["features/steps/kogen-derive-valid-slug-instead-of-refusing__driver/fixture.cjs"],"checks":[{"name":"good","command":"\"$KOGEN_NODE\" features/steps/kogen-derive-valid-slug-instead-of-refusing__driver/fixture.cjs good","exit":0,"output":"slug observer accepted\n"},{"name":"bad","command":"\"$KOGEN_NODE\" features/steps/kogen-derive-valid-slug-instead-of-refusing__driver/fixture.cjs bad","exit":1,"output":"slug observer rejected\n"}]}
