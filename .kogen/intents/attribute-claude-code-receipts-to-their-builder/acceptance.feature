Feature: Attribute receipts to their builder
  This feature replaces timestamp-based receipt attribution with the owning builder's start identity.
  Full project-check success is established by the configured native verification gate, not by
  running the same full suite a second time inside Cucumber's shorter execution limit.

  Scenario: Two builders run with interleaved lifetimes
    Given attribute-claude-code-receipts-to-their-builder: two builders with these distinct start identities
      | builder | version | source  |
      | A       | 2.1.318 | pinned  |
      | B       | 2.1.319 | updated |
    When attribute-claude-code-receipts-to-their-builder: A starts, B starts and finishes, then A finishes after B updates its result
    Then attribute-claude-code-receipts-to-their-builder: each attempt contains its own start identity

  Scenario: A result file changes during an invocation but was written by a builder other than the one being stamped
    Given attribute-claude-code-receipts-to-their-builder: two builders with these distinct start identities
      | builder | version | source  |
      | A       | 2.1.318 | pinned  |
      | B       | 2.1.319 | updated |
    When attribute-claude-code-receipts-to-their-builder: A starts, B starts and finishes, then A finishes after B updates its result
    Then attribute-claude-code-receipts-to-their-builder: the foreign result retains its own builder identity

  Scenario: The project's own checks run
    Given attribute-claude-code-receipts-to-their-builder: the project check configuration
    When attribute-claude-code-receipts-to-their-builder: the fast configured checks run without duplicating the native suite gate
    Then attribute-claude-code-receipts-to-their-builder: the fast checks pass and native verification retains every configured check
      | name          | run                                                                                                                                                       |
      | format        | set -e; if test -f mix.exs; then mix format --check-formatted; fi; kogen_unformatted=$(cd cli && gofmt -l .); test -z "$kogen_unformatted"                       |
      | compile       | set -e; if test -f mix.exs; then mix compile --warnings-as-errors; fi; (cd cli && go build ./...)                                                              |
      | test          | if test -f mix.exs; then mix test; fi                                                                                                                       |
      | no-home-paths | test -z "$(grep -rIlE '/Users/[^/<]+/\|/home/[^/<]+/\|/var/folders/' docs)"                                                                                 |
      | suite         | sh test/suite.sh                                                                                                                                          |
