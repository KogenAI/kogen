Feature: The troubleshooting guide explains the already-shaped refusal
  This feature reads docs/troubleshooting.md and checks the subsection "Intent already shaped".

  Scenario: The guide holds the already-shaped refusal line in a code block
    Given troubleshooting-intent-exists: the troubleshooting guide is read
    Then troubleshooting-intent-exists: the line "intent/exists: <slug> is already shaped; edit its files, or delete .kogen/intents/<slug>/ and shape again" is held in a fenced block of exactly one subsection, which is titled "Intent already shaped"

  Scenario: The subsection sits under the right heading and in the right place
    Given troubleshooting-intent-exists: the troubleshooting guide is read
    Then troubleshooting-intent-exists: the subsection "Intent already shaped" is a child of "Build ids and Intents" and comes directly after "Intent not found" and before "Intent not approved"

  Scenario: The prose gives the exit status and both ways out
    Given troubleshooting-intent-exists: the troubleshooting guide is read
    Then troubleshooting-intent-exists: the prose of "Intent already shaped" names exit status 5 and no other exit status
    And troubleshooting-intent-exists: the prose of "Intent already shaped" says the refusal costs no model time
    And troubleshooting-intent-exists: the prose of "Intent already shaped" says to edit the Intent files and run "kogen intent approve <slug>"
    And troubleshooting-intent-exists: the prose of "Intent already shaped" says to delete the folder ".kogen/intents/<slug>/" and shape again

  Scenario: The prose separates this refusal from pending questions
    Given troubleshooting-intent-exists: the troubleshooting guide is read
    Then troubleshooting-intent-exists: the prose of "Intent already shaped" says pending shaping questions are answered with "kogen intent shape <slug> <file>" and are not refused with this message
    And troubleshooting-intent-exists: the prose of "Intent already shaped" does not tell a reader with pending shaping questions to delete a folder
