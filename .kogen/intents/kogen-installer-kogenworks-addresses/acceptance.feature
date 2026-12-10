Feature: The installer builds its release addresses from KogenWorks
  This feature covers packaging/install-kogen.sh, whose latest-release page, GitHub API address,
  help text and download base name the KogenWorks organisation. Go module paths stay as they are.

  Scenario: Release addresses renamed
    Given kogen-installer-kogenworks-addresses: the installer packaging/install-kogen.sh in the project checkout
    When kogen-installer-kogenworks-addresses: I run grep -n KogenAI on the installer
    Then kogen-installer-kogenworks-addresses: grep prints nothing
    And kogen-installer-kogenworks-addresses: the installer names KogenWorks/kogen in its latest-release page, API address, help text and download base

  Scenario: Module paths untouched
    Given kogen-installer-kogenworks-addresses: the installer packaging/install-kogen.sh in the project checkout
    When kogen-installer-kogenworks-addresses: I compare packaging/sync-kogen-loop.sh and every go.mod with the committed tree
    Then kogen-installer-kogenworks-addresses: those files are unchanged
    And kogen-installer-kogenworks-addresses: the sync script still names the github.com/KogenAI/kogen-loop module while the installer no longer names KogenAI

  Scenario: Existing checks
    Given kogen-installer-kogenworks-addresses: the installer packaging/install-kogen.sh in the project checkout
    When kogen-installer-kogenworks-addresses: I run the installer with no options and a recording curl that reports release v9.9.9
    Then kogen-installer-kogenworks-addresses: curl was asked only for the KogenWorks latest-release page and that release's archive and SHA256SUMS
    When kogen-installer-kogenworks-addresses: I run the installer with no options and a recording curl whose latest-release page and API answer HTTP 503
    Then kogen-installer-kogenworks-addresses: the failure output and the API request name KogenWorks/kogen and the installer exits 1
