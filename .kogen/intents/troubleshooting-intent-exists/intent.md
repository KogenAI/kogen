# Explain the already-shaped Intent refusal in the

Slug: troubleshooting-intent-exists
Model: not applicable — a documentation subsection holds no state
Acceptance:
- .kogen/intents/troubleshooting-intent-exists/acceptance.feature
- features/steps/troubleshooting-intent-exists__steps.js

docs/troubleshooting.md gets a subsection headed `### Intent already shaped` under "Build ids and Intents", placed after the subsection "Intent not found" and before "Intent not approved". It explains the refusal that `kogen intent shape <slug>` prints when the slug is already shaped. No product code changes and nothing is removed.

The subsection holds:
- a plain fenced block with exactly `intent/exists: <slug> is already shaped; edit its files, or delete .kogen/intents/<slug>/ and shape again`;
- prose that says the command prints it with exit status 5 when `.kogen/intents/<slug>` already holds a shaped Intent, that the refusal costs no model time, that the fix is to edit the Intent's files and run `kogen intent approve <slug>` or to delete the folder `.kogen/intents/<slug>/` and shape again, and that pending shaping questions are answered with `kogen intent shape <slug> <file>` and are not refused with this message.

The prose names no other exit status and does not tell a reader with pending shaping questions to delete the folder.

## Decisions
- The subsection is titled "Intent already shaped", is a child of "Build ids and Intents", and sits after "Intent not found" and before "Intent not approved". (evidence: docs/troubleshooting.md) (source: request)
- The guide quotes the refusal line exactly as the shaping spec defines it and states exit status 5. (decision: D2, round 1) (evidence: spec/prose/02-shaping.md) (source: request)
- The prose gives both ways out (edit the files and run `kogen intent approve <slug>`; or delete `.kogen/intents/<slug>/` and shape again), says the refusal costs no model time, and says pending shaping questions are answered with `kogen intent shape <slug> <file>` and are not refused this way. (decision: D3, round 1) (evidence: spec/prose/02-shaping.md) (source: request)
- No Go document test is extended and no product code changes; acceptance reads the guide the way the existing troubleshooting step files do, with its own step file. (decision: D4, round 1) (evidence: features/steps/troubleshooting-build-head-moved__steps.js) (source: request)
- Add subsection 'Intent already shaped' to docs/troubleshooting.md under 'Build ids and Intents' after 'Intent not found' and before 'Intent not approved'; docs only, with a new step file reading the guide. (decision: D1, round 1) (constraint: No product code changes) (constraint: Guide quotes the exact SHP-2 refusal line in a fenced block) (constraint: Prose names exit status 5 and no other) (evidence: docs/troubleshooting.md; spec/prose/02-shaping.md; features/steps/troubleshooting-build-head-moved__steps.js) (assumption: A scratch run outside the checkout (steps plus doc variants, cucumber from test/acceptance/node_modules) showed 4/4 scenarios passing with the correct guide and one failing scenario for each of 7 wrong variants; Kogen's own readiness was not run.) (source: request)

## Source comparison
- Refusal line `intent/exists: <slug> is already shaped; edit its files, or delete .kogen/intents/<slug>/ and shape again`, exit 5: addressed in the new subsection and scenarios 1 and 3; defined by SHP-2 in spec/prose/02-shaping.md, which stays unchanged.
- Placement under "Build ids and Intents" after "Intent not found" and before "Intent not approved": addressed in scenario 2; a subsection under "Setup in a non-Go repository" or elsewhere is rejected.
- Exit status 5, the approve command, the folder to delete and no model time: addressed in scenario 3.
- Pending shaping questions answered with `kogen intent shape <slug> <file>` and not refused this way: addressed in scenario 4.

## Tests
- The guide holds the exact refusal line in a code block of exactly one subsection: scenario "The guide holds the already-shaped refusal line in a code block" (scenario)
- The subsection sits under "Build ids and Intents" after "Intent not found" and before "Intent not approved": scenario "The subsection sits under the right heading and in the right place" (scenario)
- The prose gives exit status 5, the approve route and the delete route: scenario "The prose gives the exit status and both ways out" (scenario)
- The prose separates the refusal from pending questions: scenario "The prose separates this refusal from pending questions" (scenario)

## Feasibility
- none
