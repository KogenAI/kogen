Feature: Installed-CLI provider list status assertions
  This feature runs the existing installed-CLI scenarios of spec/features/08-chatgpt.feature that assert the full output of "kogen provider list", and checks that their six snapshots end with the five state lines.

  Scenario: The four provider status scenarios pass against an immutable copy of the release archive
    Given provider-list-status-release-assertions: an immutable copy of the release archive built from this checkout
    When provider-list-status-release-assertions: the installed-CLI suite runs these scenarios of spec/features/08-chatgpt.feature against the copy:
      | scenario                                                                  |
      | Browser login, private credentials and the status command                 |
      | An incomplete saved login is not reported as signed in                    |
      | SuperGrok status is local and requires Kogen-owned credentials            |
      | Saved native Claude keys are local status rather than verified API access |
    Then provider-list-status-release-assertions: 4 scenarios and 47 steps passed and the archive copy is unchanged

  Scenario: The six provider list snapshots are anchored full-output matches with exact states
    Then provider-list-status-release-assertions: the six provider list matches of spec/features/08-chatgpt.feature are anchored and end with these states:
      | snapshot                    | chatgpt                                                      | supergrok                                                      | opencode-go   | anthropic                | claude-code   | states chatgpt | states supergrok | states opencode-go | states anthropic | states claude-code |
      | browser before sign-in      | not signed in                                                | not signed in                                                  | not signed in | not signed in            | not signed in | none           | none             | none               | none             | none               |
      | browser after sign-in       | signed in (user@example.com)                                 | not signed in                                                  | not signed in | not signed in            | not signed in | key saved      | none             | none               | none             | none               |
      | incomplete ChatGPT login    | saved login cannot be used; run kogen provider login chatgpt | not signed in                                                  | not signed in | not signed in            | not signed in | none           | none             | none               | none             | none               |
      | Kogen-owned SuperGrok login | not signed in                                                | signed in (grok@example.com)                                   | not signed in | not signed in            | not signed in | none           | key saved        | none               | none             | none               |
      | foreign SuperGrok login     | not signed in                                                | saved login cannot be used; run kogen provider login supergrok | not signed in | not signed in            | not signed in | none           | none             | none               | none             | none               |
      | saved native Claude key     | not signed in                                                | not signed in                                                  | not signed in | key saved (not verified) | not signed in | none           | none             | none               | key saved        | none               |
