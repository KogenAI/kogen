Feature: Build context test fixtures use canonical paths
  This feature runs the existing focused Build context tests of cli/run_test.go with different temporary roots and with changed production behavior, and checks the test file itself.

  Scenario: A real temporary directory
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    When test-build-context-canonical-paths: the focused tests run with a real temporary directory
    Then test-build-context-canonical-paths: all six focused tests passed

  Scenario: A symlinked parent temporary directory
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    When test-build-context-canonical-paths: the focused tests run with a temporary directory reached through a symlinked parent
    Then test-build-context-canonical-paths: all six focused tests passed

  Scenario: The ordinary temporary root of this platform
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    When test-build-context-canonical-paths: the focused tests run with the ordinary temporary root of this platform
    Then test-build-context-canonical-paths: the platform and the go test result are reported

  Scenario: Production names the aliased spelling of the working directory
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    When test-build-context-canonical-paths: the focused tests run through a symlinked parent while production has "the aliased spelling of the working directory"
    Then test-build-context-canonical-paths: the test "TestBuildContextRefusalNamesAbsolutePathWhenMissing" fails

  Scenario: Production names a directory that is not the working directory
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    When test-build-context-canonical-paths: the focused tests run through a symlinked parent while production has "a path in a different directory"
    Then test-build-context-canonical-paths: the test "TestBuildContextRefusalNamesAbsolutePathWhenMissing" fails

  Scenario: A changed cause still fails
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    When test-build-context-canonical-paths: the focused tests run through a symlinked parent while production has "a different cause text"
    Then test-build-context-canonical-paths: the test "TestBuildContextRefusalNamesAbsolutePathWhenMissing" fails

  Scenario: A changed exit code still fails
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    When test-build-context-canonical-paths: the focused tests run through a symlinked parent while production has "exit code 3"
    Then test-build-context-canonical-paths: the test "TestBuildContextRefusalStatesTheByteLimit" fails

  Scenario: A changed byte boundary still fails
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    When test-build-context-canonical-paths: the focused tests run through a symlinked parent while production has "a limit one byte short"
    Then test-build-context-canonical-paths: the test "TestBuildContextAcceptsFileOfExactlyTheByteLimit" fails

  Scenario: Fixture paths are derived, not hard-coded or skipped
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    Then test-build-context-canonical-paths: the test file neither hard-codes a platform path nor skips a platform

  Scenario: The byte boundary and every control case are kept
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    Then test-build-context-canonical-paths: the test file keeps every control case

  Scenario: Production code and the build stay unchanged outside the test file
    Given test-build-context-canonical-paths: the kogen command line package and its tests are present
    Then test-build-context-canonical-paths: no cli file other than the run test file differs from the base commit
