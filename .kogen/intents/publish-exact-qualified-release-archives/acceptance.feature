Feature: Publish exact qualified release archives
  This feature checks that a signed final tag publishes exactly the qualified candidate archives and refuses anything else.

  Scenario: A valid exact candidate set is published once
    Given publish-exact-qualified-release-archives: a signed candidate set for the exact source
    When publish-exact-qualified-release-archives: the uploader publishes the final tag
    Then publish-exact-qualified-release-archives: the uploader exits 0 and prints "published <tag>"
    And publish-exact-qualified-release-archives: the release holds exactly the six candidate files with their candidate hashes, was created as a draft and was published once as the last change
    And publish-exact-qualified-release-archives: every request carried only the job token

  Scenario: An existing draft is resumed instead of recreated
    Given publish-exact-qualified-release-archives: a signed candidate set for the exact source
    And publish-exact-qualified-release-archives: a draft release for the final tag that already holds the first 2 required assets
    When publish-exact-qualified-release-archives: the uploader publishes the final tag
    Then publish-exact-qualified-release-archives: the uploader exits 0 and prints "published <tag>"
    And publish-exact-qualified-release-archives: no release was created and only the missing files were uploaded
    And publish-exact-qualified-release-archives: the release holds exactly the six candidate files with their candidate hashes, was created as a draft and was published once as the last change

  Scenario Outline: A candidate set that is not exact and qualified is refused before any release change
    Given publish-exact-qualified-release-archives: a candidate set with the defect "<defect>"
    When publish-exact-qualified-release-archives: the uploader publishes the final tag
    Then publish-exact-qualified-release-archives: the uploader refuses with "<refusal>" and exit 1
    And publish-exact-qualified-release-archives: no release was created, changed or published

    Examples:
      | defect                    | refusal    |
      | wrong-source              | source     |
      | wrong-run                 | run        |
      | wrong-workflow            | workflow   |
      | foreign-repository        | repository |
      | wrong-artifact            | artifact   |
      | unsigned-tag              | signature  |
      | wrong-signer              | signer     |
      | tampered-asset            | asset      |
      | missing-darwin-proof      | proof      |
      | linux-proof-not-pass      | proof      |
      | unexpected-manifest-field | manifest   |

  Scenario: The exact candidate artifact downloads with an existing gh login
    Given publish-exact-qualified-release-archives: a signed candidate set for the exact source
    When publish-exact-qualified-release-archives: the exact candidate artifact is downloaded using an existing gh login
    Then publish-exact-qualified-release-archives: the output folder holds exactly the six candidate files with their candidate bytes
    And publish-exact-qualified-release-archives: the download printed the sha256 of all six files
    And publish-exact-qualified-release-archives: gh was asked only for its stored token and never to log in
    And publish-exact-qualified-release-archives: the token appears in no output and no downloaded file
    And publish-exact-qualified-release-archives: every request carried only the job token

  Scenario: Download without any read credential stops without a login prompt
    Given publish-exact-qualified-release-archives: a signed candidate set for the exact source
    When publish-exact-qualified-release-archives: the candidate artifact is downloaded with no read credential available
    Then publish-exact-qualified-release-archives: the download refuses with no GitHub read credential and exit 1
    And publish-exact-qualified-release-archives: gh was never asked to log in
    And publish-exact-qualified-release-archives: the GitHub API saw no request
    And publish-exact-qualified-release-archives: nothing was written to the output folder

  Scenario: A download for a different source commit is refused
    Given publish-exact-qualified-release-archives: a signed candidate set for the exact source
    When publish-exact-qualified-release-archives: the candidate artifact is downloaded for a different source commit
    Then publish-exact-qualified-release-archives: the uploader refuses with "run" and exit 1
    And publish-exact-qualified-release-archives: nothing was written to the output folder

  Scenario: Source acceptance creates no tag
    Given publish-exact-qualified-release-archives: the recorded tags of this checkout
    And publish-exact-qualified-release-archives: a signed candidate set for the exact source
    When publish-exact-qualified-release-archives: the uploader publishes the final tag
    Then publish-exact-qualified-release-archives: the tags of this checkout are unchanged

  Scenario: The existing install checks, PR check and job set are preserved
    Given publish-exact-qualified-release-archives: the release workflow of this checkout
    Then publish-exact-qualified-release-archives: the workflow keeps exactly the jobs build, draft-release, install-check and pr-check
    And publish-exact-qualified-release-archives: the install check still covers the four native runners and the same install, version and help checks
    And publish-exact-qualified-release-archives: pr-check still builds and installs on ubuntu-24.04 only

  Scenario: The release workflow separates candidate packaging from final publishing
    Given publish-exact-qualified-release-archives: the release workflow of this checkout
    Then publish-exact-qualified-release-archives: the workflow triggers on final v* tags, on a distinct candidate tag pattern and on pull requests only
    And publish-exact-qualified-release-archives: build and install-check run only for candidate tags and package once with the final version string
    And publish-exact-qualified-release-archives: the candidate run records its run ID and its immutable artifact ID
    And publish-exact-qualified-release-archives: draft-release runs only for final tags, does not rebuild and publishes only through the uploader entrypoint
    And publish-exact-qualified-release-archives: the only secret any job uses is the job GITHUB_TOKEN and no other job can write or publish

  Scenario: The entrypoint and the pinned release signer are documented and tracked
    Then publish-exact-qualified-release-archives: docs/release-process.md documents the draft-release entrypoint and the download command
    And publish-exact-qualified-release-archives: the only signer key file under packaging has the fingerprint "8037246759DA5C84FC1F9502CC835218E2C6F2E5"
