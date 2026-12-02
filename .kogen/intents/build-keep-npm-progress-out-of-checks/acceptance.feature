Feature: Caller-owned npm progress in the Build command environment
  Studio Build 524b4ece on signed Studio main 2c06eae failed its baseline mix test before the browser installer or lock-race control: even a clean caller produced two inherited false settings. A local shell child stands in for that non-npm subprocess. A dash in the table means absent, not an empty value.

  Scenario: A baseline check, builder shell and resumed commands see only the caller's progress settings or their own assignments
    Given build-keep-npm-progress-out-of-checks: an approved native Build with a non-npm check and neither progress key in the caller
    When build-keep-npm-progress-out-of-checks: the Build stops after its shell and resumes with caller values "parent-upper" and "parent-lower" and command values "command-upper" and "command-lower"
    Then build-keep-npm-progress-out-of-checks: the non-npm children report the following environments in key order
      | child      | NPM_CONFIG_PROGRESS | npm_config_progress | FORCE_COLOR | NO_COLOR |
      | check      | -                   | -                   | -           | 1        |
      | build      | -                   | -                   | -           | 1        |
      | resume     | parent-upper        | parent-lower        | -           | 1        |
      | assignment | command-upper       | command-lower       | -           | 1        |
