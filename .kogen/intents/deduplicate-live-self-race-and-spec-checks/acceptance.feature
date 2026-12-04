Feature: The self helper leaves Go race and the spec check to the repack suite

  This feature observes the helper the live self journey runs after Kogen landed a change in its own repository, with recording stand-ins for the commands it may run.

  Scenario: Cucumber and standalone vet pass
    Given deduplicate-live-self-race-and-spec-checks: a self project whose commands only record themselves
    When deduplicate-live-self-race-and-spec-checks: the self verification helper runs
    Then deduplicate-live-self-race-and-spec-checks: the helper succeeds
    And deduplicate-live-self-race-and-spec-checks: the recorded commands are exactly:
      | tool        | directory | node path                    | arguments                                                                                     |
      | cucumber-js | .         | test/acceptance/node_modules | --strict --require test/intents/steps/*.js .kogen/intents/unreadable-login/acceptance.feature |
      | go          | cli       | -                            | vet ./...                                                                                     |

  Scenario: The helper runs no race or spec command
    Given deduplicate-live-self-race-and-spec-checks: a self project whose commands only record themselves
    When deduplicate-live-self-race-and-spec-checks: the self verification helper runs
    Then deduplicate-live-self-race-and-spec-checks: no recorded command is a Go test run or a spec check

  Scenario: A failing Cucumber run stops the helper
    Given deduplicate-live-self-race-and-spec-checks: a self project whose commands only record themselves
    And deduplicate-live-self-race-and-spec-checks: the cucumber command of that project fails
    When deduplicate-live-self-race-and-spec-checks: the self verification helper runs
    Then deduplicate-live-self-race-and-spec-checks: the helper fails
    And deduplicate-live-self-race-and-spec-checks: the recorded commands are exactly:
      | tool        | directory | node path                    | arguments                                                                                     |
      | cucumber-js | .         | test/acceptance/node_modules | --strict --require test/intents/steps/*.js .kogen/intents/unreadable-login/acceptance.feature |

  Scenario: A failing standalone vet stops the helper
    Given deduplicate-live-self-race-and-spec-checks: a self project whose commands only record themselves
    And deduplicate-live-self-race-and-spec-checks: the vet command of that project fails
    When deduplicate-live-self-race-and-spec-checks: the self verification helper runs
    Then deduplicate-live-self-race-and-spec-checks: the helper fails
    And deduplicate-live-self-race-and-spec-checks: the recorded commands are exactly:
      | tool        | directory | node path                    | arguments                                                                                     |
      | cucumber-js | .         | test/acceptance/node_modules | --strict --require test/intents/steps/*.js .kogen/intents/unreadable-login/acceptance.feature |
      | go          | cli       | -                            | vet ./...                                                                                     |

  Scenario: The repack suite on the landed checkout still owns race and spec
    Then deduplicate-live-self-race-and-spec-checks: the repack suite on the landed checkout still runs both commands
