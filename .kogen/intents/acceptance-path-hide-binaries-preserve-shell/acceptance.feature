Feature: Hide only selected executables on the acceptance PATH

  Scenario: Merged bin aliases share the hidden tools and the shell
    Given acceptance-path-hide-binaries-preserve-shell: a "merged" tool layout
    When acceptance-path-hide-binaries-preserve-shell: the world hides the selected names
    Then acceptance-path-hide-binaries-preserve-shell: a fresh command reports
      """
      node missing
      go missing
      fixture sh
      fixture cat
      payload
      """

  Scenario: Hide an ordinary tool without losing its neighbor
    Given acceptance-path-hide-binaries-preserve-shell: a "ordinary" tool layout
    When acceptance-path-hide-binaries-preserve-shell: the world hides the selected names
    Then acceptance-path-hide-binaries-preserve-shell: a fresh command reports
      """
      node missing
      fixture git
      """
