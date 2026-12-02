# Assert the installed Shape control output

Slug: adopt-review-recovery-component
Model: not applicable — only a stdout expectation changes; there is no new state transition
Acceptance:
- .kogen/intents/adopt-review-recovery-component/acceptance.feature
- features/steps/adopt-review-recovery-component__installed.js

Studio request 7d45b82a-382d-4660-9bfb-b92d6ceee888 revision 4 targets private baseline b523b22619217adc7476d2bc995c0f64c3c834a4. The approved component pins are already committed. Shaping at 48d7b09ec23a3f656eb7c78961995ee0ccec44e6 intentionally reports the control result. Update the fixture, not the component.

## Decisions
- Make exactly one product edit in spec/features/02-shaping.feature. In “A complete request from stdin becomes a ready Intent and nothing is approved”, keep `And stdout is:` and insert `Wrong-implementation control: ran (2 observed step definitions)` immediately after `Scenarios: 3 (3 fail now, 0 pass now)` and before the existing usage line. Retain the exact stdout comparison and all remaining scenario expectations. (evidence: spec/features/02-shaping.feature) (source: request)
- Preserve all checked-in code, checks, package runners and pinned components other than this one expected-output line. Include only the native Intent and its required supporting acceptance evidence. Exercise the unchanged scenario against the combined installed package and preserve default verification and independent Review. (evidence: test/acceptance/README.md; test/acceptance/package.json) (source: request)

## Source comparison
- Addressed: the Studio revision and baseline above bound the change. The Decisions specify the exact insertion in the existing stdout block. The native scenario selects the installed stdin case by name and checks the fixture against the baseline plus that single insertion. Nothing in the request supersedes the other expectations, pins or verification and Review requirements; no other behavior is changed or omitted.

## Tests
- Match the installed Shape transcript with its control result in order: update the existing stdin scenario and run it by exact name through the release archive installation hooks, requiring the full scenario to pass (scenario)

## Feasibility
- On the private baseline the installed runner selected the case and failed at `And stdout is:` with the requested extra line. With only that line inserted in scratch it reported one scenario and 19 steps passed. An absent name reported zero scenarios and steps despite exit 0. The suite uses test/acceptance's locked Cucumber and the archive from configured setup with Node 24 and Python 3.13.
- evidence: {"id":"installed-summary","kind":"observer","inputs":["test/acceptance/package.json"],"observers":["features/steps/adopt-review-recovery-component__installed.js"],"checks":[{"name":"good","command":"printf '\\n3 hooks (3 passed)\\n1 scenario (1 passed)\\n19 steps (19 passed)\\n0m 5.701s (0m 5.686s executing your code)\\n' | node features/steps/adopt-review-recovery-component__installed.js","exit":0,"output":""},{"name":"bad","command":"printf '\\n3 hooks (3 passed)\\n0 scenarios\\n0 steps\\n0m 2.274s (0m 2.273s executing your code)\\n' | node features/steps/adopt-review-recovery-component__installed.js","exit":1,"output":""}]}
