Feature: Installed intent help expectation lists export
  This feature checks that the shared expected intent help page matches the installed CLI's page and that the Go help-page test uses it directly.

  Scenario: The expected intent help rows include export in installed order
    Given fix-installed-intent-help-export-expectation: the shared intent help expectation in the acceptance handlers
    Then fix-installed-intent-help-export-expectation: its command rows are exactly, in order:
      """
        shape <slug> <file|->     Shape an Intent from a request file (- reads stdin)
        refine <slug> <sha256> <file|->  Correct existing files; require fresh approval
        approve <slug> [<hash>]   Show the review card, or approve the Intent
        build <slug>              Build, verify, review and commit the approved Intent
        recover <build-id> --output <directory>  Preserve a protected blocker and clear implementation only
        resume <build-id>         Continue a stopped Build in this checkout
        resume-corrected <build-id> [<plan-sha256>]  Observe a corrected-candidate continuation, or execute it with its plan digest
        list                     List packages and Build attempts
        usage [run-id]          Explain local retained provider usage
        export <run-id> --output <file>  Export a native run trace before cleanup
        inspect <run-id>         Inspect recorded Build evidence
        preflight <slug>         Observe read-only prerequisites
      """
    And fix-installed-intent-help-export-expectation: the export row appears exactly once, between the usage and inspect rows

  Scenario: The four intent usage examples pass against the installed package
    Given fix-installed-intent-help-export-expectation: the shared intent help expectation in the acceptance handlers
    Then fix-installed-intent-help-export-expectation: the four intent usage examples of chapter 09 pass against the installed package

  Scenario: The Go help-page tests use the canonical handlers text directly
    Given fix-installed-intent-help-export-expectation: the Go test sources of the cli package
    Then fix-installed-intent-help-export-expectation: no Go source in the cli package defines or calls exportHelpFixture
    And fix-installed-intent-help-export-expectation: the chapter 09 help-page test passes the canonical handlers text directly
