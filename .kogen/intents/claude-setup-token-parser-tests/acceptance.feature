Feature: Claude setup token parser cases
  This feature verifies that the setup token parser table test covers four more cases.

  Scenario: Setup token parser cases are covered
    Then claude-setup-token-parser-tests: one verbose run of the parser test passes the three existing cases and four new ones
