# Hide selected tools without losing the shell

Slug: acceptance-path-hide-binaries-preserve-shell
Model: not applicable — PATH lookup depends on the current directories and selected names, not a workflow.
Acceptance:
- .kogen/intents/acceptance-path-hide-binaries-preserve-shell/acceptance.feature
- features/steps/acceptance-path-hide-binaries-preserve-shell__steps.js
- features/steps/acceptance-path-hide-binaries-preserve-shell__driver/path.cjs

Test-only repair for issue 70880127-ae4c-420e-8bf3-e9ed87a44de9 in KogenAI/kogen. Replace directory-level exclusion in test/acceptance/support/world.js with name-level hiding: a child using the world's PATH cannot resolve a selected name through any entry, but other commands retain their lookup precedence and can still run. Do not remove binaries from their source directories.

## Decisions
- Apply the world's current hiddenPrograms selection when constructing its subprocess PATH, including when /bin aliases /usr/bin. No production change; independent of protected CLI module pins. (decision: D1, round 1) (evidence: test/acceptance/support/world.js; test/acceptance/support/handlers.js) (source: request)

## Source comparison
- Addressed: the request's merged Ubuntu /usr/bin and /bin failure is reproduced by the merged-layout scenario with a private usr/bin and a bin symlink. Marked sh and cat execute by name on the PATH from AcceptanceWorld.env(); host fallback cannot satisfy the transcript. The ordinary-layout scenario checks both missing-tool lookup and execution of an unselected neighbor.
- Superseded: basePath() dropping an entire entry that contains a selected name. The two fixtures exercise the replacement without a CLI build, provider, or model. The implementation is confined to the test harness; linked receipts are diagnostic only, not release qualification. No requested behavior omitted or in conflict.

## Tests
- Preserve the shell and core utilities while hiding selected tools across merged directories: merged-layout regression through the real world environment and a local subprocess (regression)
- Retain ordinary tool hiding and lookup of unrelated commands: ordinary-layout fixture through the same interface (integration)

## Feasibility
- The fixture uses Node, the suite's Cucumber module resolution, POSIX symlinks, /bin/sh and /bin/cat. Only Cucumber registration and its World base are isolated in the child; the PATH assembly and environment come from the repository. Local probes found the dependencies and exercised the output comparison on both layouts: good exited 0 with no output; bad exited 1 with `observation rejected`. These controls do not qualify a release.
- evidence: {"id":"merged","kind":"observer","inputs":[".kogen/intents/acceptance-path-hide-binaries-preserve-shell/acceptance.feature"],"observers":["features/steps/acceptance-path-hide-binaries-preserve-shell__steps.js","features/steps/acceptance-path-hide-binaries-preserve-shell__driver/path.cjs"],"checks":[{"name":"good","command":"node features/steps/acceptance-path-hide-binaries-preserve-shell__steps.js merged good \"$(printf 'node missing\\ngo missing\\nfixture sh\\nfixture cat\\npayload')\"","exit":0,"output":""},{"name":"bad","command":"node features/steps/acceptance-path-hide-binaries-preserve-shell__steps.js merged bad \"$(printf 'node missing\\ngo missing\\nfixture sh\\nfixture cat\\npayload')\"","exit":1,"output":"observation rejected\n"}]}
- evidence: {"id":"ordinary","kind":"observer","inputs":[".kogen/intents/acceptance-path-hide-binaries-preserve-shell/acceptance.feature"],"observers":["features/steps/acceptance-path-hide-binaries-preserve-shell__steps.js","features/steps/acceptance-path-hide-binaries-preserve-shell__driver/path.cjs"],"checks":[{"name":"good","command":"node features/steps/acceptance-path-hide-binaries-preserve-shell__steps.js ordinary good \"$(printf 'node missing\\nfixture git')\"","exit":0,"output":""},{"name":"bad","command":"node features/steps/acceptance-path-hide-binaries-preserve-shell__steps.js ordinary bad \"$(printf 'node missing\\nfixture git')\"","exit":1,"output":"observation rejected\n"}]}
