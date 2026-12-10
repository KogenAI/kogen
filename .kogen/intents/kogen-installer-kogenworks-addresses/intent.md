# Point the installer at KogenWorks addresses

Slug: kogen-installer-kogenworks-addresses
Model: not applicable — the change swaps constant address strings in a shell script and has no state
Acceptance:
- .kogen/intents/kogen-installer-kogenworks-addresses/acceptance.feature
- features/steps/kogen-installer-kogenworks-addresses__steps.js

The GitHub organisation was renamed from KogenAI to KogenWorks. `packaging/install-kogen.sh` must build every release address from `KogenWorks/kogen` instead of `KogenAI/kogen`: the latest-release page, the GitHub API address, the help text and the download base. Nothing else changes: Go module paths (`github.com/KogenAI/...`) stay as they are, so `packaging/sync-kogen-loop.sh` and every `go.mod` are left unchanged. Nothing is retired or added.

## Decisions
- Every release address in `packaging/install-kogen.sh` uses `KogenWorks/kogen`: the latest-release page, the API address, the help text (including the `install-kogen.sh` example command inside it) and the download base; after the edit `grep -n 'KogenAI' packaging/install-kogen.sh` prints nothing. (evidence: packaging/install-kogen.sh) (source: request)
- `packaging/sync-kogen-loop.sh` and every `go.mod` are unchanged, because Go module paths are a separate change. (evidence: packaging/sync-kogen-loop.sh) (source: request)
- Acceptance runs the installer through the real entry point (`sh packaging/install-kogen.sh` with no options) with a recording `curl` on PATH that logs the addresses asked for and reaches no network, instead of the live network. (evidence: packaging/install-kogen.sh; .kogen/project.yaml) (source: request)
- The older `k-install-latest` scenarios and their fake (`features/steps/k_install_latest_fake.cjs`) still hard-code KogenAI paths; they are not among the configured checks, so they are out of scope and left unchanged. (evidence: features/steps/k_install_latest_fake.cjs; .kogen/project.yaml) (assumption: the owner accepts that the historical k-install-latest feature, which no configured check runs, keeps its KogenAI fixtures) (source: request)
- Every release address in packaging/install-kogen.sh uses KogenWorks/kogen (latest page, API, help text, download base) (decision: D1, round 1) (constraint: grep -n 'KogenAI' packaging/install-kogen.sh prints nothing) (evidence: packaging/install-kogen.sh) (source: request)
- packaging/sync-kogen-loop.sh and every go.mod stay unchanged (decision: D2, round 1) (constraint: Go module paths are a separate change) (evidence: packaging/sync-kogen-loop.sh) (source: request)
- Acceptance drives the installer with a recording curl on PATH instead of the live network (decision: D3, round 1) (evidence: packaging/install-kogen.sh; .kogen/project.yaml) (assumption: A scratch clone run showed correct overlay passes all 3 scenarios and each wrong overlay fails its named scenario; Kogen readiness is authoritative.) (source: request)
- Historical k-install-latest fake and feature keep KogenAI paths and are out of scope (decision: D4, round 1) (evidence: features/steps/k_install_latest_fake.cjs; .kogen/project.yaml) (assumption: The owner must accept that no configured check runs the k-install-latest feature, so it will go stale.) (source: request)

## Source comparison
- Build item 1 (every release address in `packaging/install-kogen.sh` uses `KogenWorks/kogen`): addressed by the scenario "Release addresses renamed" (grep prints nothing, and the four addresses are present with KogenWorks) and exercised end to end in "Existing checks".
- Acceptance 2 (`packaging/sync-kogen-loop.sh` and every `go.mod` unchanged): addressed by the scenario "Module paths untouched".
- Acceptance 3 (checks in `.kogen/project.yaml` pass unchanged): the configured checks run unchanged; the scenario "Existing checks" additionally proves the installer still resolves the latest release, downloads its archive and SHA256SUMS, and reports failures, now through KogenWorks addresses.
- Omitted by the request: Go module paths, `cli/go.mod`, and the historical `k-install-latest` fixtures (D4).

## Tests
- Release addresses use KogenWorks/kogen and no KogenAI remains in the installer: scenario "Release addresses renamed" in the acceptance feature (scenario)
- Module paths and sync-kogen-loop.sh stay unchanged: scenario "Module paths untouched" (scenario)
- The installer still works end to end against the renamed addresses (redirect success path and both-lookups-failed help text): scenario "Existing checks" (scenario)
- Configured checks in .kogen/project.yaml keep passing: the existing configured checks (existing)

## Feasibility
- none
