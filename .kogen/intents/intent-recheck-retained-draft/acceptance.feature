@intent-recheck-retained-draft
Feature: Recheck a retained Shape draft without a model

  Scenario: Find a reference failure through the named check
    Given intent-recheck-retained-draft: a retained fixture with a reference failure
    When intent-recheck-retained-draft: I recheck the wrong_implementation gate
    Then intent-recheck-retained-draft: the diagnostic refuses and identifies First and sh accept.sh

  Scenario: A passing recheck does not release the draft
    Given intent-recheck-retained-draft: a retained fixture with a passing reference
    When intent-recheck-retained-draft: I recheck without selecting a gate
    Then intent-recheck-retained-draft: the diagnostic passes but approval and Build remain held

  Scenario Outline: Custody is required before execution
    Given intent-recheck-retained-draft: a retained fixture with a passing reference
    And intent-recheck-retained-draft: its <custody> custody is unavailable
    When intent-recheck-retained-draft: I recheck the wrong_implementation gate
    Then intent-recheck-retained-draft: the diagnostic is unavailable without running acceptance

    Examples:
      | custody  |
      | missing  |
      | draft    |
      | project  |

  Scenario: Read a model finding without rechecking it
    Given intent-recheck-retained-draft: a retained fixture with a passing reference
    When intent-recheck-retained-draft: I recheck the contract_review gate
    Then intent-recheck-retained-draft: the retained model finding is explicitly unavailable for model-free recheck

  Scenario: A missing runner tool is not a draft refusal
    Given intent-recheck-retained-draft: a retained fixture with a broken runner
    When intent-recheck-retained-draft: I recheck the wrong_implementation gate
    Then intent-recheck-retained-draft: the runner failure names sh accept.sh without a draft verdict

  Scenario: Discover the read-only command through CLI help
    Given intent-recheck-retained-draft: the built Kogen CLI
    When intent-recheck-retained-draft: I ask for recheck help
    Then intent-recheck-retained-draft: the CLI explains the slug and optional gate
