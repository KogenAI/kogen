# Point the self runner at its fixture steps

Slug: fix-self-fixture-steps-dir
Model: not applicable — this is a bounded edit to generated configuration, not a lifecycle change.
Acceptance:
- .kogen/intents/fix-self-fixture-steps-dir/acceptance.feature
- features/steps/fix-self-fixture-steps-dir__configure.js
- features/steps/fix-self-fixture-steps-dir__fixture/config.cjs

Change only configure() in test/live/projects/kogen.sh and this native Intent's owned evidence. Configure the disposable checkout after init and before Shape. Remove the assertion that init chose features/steps and the broad substitution; the fixture owns test/intents/steps. Do not change Setup discovery, module pins, provider/account, the release workflow or qualification gates. Do not add a checked-in destination.

## Decisions
- Require one clear acceptance steps_dir field, record its old recommendation and replace its exact value with test/intents/steps. In that existing acceptance runner, change only the single matching --require argument from the same prior steps directory's /*.js to test/intents/steps/*.js. Keep its existing quoting, options and other bytes. Leave similarly named keys and any unrelated path or string unchanged. If the exact field or runner selector is missing or ambiguous, fail before writing rather than guessing. (evidence: test/live/projects/kogen.sh; .kogen/project.yaml) (source: request)
- Keep the nested Go setup/tool and installed runner guards, the setup/spec/race additions, mkdir and README. Exercise the real sourced configure function from sh with errexit, KOGEN_SELF_REPO and the temporary checkout as working directory, using python3 as in the journey. Require success and the exact generated configuration, or nonzero exit with the input untouched on refusal. (evidence: test/live/projects/kogen.sh; test/live/real-use.sh) (source: request)
- Keep the existing native claimant in sole custody; capture fresh exact native approval of this revision before Build. Preserve the real self Shape, approval, Build, Verify and independent Review; the focused model-free fixture is not release qualification. (evidence: test/live/real-use.sh; test/live/journey.sh) (source: request)

## Source comparison
- Addressed: the Linux stop at `AssertionError: init selected the wrong steps folder` on 3ba108b76bc22e71cda2643c9f80caa5a3d49163 occurred before Shape. The successful outline exercises both the root recommendation and the retained pair `steps_dir: 'examples/tiny_tasks/features/steps'` and `--require ''examples/tiny_tasks/features/steps/*.js''`. The new pair is `steps_dir: 'test/intents/steps'` and `--require ''test/intents/steps/*.js''`. Checking the entire serialized output also catches broad replacement in a different check or protected path. Source: https://github.com/KogenAI/kogen/blob/3ba108b76bc22e71cda2643c9f80caa5a3d49163/test/live/projects/kogen.sh#L10-L39 ; runner consumption: https://github.com/KogenAI/kogen-verification/blob/50672a702b0b25367ef32985bf1f26c11f49e8e1/verify/run.go#L538-L578 .
- Superseded: init's choice as a prerequisite for the self journey. The guard and selector outlines retain the other configure guards and reject absent or ambiguous targets without a partial write. The existing runtime commands at test/live/projects/kogen.sh:38–39 are unchanged source boundaries, not new behavior:

```sh
  mkdir -p test/intents/steps
  printf 'Cucumber step definitions for Kogen self-build Intents.\n' > test/intents/steps/README.md
```

The existing full self journey retains those commands. The redundant standalone README scenario is omitted as requested.
- Addressed, not replaced: existing issue https://app.kogen.studio/workspaces/optimum/projects/kogen/issues/1bb47857-fa97-4354-99df-ebcea0db29ae and its existing native claimant. Fresh approval belongs to that claimant's native workflow; do not open a parallel claim. Formal qualification still needs the exact signed successor archive, real live self journey and other platform proofs. Those runs are omitted from local fixture evidence, not waived.

## Tests
- Paired destination edit and unrelated byte preservation: the successful configure outline compares the generated file for both recommendations (regression)
- Keep setup and check additions: the destination outline compares the serialized setup, spec and race entries (integration)
- Reject missing or ambiguous targets and retain existing guard refusals: the separate selector and guard refusal outlines run configure on each defective input and check the checkout after failure (integration)

## Feasibility
- A local run against the example recommendation reached the reported steps-folder assertion (exit 1). No model, account or release archive was used.
- evidence: {"id":"paired-output","kind":"observer","inputs":["features/steps/fix-self-fixture-steps-dir__fixture/config.cjs"],"observers":["features/steps/fix-self-fixture-steps-dir__fixture/config.cjs"],"checks":[{"name":"good","command":"\"$KOGEN_NODE\" -e 'const {fixture,observe}=require(\"./features/steps/fix-self-fixture-steps-dir__fixture/config.cjs\"),d=\"test/intents/steps\",g=d+\"/*.js\"; observe(fixture(d,g,true),d,g)'","exit":0,"output":""},{"name":"bad","command":"\"$KOGEN_NODE\" -e 'const {fixture,observe}=require(\"./features/steps/fix-self-fixture-steps-dir__fixture/config.cjs\"),d=\"test/intents/steps\",g=d+\"/*.js\"; try {observe(fixture(d,\"examples/tiny_tasks/features/steps/*.js\",true),d,g)} catch(e) {if(e.code!==\"ERR_ASSERTION\")throw e;process.exit(23)}'","exit":23,"output":""}]}
