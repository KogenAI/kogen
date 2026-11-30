Feature: Build commands get a predictable noninteractive environment
  This feature drives a native Build with a scripted provider and no paid model. The parent environment of Kogen sets FORCE_COLOR, NO_COLOR, NPM_CONFIG_PROGRESS and npm_config_progress and a caller sentinel, and the configured checks and the builder shell tool report what they see.

  Scenario: A normal Build gives the check and the shell tool the noninteractive defaults
    Given build-noninteractive-command-environment: a native Build fixture whose parent sets FORCE_COLOR, NO_COLOR, NPM_CONFIG_PROGRESS, npm_config_progress and a caller sentinel
    When build-noninteractive-command-environment: the Build runs to the end
    Then build-noninteractive-command-environment: the Build landed with exit 0 and one new commit
    And build-noninteractive-command-environment: the check and the builder shell tool both saw the documented noninteractive defaults

  Scenario: A normal Build keeps PATH, the caller sentinel and explicit project settings
    Given build-noninteractive-command-environment: a native Build fixture whose parent sets FORCE_COLOR, NO_COLOR, NPM_CONFIG_PROGRESS, npm_config_progress and a caller sentinel
    When build-noninteractive-command-environment: the Build runs to the end
    Then build-noninteractive-command-environment: the Build landed with exit 0 and one new commit
    And build-noninteractive-command-environment: the configured check resolved its tool through the configured PATH and saw the caller sentinel
    And build-noninteractive-command-environment: the project command that sets its own color and npm progress variables kept them

  Scenario: A resumed Build gives its shell tool and checks the same defaults
    Given build-noninteractive-command-environment: a native Build fixture whose parent sets FORCE_COLOR, NO_COLOR, NPM_CONFIG_PROGRESS, npm_config_progress and a caller sentinel
    When build-noninteractive-command-environment: the Build stops after its builder shell command and is resumed with a second shell command
    Then build-noninteractive-command-environment: the first Build stopped and the resume landed with exit 0 and one new commit
    And build-noninteractive-command-environment: the check and the builder shell tool both saw the documented noninteractive defaults

  Scenario: A check that fails for a real reason stays failed with its output
    Given build-noninteractive-command-environment: a native Build fixture with the same parent environment whose only check fails for a real reason
    When build-noninteractive-command-environment: the Build runs with a failing check
    Then build-noninteractive-command-environment: the Build did not land and the failing check output was retained unchanged
    And build-noninteractive-command-environment: the check and the builder shell tool both saw the documented noninteractive defaults

  Scenario: The policy is documented
    Then build-noninteractive-command-environment: docs/configuration.md documents the policy for the four variables
