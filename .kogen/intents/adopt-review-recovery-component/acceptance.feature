Feature: Installed Shape stdout fixture

  Scenario: Keep the installed stdin Shape transcript exact
    When adopt-review-recovery-component: I exercise "A complete request from stdin becomes a ready Intent and nothing is approved" against the installed package
    Then adopt-review-recovery-component: the installed scenario passes in full
    And adopt-review-recovery-component: the fixture differs from the private baseline only by this line after "Scenarios: 3 (3 fail now, 0 pass now)":
      """
      Wrong-implementation control: ran (2 observed step definitions)
      """
