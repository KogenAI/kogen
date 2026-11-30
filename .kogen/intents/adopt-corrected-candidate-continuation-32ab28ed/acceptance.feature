Feature: Corrected-candidate continuation through the assembled CLI
  This feature drives the packaged kogen in a disposable Git repository with a scripted provider and a native Build that stopped as no_progress. The caller corrects the tree, finds the correction command on the `kogen intent` help page (the command that takes a Build id and an optional plan SHA-256), observes the correction plan with only the Build id and then executes it with the Build id and the plan digest it printed.

  Scenario: Preparing a correction is a read of the original Build and the corrected tree
    When adopt-corrected-candidate-continuation-32ab28ed: a native Build stops as no_progress and the caller corrects app.txt and prepares the correction
    Then adopt-corrected-candidate-continuation-32ab28ed: the prepare command printed the plan and its digest, was repeatable, is documented in help and had no effect

  Scenario: A plan authorized by its exact digest runs original checks and a fresh review and lands one commit
    When adopt-corrected-candidate-continuation-32ab28ed: the caller executes the correction with the digest of its prepared plan
    Then adopt-corrected-candidate-continuation-32ab28ed: one new commit landed with fresh checks and review, no builder round, and the original Build is unchanged

  Scenario Outline: A correction with a malformed or different digest or a changed state is refused before any effect
    When adopt-corrected-candidate-continuation-32ab28ed: the caller attempts the correction in the case "<case>"
    Then adopt-corrected-candidate-continuation-32ab28ed: the attempt is a "<kind>" refusal with exit "<exit>" before any effect

    Examples:
      | case              | kind    | exit    |
      | malformed-digest  | usage   | 2       |
      | wrong-digest      | refusal | nonzero |
      | substituted-tree  | refusal | nonzero |
      | changed-protected | refusal | nonzero |

  Scenario: Ordinary resume still continues the original same-tree Build
    When adopt-corrected-candidate-continuation-32ab28ed: the caller resumes the stopped Build in the case "same-tree"
    Then adopt-corrected-candidate-continuation-32ab28ed: the ordinary resume continued the Build and landed one commit

  Scenario: Ordinary resume still refuses a changed tree
    When adopt-corrected-candidate-continuation-32ab28ed: the caller resumes the stopped Build in the case "changed-tree"
    Then adopt-corrected-candidate-continuation-32ab28ed: the ordinary resume refused the changed tree before any effect
