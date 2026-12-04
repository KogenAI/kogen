Feature: Test the first prompt size contract
  This feature verifies new direct tests against the existing FirstPromptBytes behavior and temporary wrong implementations.

  Background:
    Given first-prompt-size-contract: the Claude Code package tests pass with the real FirstPromptBytes

  Scenario: The reported size equals the first prompt for every role
    # For shape, build and review, FirstPromptBytes equals the byte length of firstPrompt for the same brief.
    # Reject tests that accept a size estimated from a different rendering.
    Then first-prompt-size-contract: the tests require FirstPromptBytes to equal the byte length of firstPrompt for every role

  Scenario: Multibyte text is counted in UTF-8 bytes
    # A brief with multibyte text produces the exact UTF-8 byte count.
    # Reject tests that would accept counting runes or characters instead of bytes.
    Then first-prompt-size-contract: the tests require FirstPromptBytes to count a multibyte brief in UTF-8 bytes
