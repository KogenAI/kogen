Feature: Stage results name the build their own invocation owns
  This feature drives the stage result writer of the kogen command line with two interleaved Build invocations in one project, next to a runs entry that belongs to neither.

  Scenario: Concurrent results
    Given kogen-attribute-stage-results-to-the-owned-build: two Build invocations share one project with an unrelated runs entry:
      | entry     | run id   | commit                                   |
      | A         | 1a2b3c4d | 7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a |
      | B         | 5e6f7a8b | -                                        |
      | unrelated | 9c0d1e2f | 3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d |
    When kogen-attribute-stage-results-to-the-owned-build: both invocations finish after both of their runs entries exist, in 6 fresh projects
    Then kogen-attribute-stage-results-to-the-owned-build: invocation "A" wrote build_id "1a2b3c4d" and commit "7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a" in every project
    And kogen-attribute-stage-results-to-the-owned-build: invocation "B" wrote build_id "5e6f7a8b" and no commit in every project
    And kogen-attribute-stage-results-to-the-owned-build: no result names the unrelated run "9c0d1e2f" or its commit "3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d"

  Scenario: Existing checks
    Given kogen-attribute-stage-results-to-the-owned-build: the Go sources of the command line package
    When kogen-attribute-stage-results-to-the-owned-build: the formatting, build and stage result checks of the project run
    Then kogen-attribute-stage-results-to-the-owned-build: every one of those checks passes
