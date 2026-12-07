Feature: Provider and role claims in the providers guide need evidence
  This feature covers the provider and role cells of docs/providers.md, its QwenCloud section, one sentence of docs/configuration.md and the Go test that enforces them.

  Scenario: Every provider and role cell says one fixed state
    Then docs-provider-role-claims-need-evidence: the eighteen provider and role cells of the providers page hold the fixed states

  Scenario: The QwenCloud section and the evidence links are as fixed
    Then docs-provider-role-claims-need-evidence: the QwenCloud section and every Studio link of the providers page are as fixed

  Scenario: The configuration page says what evidence the default review model has
    Then docs-provider-role-claims-need-evidence: the configuration page has the default review model sentence directly after the defaults line

  Scenario: The providers guide Go test rejects over-claims
    When docs-provider-role-claims-need-evidence: the Go test binary of the providers guide is compiled
    Then docs-provider-role-claims-need-evidence: the providers guide Go tests pass on the page and fail on each over-claiming page
