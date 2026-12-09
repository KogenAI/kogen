Feature: The troubleshooting guide explains the model-free recheck refusal
  This feature reads docs/troubleshooting.md and runs the existing document test of cli/facts_test.go.

  Scenario: The guide holds the recheck refusal line in a code block. Read docs/troubleshooting.md and find the subsection headed `Recheck unavailable`
    Given troubleshooting-recheck-unavailable: the troubleshooting guide is read
    Then troubleshooting-recheck-unavailable: the subsection "Recheck unavailable" holds one plain fenced block with exactly the line "intent/recheck_unavailable: contract_review is unavailable for model-free recheck; retained findings are not a new verdict"

  Scenario: The subsection sits under the right heading and in the right place. Read the headings of docs/troubleshooting.md in order
    Given troubleshooting-recheck-unavailable: the troubleshooting guide is read
    Then troubleshooting-recheck-unavailable: the subsection "Recheck unavailable" is a third-level heading under "Build ids and Intents", after "HEAD moved during a Build" and before "Inspect outside a project"

  Scenario: The prose gives the exit status and the gate it applies to. Read the prose of the subsection
    Given troubleshooting-recheck-unavailable: the troubleshooting guide is read
    Then troubleshooting-recheck-unavailable: the prose of that subsection says exit status 3 and no other exit status
    Then troubleshooting-recheck-unavailable: the prose of that subsection names the gate "contract_review"
    Then troubleshooting-recheck-unavailable: the prose of that subsection says no model request is made
    Then troubleshooting-recheck-unavailable: the prose of that subsection says a retained finding is listed with its scenario and evidence

  Scenario: The prose points to the way out. Read the prose of the subsection
    Given troubleshooting-recheck-unavailable: the troubleshooting guide is read
    Then troubleshooting-recheck-unavailable: the prose of that subsection names "kogen intent shape <slug> --revise" as the next command
    Then troubleshooting-recheck-unavailable: the prose of that subsection says the gate "wrong_implementation" is the default and can be rechecked without a model
    Then troubleshooting-recheck-unavailable: the subsection does not tell the reader to retry the recheck of "contract_review"
    Given troubleshooting-recheck-unavailable: a scratch copy of the cli and docs folders
    When troubleshooting-recheck-unavailable: the document test runs on the copy
    Then troubleshooting-recheck-unavailable: the document test passes and the copied guide holds "intent/recheck_unavailable: contract_review is unavailable for model-free recheck; retained findings are not a new verdict"
    When troubleshooting-recheck-unavailable: the line "intent/recheck_unavailable: contract_review is unavailable for model-free recheck; retained findings are not a new verdict" is deleted from the copied guide and the document test runs
    Then troubleshooting-recheck-unavailable: the document test fails with output naming "intent/recheck_unavailable: contract_review is unavailable for model-free recheck; retained findings are not a new verdict"
