Feature: Preserve the native Review stop in the exported Build trace
  This feature uses only retained local records and the existing export command; neither a Build nor a provider is started.

  Scenario: Two Review stops share an outcome without sharing a decision
    Given export-native-review-stop: a disposable export lineage with "native" stop records
    When export-native-review-stop: the runner exports attempt e5f6a7b8 outside that checkout
    Then export-native-review-stop: the trace retains exactly these field values
      | schema                      | "kogen.run-trace"                                                                                                         |
      | schema_version              | 1                                                                                                                         |
      | selected_run                | "e5f6a7b8"                                                                                                                 |
      | lineage                     | {"root_run":"a1b2c3d4","attempts":["a1b2c3d4","e5f6a7b8"],"continuation_ids":["e5f6a7b8"],"retry_count":1}                        |
      | attempts.0.run_id           | "a1b2c3d4"                                                                                                                 |
      | attempts.0.predecessor      | null                                                                                                                      |
      | attempts.1.run_id           | "e5f6a7b8"                                                                                                                 |
      | attempts.1.predecessor      | "a1b2c3d4"                                                                                                                 |
      | attempts.0.outcome          | "review_blocked"                                                                                                           |
      | attempts.1.outcome          | "review_blocked"                                                                                                           |
      | attempts.0.repairs          | 0                                                                                                                         |
      | attempts.1.repairs          | 3                                                                                                                         |
      | attempts.0.reviews          | [{"n":1,"verdict":"changes","findings":1}]                                                                                  |
      | attempts.1.reviews          | [{"n":1,"verdict":"approve","findings":0}]                                                                                  |
      | first_red.pass              | 2                                                                                                                         |
      | attempts.0.terminal_stop    | {"phase":"review","reason":{"category":"candidate","kind":"review_blocked"},"repair":{"disposition":"handed_off","reason":"valid_blocking_verdict"},"resume_checkpoint":{"run_id":"a1b2c3d4","stage":"review_verify"},"next_owner":"review","evidence":{"kind":"review_receipt","run_id":"a1b2c3d4","review":1,"sha256":"6666666666666666666666666666666666666666666666666666666666666666"}} |
      | attempts.1.terminal_stop    | {"phase":"verification","reason":{"category":"candidate","kind":"review_blocked"},"repair":{"disposition":"handed_off","reason":"repair_limit_reached"},"resume_checkpoint":{"run_id":"e5f6a7b8","stage":"review_verify"},"next_owner":"review","evidence":{"kind":"verification_failure","run_id":"e5f6a7b8","pass":4,"tree":"5555555555555555555555555555555555555555","check":"tidy","status":1}} |
    And export-native-review-stop: the trace has bounded bytes and no private or unsupported fixture values

  Scenario: Missing and unrecognized stop facts do not corrupt a retry trace
    Given export-native-review-stop: a disposable export lineage with "legacy and unsafe" stop records
    When export-native-review-stop: the runner exports attempt e5f6a7b8 outside that checkout
    Then export-native-review-stop: the trace retains exactly these field values
      | lineage                  | {"root_run":"a1b2c3d4","attempts":["a1b2c3d4","e5f6a7b8"],"continuation_ids":["e5f6a7b8"],"retry_count":1} |
      | attempts.0.predecessor   | null                                                                                                      |
      | attempts.1.predecessor   | "a1b2c3d4"                                                                                                 |
      | attempts.0.finalized     | true                                                                                                      |
      | attempts.1.finalized     | true                                                                                                      |
      | attempts.0.outcome       | "review_blocked"                                                                                           |
      | attempts.1.outcome       | "review_blocked"                                                                                           |
      | attempts.0.reviews       | [{"n":1,"verdict":"changes","findings":1}]                                                                  |
      | attempts.1.repairs       | 3                                                                                                         |
      | attempts.1.unknown_requests | 0                                                                                                     |
      | attempts.0.terminal_stop | null                                                                                                      |
      | attempts.1.terminal_stop | {"phase":"verification","reason":{"category":"candidate","kind":"review_blocked"},"repair":{"disposition":"handed_off","reason":null},"resume_checkpoint":null,"next_owner":null,"evidence":null} |
    And export-native-review-stop: the trace has bounded bytes and no private or unsupported fixture values
