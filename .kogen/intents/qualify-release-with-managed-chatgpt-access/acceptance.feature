Feature: The release journey accepts a fresh managed ChatGPT access snapshot
  This feature runs the candidate test/live/real-use.sh offline and without any model, on a fresh run
  home whose ChatGPT login reaches it only through KOGEN_LIVE_CREDENTIALS, as a release runner supplies
  it. The credentials are synthetic. The project repository does not exist, so the script stops at the
  project clone, right after its login checks, and no model request is made. A counting local server
  stands in for ChatGPT.

  Scenario: An ordinary signed-in login still satisfies ChatGPT readiness
    Given qualify-release-with-managed-chatgpt-access: a fresh run home whose ChatGPT login is "ordinary signed-in"
    When qualify-release-with-managed-chatgpt-access: the release real-use script runs until it stops
    Then qualify-release-with-managed-chatgpt-access: the script stops at the missing project repository after its login checks
    And qualify-release-with-managed-chatgpt-access: the transcript ends with these lines:
      | route: chatgpt                                          |
      | ok: kogen provider list shows chatgpt: signed in        |
    And qualify-release-with-managed-chatgpt-access: no request reached the ChatGPT stand-in
    And qualify-release-with-managed-chatgpt-access: no synthetic credential value is in the run folder's files or the script output

  Scenario: A fresh managed access snapshot satisfies ChatGPT readiness and selects the ChatGPT route
    Given qualify-release-with-managed-chatgpt-access: a fresh run home whose ChatGPT login is "fresh managed"
    When qualify-release-with-managed-chatgpt-access: the release real-use script runs until it stops
    Then qualify-release-with-managed-chatgpt-access: the script stops at the missing project repository after its login checks
    And qualify-release-with-managed-chatgpt-access: kogen provider list showed a line starting "chatgpt: managed access snapshot fresh ("
    And qualify-release-with-managed-chatgpt-access: the transcript ends with these lines:
      | route: chatgpt                                                                  |
      | ok: kogen provider list shows chatgpt: managed access snapshot fresh            |
      | ok: the managed ChatGPT snapshot is the run home's own access-only file         |

  Scenario: A fresh managed snapshot's values reach neither the output nor a request
    Given qualify-release-with-managed-chatgpt-access: a fresh run home whose ChatGPT login is "fresh managed"
    When qualify-release-with-managed-chatgpt-access: the release real-use script runs until it stops
    Then qualify-release-with-managed-chatgpt-access: no request reached the ChatGPT stand-in
    And qualify-release-with-managed-chatgpt-access: no synthetic credential value is in the run folder's files or the script output

  Scenario Outline: A managed snapshot that is not fresh, access-only and valid is refused with no fallback
    Given qualify-release-with-managed-chatgpt-access: a fresh run home whose ChatGPT login is "<kind>"
    When qualify-release-with-managed-chatgpt-access: the release real-use script runs until it stops
    Then qualify-release-with-managed-chatgpt-access: the script exits with code 1
    And qualify-release-with-managed-chatgpt-access: kogen provider list showed a line starting "chatgpt: managed access snapshot expired or invalid; owner refresh required"
    And qualify-release-with-managed-chatgpt-access: the transcript ends with these lines:
      | route: chatgpt                                               |
      | FAIL: kogen provider list shows chatgpt: signed in           |
    And qualify-release-with-managed-chatgpt-access: no request reached the ChatGPT stand-in
    And qualify-release-with-managed-chatgpt-access: no synthetic credential value is in the run folder's files or the script output

    Examples:
      | kind                     |
      | expired managed          |
      | refresh-bearing managed  |
      | foreign-provider managed |
      | malformed managed        |

  Scenario: A snapshot linked to other state is refused even when it is fresh
    Given qualify-release-with-managed-chatgpt-access: a fresh run home whose ChatGPT login is "symlinked managed"
    When qualify-release-with-managed-chatgpt-access: the release real-use script runs until it stops
    Then qualify-release-with-managed-chatgpt-access: the script exits with code 1
    And qualify-release-with-managed-chatgpt-access: the transcript ends with these lines:
      | route: chatgpt                                                                  |
      | ok: kogen provider list shows chatgpt: managed access snapshot fresh            |
      | FAIL: the managed ChatGPT snapshot is the run home's own access-only file       |

  Scenario: A refused managed snapshot is not rescued by a Claude Code token
    Given qualify-release-with-managed-chatgpt-access: a fresh run home whose ChatGPT login is "expired managed with Claude Code token"
    When qualify-release-with-managed-chatgpt-access: the release real-use script runs until it stops
    Then qualify-release-with-managed-chatgpt-access: the script exits with code 1
    And qualify-release-with-managed-chatgpt-access: kogen provider list showed a line starting "claude-code: token saved (not verified)"
    And qualify-release-with-managed-chatgpt-access: the transcript ends with these lines:
      | route: chatgpt                                               |
      | FAIL: kogen provider list shows chatgpt: signed in           |
