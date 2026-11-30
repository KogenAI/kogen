Feature: Retain one compact native Kogen trace outside a disposable checkout

  This feature exports one small versioned JSON receipt of retained native Build evidence to a private file outside the checkout, before a runner removes the checkout.

  Background:
    Given export-native-run-trace-before-cleanup: a Kogen project checkout and the CLI built from the current sources

  Scenario Outline: A two-attempt lineage is exported before the disposable checkout is removed
    Given export-native-run-trace-before-cleanup: a two-attempt lineage whose first red is on the <side>
    And export-native-run-trace-before-cleanup: a private output directory
    When export-native-run-trace-before-cleanup: I run the cleanup caller for run "e5f6a7b8" with the options:
      | --output           | <out>/trace.json |
      | --request-id       | req-42           |
      | --request-revision | rev-7            |
    Then export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: the disposable checkout no longer exists
    And export-native-run-trace-before-cleanup: standard output is one JSON line whose values are:
      | kind                | "export"           |
      | error               | null               |
      | data.schema         | "kogen.run-trace"  |
      | data.schema_version | 1                  |
      | data.reused         | false              |
    And export-native-run-trace-before-cleanup: the receipt printed matches the exact bytes of "trace.json" in the output directory
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has exactly the top-level keys:
      """
      attempts
      first_red
      intent
      limitations
      lineage
      request
      schema
      schema_version
      selected_run
      shape_refine
      terminal
      usage
      """
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON values:
      | schema                          | "kogen.run-trace"                                                                                   |
      | schema_version                  | 1                                                                                                   |
      | request                         | {"id":"req-42","revision":"rev-7","studio":null}                                                    |
      | selected_run                    | "e5f6a7b8"                                                                                          |
      | intent                          | {"slug":"trace-demo","base_head":"1111111111111111111111111111111111111111"}                        |
      | lineage                         | {"root_run":"a1b2c3d4","attempts":["a1b2c3d4","e5f6a7b8"],"continuation_ids":["e5f6a7b8"],"retry_count":1} |
      | terminal                        | {"run_id":"e5f6a7b8","state":"landed","commit":"5555555555555555555555555555555555555555"}           |
      | attempts.0.run_id               | "a1b2c3d4"                                                                                          |
      | attempts.0.predecessor          | null                                                                                                |
      | attempts.0.root_run             | "a1b2c3d4"                                                                                          |
      | attempts.0.outcome              | "no_progress"                                                                                       |
      | attempts.0.finalized            | true                                                                                                |
      | attempts.0.commit               | null                                                                                                |
      | attempts.0.candidate_tree       | "3333333333333333333333333333333333333333"                                                          |
      | attempts.1.run_id               | "e5f6a7b8"                                                                                          |
      | attempts.1.predecessor          | "a1b2c3d4"                                                                                          |
      | attempts.1.root_run             | "a1b2c3d4"                                                                                          |
      | attempts.1.outcome              | "landed"                                                                                            |
      | attempts.1.commit               | "5555555555555555555555555555555555555555"                                                          |
      | attempts.1.candidate_tree       | "4444444444444444444444444444444444444444"                                                          |
      | attempts.0.verification         | [{"n":1,"green":false,"tree":"3333333333333333333333333333333333333333","failing":["test"]}]        |
      | attempts.1.verification         | [{"n":2,"green":true,"tree":"4444444444444444444444444444444444444444","failing":[]}]              |
      | attempts.0.reviews              | []                                                                                                  |
      | attempts.1.reviews              | [{"n":1,"verdict":"approved","findings":2}]                                                         |
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON at "first_red" equal to:
      """
      {"state":"observed","attempt":"a1b2c3d4","attribution":"<side>","phase":"<phase>","pass":<pass>,"check":"test","code":<code>}
      """

    Examples:
      | side      | phase        | pass | code |
      | baseline  | baseline     | null | 1    |
      | candidate | verification | 1    | 2    |

  Scenario: Measurements keep a recorded zero apart from an absent measure and are not double counted
    Given export-native-run-trace-before-cleanup: a two-attempt lineage whose first red is on the candidate
    And export-native-run-trace-before-cleanup: a private output directory
    When export-native-run-trace-before-cleanup: I run kogen intent export "e5f6a7b8" with the options:
      | --output | <out>/trace.json |
    Then export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON values:
      | attempts.0.phases                              | [{"phase":"building","started_at":"2026-11-20T10:00:00Z","elapsed_ms":1200},{"phase":"verifying","started_at":"2026-11-20T10:00:02Z","elapsed_ms":800}] |
      | attempts.1.phases                              | []         |
      | attempts.0.model_active_ms                     | 1500       |
      | attempts.1.model_active_ms                     | null       |
      | attempts.0.unknown_requests                    | 0          |
      | attempts.0.usage.requests                      | 1          |
      | attempts.0.usage.known_input                   | 100        |
      | attempts.0.usage.known_cached                  | 0          |
      | attempts.0.usage.known_output                  | 20         |
      | attempts.0.usage.unknown_fields.cached         | 0          |
      | attempts.0.usage.unknown_fields.reasoning      | 1          |
      | attempts.1.usage.requests                      | 1          |
      | attempts.1.usage.known_input                   | 50         |
      | attempts.1.usage.known_cached                  | 10         |
      | attempts.1.usage.known_output                  | 5          |
      | usage.provenance                               | "retained_request_log" |
      | usage.lineage.requests                         | 2          |
      | usage.lineage.known_input                      | 150        |
      | usage.lineage.known_cached                     | 10         |
      | usage.lineage.known_output                     | 25         |
      | usage.lineage.duplicate_responses              | 1          |
      | usage.lineage.unknown_fields.reasoning         | 2          |
      | attempts.0.routes.0.role                       | "build"    |
      | attempts.0.routes.0.configured_model           | "model-x"  |
      | attempts.0.routes.0.effective_model            | "model-x-2026" |
      | attempts.0.routes.0.configured_effort          | "high"     |
      | attempts.0.routes.0.effective_effort           | null       |
      | attempts.1.routes.0.configured_model           | "model-y"  |
      | attempts.1.routes.0.effective_model            | null       |
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON at "usage.lineage.coverage.status" that is a nonempty string
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has no key named "cost" anywhere
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON at "attempts.0.approval_sha256" equal to the SHA-256 of the fixture file ".kogen/local/runs/a1b2c3d4/approval.json"
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON at "attempts.1.checkpoint_sha256" equal to the SHA-256 of the fixture file ".kogen/local/runs/e5f6a7b8/checkpoint.json"

  Scenario: Native Shape and Refine evidence is kept at the precision recorded
    Given export-native-run-trace-before-cleanup: a two-attempt lineage whose first red is on the baseline
    And export-native-run-trace-before-cleanup: a private output directory
    When export-native-run-trace-before-cleanup: I run kogen intent export "a1b2c3d4" with the options:
      | --output | <out>/trace.json |
    Then export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON at "shape_refine" equal to:
      """
      [{"kind":"shape","id":"trace-demo","role":"shape","executor":"claude-code","model":"model-shape","effort":"high"},{"kind":"refine","id":"0123456789abcdef","role":"refine","executor":"claude-code","model":"model-refine","effort":null}]
      """
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON at "lineage.attempts" equal to:
      """
      ["a1b2c3d4","e5f6a7b8"]
      """

  Scenario: A repeat reads back the identical export and Studio identity is kept exactly
    Given export-native-run-trace-before-cleanup: a two-attempt lineage whose first red is on the candidate
    And export-native-run-trace-before-cleanup: a private output directory
    When export-native-run-trace-before-cleanup: I run kogen intent export "e5f6a7b8" with the options:
      | --output                | <out>/trace.json |
      | --request-id            | req-42           |
      | --request-revision      | sha256:abc123    |
      | --studio-workspace      | optimum          |
      | --studio-project        | kogen            |
      | --studio-repo           | KogenAI/kogen    |
      | --studio-queue-item     | q-9001           |
    And export-native-run-trace-before-cleanup: I run kogen intent export "e5f6a7b8" with the options:
      | --output                | <out>/trace.json |
      | --request-id            | req-42           |
      | --request-revision      | sha256:abc123    |
      | --studio-workspace      | optimum          |
      | --studio-project        | kogen            |
      | --studio-repo           | KogenAI/kogen    |
      | --studio-queue-item     | q-9001           |
    Then export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: standard output is one JSON line whose values are:
      | data.reused | true |
    And export-native-run-trace-before-cleanup: the repeated receipt has the same receipt_id and sha256 as the first
    And export-native-run-trace-before-cleanup: the receipt printed matches the exact bytes of "trace.json" in the output directory
    And export-native-run-trace-before-cleanup: the output directory holds exactly "trace.json"
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON at "request" equal to:
      """
      {"id":"req-42","revision":"sha256:abc123","studio":{"workspace":"optimum","project":"kogen","repo":"KogenAI/kogen","queue_item":"q-9001"}}
      """
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON at "usage.lineage.requests" equal to:
      """
      2
      """

  Scenario: Part of the Studio identity without the rest is refused
    Given export-native-run-trace-before-cleanup: a two-attempt lineage whose first red is on the candidate
    And export-native-run-trace-before-cleanup: a private output directory
    When export-native-run-trace-before-cleanup: I run kogen intent export "e5f6a7b8" with the options:
      | --output            | <out>/trace.json |
      | --studio-workspace  | optimum          |
    Then export-native-run-trace-before-cleanup: the exit code is 2
    And export-native-run-trace-before-cleanup: standard output is one JSON line whose values are:
      | error.reason | "invalid_argument" |
    And export-native-run-trace-before-cleanup: the output directory holds exactly ""

  Scenario: A legacy run with only a thin result retains only what is proven
    Given export-native-run-trace-before-cleanup: a legacy run "c0ffee01" whose result holds only its slug, build, outcome and one unknown request
    And export-native-run-trace-before-cleanup: a private output directory
    When export-native-run-trace-before-cleanup: I run kogen intent export "c0ffee01" with the options:
      | --output | <out>/trace.json |
    Then export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON values:
      | selected_run                   | "c0ffee01"                                     |
      | request                        | {"id":null,"revision":null,"studio":null}       |
      | intent                         | {"slug":"legacy-demo","base_head":null}         |
      | lineage                        | {"root_run":"c0ffee01","attempts":["c0ffee01"],"continuation_ids":[],"retry_count":0} |
      | terminal                       | {"run_id":"c0ffee01","state":"no_progress","commit":null} |
      | attempts.0.finalized           | true                                           |
      | attempts.0.outcome             | "no_progress"                                  |
      | attempts.0.started_at          | null                                           |
      | attempts.0.base_head           | null                                           |
      | attempts.0.candidate_tree      | null                                           |
      | attempts.0.commit              | null                                           |
      | attempts.0.approval_sha256     | null                                           |
      | attempts.0.checkpoint_sha256   | null                                           |
      | attempts.0.phases              | []                                             |
      | attempts.0.model_active_ms     | null                                           |
      | attempts.0.unknown_requests    | 1                                              |
      | attempts.0.passes              | null                                           |
      | attempts.0.routes              | []                                             |
      | attempts.0.usage               | null                                           |
      | first_red                      | {"state":"unknown"}                             |
      | shape_refine                   | []                                             |
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has no key named "cost" anywhere
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has no key named "success" anywhere
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has no key named "stages" anywhere
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has no key named "duration_ms" anywhere
    And export-native-run-trace-before-cleanup: the exported file "trace.json" contains none of the sensitive strings

  Scenario: A stopped run that was never finalized is not reported as finished
    Given export-native-run-trace-before-cleanup: an unfinalized run "d00dfeed" with only its facts record
    And export-native-run-trace-before-cleanup: a private output directory
    When export-native-run-trace-before-cleanup: I run kogen intent export "d00dfeed" with the options:
      | --output | <out>/trace.json |
    Then export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: the exported file "trace.json" has JSON values:
      | attempts.0.state         | "active"   |
      | attempts.0.phase         | "verifying" |
      | attempts.0.finalized     | false      |
      | attempts.0.outcome       | null       |
      | attempts.0.started_at    | null       |
      | attempts.0.phases        | []         |
      | attempts.0.usage         | null      |
      | terminal                 | {"run_id":"d00dfeed","state":"active","commit":null} |
      | first_red                | {"state":"unknown"} |

  Scenario: Sensitive strings in native logs, results and checkpoints stay out of the payload
    Given export-native-run-trace-before-cleanup: a two-attempt lineage whose first red is on the baseline
    And export-native-run-trace-before-cleanup: a private output directory
    When export-native-run-trace-before-cleanup: I run kogen intent export "e5f6a7b8" with the options:
      | --output | <out>/trace.json |
    Then export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: the exported file "trace.json" contains none of the sensitive strings
    And export-native-run-trace-before-cleanup: standard output contains none of the sensitive strings
    And export-native-run-trace-before-cleanup: the exported file "trace.json" is smaller than 262144 bytes

  Scenario Outline: An unavailable or conflicting destination fails the cleanup caller, keeps the evidence and can be retried
    Given export-native-run-trace-before-cleanup: a two-attempt lineage whose first red is on the candidate
    And export-native-run-trace-before-cleanup: a private output directory
    And export-native-run-trace-before-cleanup: the destination is prepared as "<kind>"
    When export-native-run-trace-before-cleanup: I run the cleanup caller for run "e5f6a7b8" with the options:
      | --output | <destination> |
    Then export-native-run-trace-before-cleanup: the exit code is <exit>
    And export-native-run-trace-before-cleanup: standard output is one JSON line whose values are:
      | data         | null       |
      | error.reason | "<reason>" |
    And export-native-run-trace-before-cleanup: the disposable checkout and its native evidence are unchanged
    And export-native-run-trace-before-cleanup: the destination is unchanged
    When export-native-run-trace-before-cleanup: I retry the cleanup caller for run "e5f6a7b8" into "retry.json" in the output directory
    Then export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: the disposable checkout no longer exists
    And export-native-run-trace-before-cleanup: the receipt printed matches the exact bytes of "retry.json" in the output directory

    Examples:
      | kind                                | destination              | reason             | exit |
      | an existing file with other bytes   | <out>/trace.json         | export_conflict    | 1    |
      | a symbolic link                     | <out>/trace.json         | output_unavailable | 3    |
      | a missing parent directory          | <out>/missing/trace.json | output_unavailable | 3    |
      | a path inside the checkout          | <checkout>/trace.json    | output_unavailable | 3    |

  Scenario: The existing usage and inspect answers for a lineage are as recorded
    Given export-native-run-trace-before-cleanup: a two-attempt lineage whose first red is on the candidate
    When export-native-run-trace-before-cleanup: I record the usage and inspect output of run "e5f6a7b8"
    Then export-native-run-trace-before-cleanup: the recorded usage command totals are:
      | requests            | 2   |
      | known_input         | 150 |
      | known_cached        | 10  |
      | known_output        | 25  |
      | duplicate_responses | 1   |
    And export-native-run-trace-before-cleanup: the recorded inspect output has values:
      | data.run_id | "e5f6a7b8"                                 |
      | data.state  | "landed"                                   |
      | data.commit | "5555555555555555555555555555555555555555" |

  Scenario: An export changes no native evidence and the existing readers answer as before
    Given export-native-run-trace-before-cleanup: a two-attempt lineage whose first red is on the candidate
    And export-native-run-trace-before-cleanup: a private output directory
    When export-native-run-trace-before-cleanup: I record the usage and inspect output of run "e5f6a7b8"
    And export-native-run-trace-before-cleanup: I run kogen intent export "e5f6a7b8" with the options:
      | --output | <out>/trace.json |
    Then export-native-run-trace-before-cleanup: the disposable checkout and its native evidence are unchanged
    And export-native-run-trace-before-cleanup: the usage and inspect output of run "e5f6a7b8" equals what was recorded
    And export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: the exported lineage usage of "trace.json" matches the recorded usage command totals

  Scenario: The documentation and help name the command, the schema and the three distinct completion kinds
    When export-native-run-trace-before-cleanup: I run kogen intent export with --help
    Then export-native-run-trace-before-cleanup: the exit code is 0
    And export-native-run-trace-before-cleanup: standard output contains "kogen intent export"
    And export-native-run-trace-before-cleanup: standard output contains "--output"
    And export-native-run-trace-before-cleanup: the export documentation names the schema, the command, every payload field and the three distinct completion kinds
