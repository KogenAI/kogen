Feature: make check reports every failing check in one run
  This feature runs the repository's make check against temporary check lists, so every failing command is reported in a single run.

  Scenario: All pass
    Given kogen-check-all-failures: a temporary project with the repository check list and stubbed Go tools
    When kogen-check-all-failures: make check runs in the temporary project
    Then kogen-check-all-failures: the exit status is zero
    And kogen-check-all-failures: the summary lists every check command of the repository as PASS

  Scenario: Two failures shown together
    Given kogen-check-all-failures: a temporary project with this check list:
      | echo first-ok                     |
      | echo marker-alpha; exit 3         |
      | printf 'marker-beta' 1>&2; exit 2 |
      | true                              |
    When kogen-check-all-failures: make check runs in the temporary project
    Then kogen-check-all-failures: the exit status is not zero
    And kogen-check-all-failures: the summary lists, in order:
      | PASS | echo first-ok                     |
      | FAIL | echo marker-alpha; exit 3         |
      | FAIL | printf 'marker-beta' 1>&2; exit 2 |
      | PASS | true                              |
    And kogen-check-all-failures: the output "marker-alpha" appears above the summary under the failure line of "echo marker-alpha; exit 3"
    And kogen-check-all-failures: the output "marker-beta" appears above the summary under the failure line of "printf 'marker-beta' 1>&2; exit 2"
    And kogen-check-all-failures: no failure line appears for "echo first-ok"

  Scenario: Later commands still run
    Given kogen-check-all-failures: a temporary project with this check list:
      | exit 5                  |
      | touch ran-two           |
      | touch ran-three; exit 1 |
      | touch ran-four          |
    When kogen-check-all-failures: make check runs in the temporary project
    Then kogen-check-all-failures: the summary lists, in order:
      | FAIL | exit 5                  |
      | PASS | touch ran-two           |
      | FAIL | touch ran-three; exit 1 |
      | PASS | touch ran-four          |
    And kogen-check-all-failures: the file "ran-two" exists in the temporary project
    And kogen-check-all-failures: the file "ran-three" exists in the temporary project
    And kogen-check-all-failures: the file "ran-four" exists in the temporary project
