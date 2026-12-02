Feature: Configure the installed self runner and its Intent steps together

  Scenario Outline: Honor the fixture destination without rewriting other paths
    Given fix-self-fixture-steps-dir: init recommended "<directory>"
    When fix-self-fixture-steps-dir: the self project is configured
    Then fix-self-fixture-steps-dir: the field is "test/intents/steps" and only its runner glob becomes "test/intents/steps/*.js" beside the usual self additions

    Examples:
      | directory                          |
      | examples/tiny_tasks/features/steps |
      | features/steps                     |

  Scenario Outline: Refuse missing or ambiguous selectors
    Given fix-self-fixture-steps-dir: init recommended "features/steps"
    And fix-self-fixture-steps-dir: the generated configuration has "<defect>"
    When fix-self-fixture-steps-dir: the self project is configured
    Then fix-self-fixture-steps-dir: configure refuses without writing

    Examples:
      | defect             |
      | missing field      |
      | duplicate field    |
      | missing runner     |
      | duplicate runner   |
      | mismatched require |
      | duplicate require  |

  Scenario Outline: Retain the existing init guards
    Given fix-self-fixture-steps-dir: init recommended "features/steps"
    And fix-self-fixture-steps-dir: the generated configuration has "<defect>"
    When fix-self-fixture-steps-dir: the self project is configured
    Then fix-self-fixture-steps-dir: configure refuses without writing

    Examples:
      | defect                   |
      | missing nested go-format |
      | missing nested go-test   |
      | missing nested go-vet    |
      | missing nested go-build  |
      | missing module setup     |
      | missing bundled runner   |
      | unquoted Node            |
      | unquoted report          |
      | unquoted features        |
