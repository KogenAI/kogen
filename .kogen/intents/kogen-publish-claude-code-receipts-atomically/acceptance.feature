Feature: Publish Claude Code receipts atomically
  This feature covers how the Claude Code receipt is written into the result.json of a Build attempt.

  Scenario: Atomic receipt
    Given kogen-publish-claude-code-receipts-atomically: a project whose preexisting Build result.json is a readable result of 500 bytes
    When kogen-publish-claude-code-receipts-atomically: the receipt is stamped while writes are limited to 512 bytes
    Then kogen-publish-claude-code-receipts-atomically: the stamp returns an error naming the receipt write and the result.json path
    And kogen-publish-claude-code-receipts-atomically: the preexisting result.json is byte for byte unchanged and still decodes
    And kogen-publish-claude-code-receipts-atomically: no temporary file is left next to result.json
    When kogen-publish-claude-code-receipts-atomically: the receipt is stamped without a limit
    Then kogen-publish-claude-code-receipts-atomically: the stamp returns no error
    And kogen-publish-claude-code-receipts-atomically: result.json holds the original fields, claude_code_version "2.1.318" and claude_code_source "pinned"

  Scenario: Existing checks
    Then kogen-publish-claude-code-receipts-atomically: the configured check "format" passes
    And kogen-publish-claude-code-receipts-atomically: the configured check "compile" passes
    And kogen-publish-claude-code-receipts-atomically: the configured check "no-home-paths" passes
