Feature: The troubleshooting guide explains the build head-moved refusal
  This feature reads docs/troubleshooting.md and runs the existing document test of cli/facts_test.go.

  Scenario: The guide shows the exact head-moved refusal line
    Given troubleshooting-build-head-moved: the troubleshooting guide is read
    Then troubleshooting-build-head-moved: the subsection "HEAD moved during a Build" comes directly after "Intent changed after approval" and before "Inspect outside a project"
    And troubleshooting-build-head-moved: that subsection contains the refusal line "candidate/head_moved: HEAD moved from <a8> to <b8> during the Build; nothing was committed" in a fenced block
    And troubleshooting-build-head-moved: that subsection names exit status 1 and no other exit status

  Scenario: The guide explains the two hashes and the uncommitted result
    Given troubleshooting-build-head-moved: the troubleshooting guide is read
    Then troubleshooting-build-head-moved: that subsection says "<a8>" is the first 8 characters of "the HEAD recorded when the Build started"
    And troubleshooting-build-head-moved: that subsection says "<b8>" is the first 8 characters of "the HEAD found at commit time"
    And troubleshooting-build-head-moved: that subsection says the Build committed nothing

  Scenario: The guide gives the next step
    Given troubleshooting-build-head-moved: the troubleshooting guide is read
    Then troubleshooting-build-head-moved: that subsection tells the reader to look at the commits that moved HEAD and then run "kogen intent build <slug>" in a fenced sh block
    And troubleshooting-build-head-moved: that subsection does not tell the reader to approve again or resume the Build

  Scenario: The document test guards the new subsection
    Given troubleshooting-build-head-moved: a scratch copy of the cli and docs folders
    When troubleshooting-build-head-moved: the document test runs on the copy
    Then troubleshooting-build-head-moved: the document test passes and the copied guide holds "candidate/head_moved: HEAD moved from <a8> to <b8> during the Build; nothing was committed"
    When troubleshooting-build-head-moved: the line "candidate/head_moved: HEAD moved from <a8> to <b8> during the Build; nothing was committed" is deleted from the copied guide and the document test runs
    Then troubleshooting-build-head-moved: the document test fails with output naming "candidate/head_moved: HEAD moved from <a8> to <b8> during the Build; nothing was committed"
