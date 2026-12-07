Feature: Readiness Git identity coverage
  This feature verifies that the readiness tests cover a Git repository without a commit identity and one with it.

  Scenario: The readiness tests cover a repository with and without a commit identity
    Then readiness-git-identity-recovery-test: the fast readiness tests catch a repository wrongly reported as lacking or having a commit identity
