Feature: Derive valid short Intent identities
  This feature exercises the installed CLI with a loopback scripted provider and isolated Git projects.

  Scenario: Report every malformed slug problem
    Given kogen-derive-valid-slug-instead-of-refusing: an isolated CLI project
    When kogen-derive-valid-slug-instead-of-refusing: I shape with "Bad_slug--name"
    Then kogen-derive-valid-slug-instead-of-refusing: all slug problems are reported with suggestion "bad-slug-name"
      | uppercase |
      | '_' |
      | double dash |

  Scenario: Publish the supplied formerly refused slug
    Given kogen-derive-valid-slug-instead-of-refusing: an isolated CLI project
    When kogen-derive-valid-slug-instead-of-refusing: I shape with "kogen-coordinator-reject-dangling-local-configuration-links"
    Then kogen-derive-valid-slug-instead-of-refusing: a short Intent is published and reported

  Scenario: Land and resume using the original long slug
    Given kogen-derive-valid-slug-instead-of-refusing: an isolated CLI project
    When kogen-derive-valid-slug-instead-of-refusing: I shape with "kogen-coordinator-reject-dangling-local-configuration-links-for-job-a"
    Then kogen-derive-valid-slug-instead-of-refusing: shaping "kogen-coordinator-reject-dangling-local-configuration-links-for-job-b" produces a different stable Intent
    And kogen-derive-valid-slug-instead-of-refusing: the second Intent can be blocked and recovered with its settled identity
    And kogen-derive-valid-slug-instead-of-refusing: the Intent can be approved built and resumed through the original slug
