Feature: Troubleshooting explains the build refusals about approval
  This feature checks docs/troubleshooting.md and the test that keeps it current.

  Scenario: The guide explains the not-approved refusal
    Given troubleshooting-build-needs-current-approval: the troubleshooting guide
    Then troubleshooting-build-needs-current-approval: the not-approved subsection shows the exact refusal line with exit status 5 and the fix

  Scenario: The guide names a landed Intent as a cause
    Given troubleshooting-build-needs-current-approval: the troubleshooting guide
    Then troubleshooting-build-needs-current-approval: the not-approved subsection names a landed Intent as a cause

  Scenario: The guide explains the changed-since-approval refusal
    Given troubleshooting-build-needs-current-approval: the troubleshooting guide
    Then troubleshooting-build-needs-current-approval: the changed-since-approval subsection shows the exact refusal line with exit status 1 and the advice

  Scenario: The document test guards the new text
    Given troubleshooting-build-needs-current-approval: the troubleshooting guide
    Then troubleshooting-build-needs-current-approval: the document test passes on the guide and fails naming each refusal line when it is removed
