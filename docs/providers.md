# Providers

This page compares every provider name that `kogen provider login` accepts. The names come from `cli/main.go`, and a Go test in `cli/` fails when a name is missing from the table.
For `chatgpt`, `supergrok`, `opencode-go`, `anthropic`, `claude-code` and `qwencloud`, each role entry begins with one of three states: `configurable` means the role can be set without claiming a tested connection or qualification; `connection tested` means a recorded run tested the connection and the cell links its evidence; `role verified` means the cell names an existing qualification record with the exact provider/model and effort.
A qualification record is not a promise of access or availability; it names the exact evidence behind one role.

| Provider | Account or key needed | Roles verified | Built in or custom endpoint | Setup |
| --- | --- | --- | --- | --- |
| `chatgpt` | ChatGPT account, browser sign-in | role verified: Shape: verified (`spec/reference/model-family-qualification.md`, `chatgpt/gpt-6.1-sol`, `high`); role verified: Build: verified (`spec/reference/model-family-qualification.md`, `chatgpt/gpt-6.1-sol`, `medium`); role verified: Review: verified (`spec/reference/model-family-qualification.md`, `chatgpt/gpt-6.1-sol`, `high`) | Built in | [Sign in](getting-started.md#2-sign-in) |
| `supergrok` | SuperGrok subscription | configurable: Shape; configurable: Build; configurable: Review | Built in | [Sign in](getting-started.md#2-sign-in) |
| `opencode-go` | OpenCode Go subscription | configurable: Shape; configurable: Build; configurable: Review | Built in | [Sign in](getting-started.md#2-sign-in) |
| `anthropic` | Anthropic API key on stdin | configurable: Shape; configurable: Build; role verified: Review: verified (`spec/reference/model-family-qualification.md`, `anthropic/claude-sonnet-5-5`, `medium`) | Built in | [Sign in](getting-started.md#2-sign-in) |
| `claude-code` | Claude subscription, signed in through Kogen's pinned Claude Code | configurable: Shape; configurable: Build; configurable: Review | Built in | [Sign in](getting-started.md#2-sign-in) |
| `qwencloud` | QwenCloud API key (Token Plan or pay-as-you-go) | configurable: Shape; connection tested: Build ([Lab run, qwen4-max at medium, 2026-11-18](https://app.kogen.studio/workspaces/optimum/projects/kogen/documents/qwen-build-vs-sonnet-20261118)); configurable: Review | Custom endpoint | [QwenCloud](#qwencloud) |
| `openai-compatible` | Base URL and key of the host | Shape: not qualified; Build: not qualified; Review: not qualified | Custom endpoint | [openai-compatible](#openai-compatible) |
| `messages-compatible` | Base URL and key of the host | Shape: not qualified; Build: not qualified; Review: not qualified | Custom endpoint | [messages-compatible](#messages-compatible) |

## Credential states

The CLI shows three separate states with exactly these labels, the same ones Kogen.dev uses:

- `key saved` means a credential is stored locally.
- `connection tested` means a minimal request to the configured endpoint succeeded (HTTP status and a well-formed reply) at a recorded time.
- `role verified` means the provider and model are listed with a qualification record for that role in docs/providers.md.

`kogen provider list` prints, after its status lines, one `states <provider>: ...` line per provider and one `states role <shape|build|review> (<provider>, <model>): ...` line per role of `.kogen/models.yaml`, each with the labels that hold joined by `; ` or `none`. `connection tested` is followed by the recorded time. `role verified` is read only from the table above, never from a test result, and is shown only for roles.
`kogen provider test openai-compatible` is the opt-in connection test: one short streaming request without tools to the `base_url` of the first role that uses `openai-compatible`, sent only to the origin the key is saved for. It prints `connection tested <time> (HTTP <status>)`, or `connection test failed, class: <class>` and exits 4, with the class `auth`, `endpoint`, `timeout` or `malformed reply`. It records the result next to the login in `~/.kogen/credentials`, never in the repository, and a failed test drops an earlier `connection tested`. Shape, Build and Review never run it.

## openai-compatible

`openai-compatible` talks to a host you choose. Kogen has no qualification record for any compatible host, so every role of this provider is not qualified, whatever the host advertises.
Run `kogen provider login openai-compatible`, enter the base URL on line 1 and the key on line 2, then set the role in `.kogen/models.yaml` with `provider: openai-compatible`, a `base_url`, a `model` and an `effort`.
See [configuration.md](configuration.md) for the lineup file.

### QwenCloud

experimental: Build connection tested in Lab with Claude Review (qwen4-max, medium); Shape and Review not qualified

The Build evidence behind this label came through the fleet proxy, so the direct public-install Build is still under test.

Build evidence: [Lab run 2026-11-18, qwen4-max at medium: 8 of 8 Builds landed, 97 of 104 hidden checks, 3 of 8 passing every check, about twice the Sonnet time, revision 6](https://app.kogen.studio/workspaces/optimum/projects/kogen/documents/qwen-build-vs-sonnet-20261118)

Shape and Review are not qualified: [providers role screen 2026-11-20](https://app.kogen.studio/workspaces/optimum/projects/kogen/documents/providers-role-screen-20261120)

The label above is not a qualification record. No file in this repository records it, so the table keeps every role of `openai-compatible` as not qualified.

Setup, guided: run `kogen provider login` on an interactive terminal and choose QwenCloud.

1. It asks `Token Plan or pay-as-you-go?`. Token Plan uses the base URL below; pay-as-you-go uses the Singapore one.
2. For Token Plan it prints one warning that the plan's terms restrict automation and non-interactive batch use.
3. It asks only for the key (`API key:`, never echoed), then prints the lineup it would write and asks `Save this login and lineup? [y/N]`.
4. Only `y` saves: the key as the `openai-compatible` login bound to the base URL's origin, and this build role in `.kogen/models.yaml`, with the shape and review roles left as they are. Any other answer saves nothing.

```yaml
build: {provider: openai-compatible, base_url: https://token-plan.maas.qwencloudapi.com/compatible-mode/v1, model: qwen4-max, effort: medium}
```

Effort `high` is configurable and untested for Build.
The guided flow writes effort `high`; you can change it to `medium`. The Singapore pay-as-you-go base URL is `https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1`.

The direct form is unchanged for scripts and agents: `kogen provider login openai-compatible` reads the base URL on line 1 and the key on line 2 from stdin, and you add the role to `.kogen/models.yaml` yourself.
The guided flow makes no network call, except that after saving it asks `Run a connection test now? [y/N]` (default no; only `y` runs the test) and then prints the three states of the build role.

Honesty note: Token Plan terms restrict automation and non-interactive batch use, so read them before you choose between a Token Plan and pay-as-you-go.
The pay-as-you-go URL is configurable and has not been tested through Kogen.
The Chat Completions route streams its reply, and a first byte that arrives 60 seconds late is still waited for.

## messages-compatible

experimental: an explicit streamed Messages wire sent only to the role's `base_url`; no profile qualifies it, so every role of this provider is not qualified.

`messages-compatible` is the opt-in login for the experimental streamed Messages adapter. It stays out of every default lineup and out of the `kogen init` choices, and the guided Advanced setup does not offer it.
Run `kogen provider login messages-compatible`, enter the base URL on line 1 and the key on line 2, the way `openai-compatible` does.
The login saves a credential of its own, bound to the HTTPS origin of that base URL, outside the repository under `~/.kogen/credentials`; it never reuses or overwrites the `openai-compatible` or `anthropic` credential, and the key is never printed.
`kogen provider list` shows the `messages-compatible` line with its own login state and the label `(experimental)` once a login is saved; with no login the line is absent.
A role with `provider: messages-compatible` and no saved login fails before any request, naming `kogen provider login messages-compatible`; there is no fallback to another provider.

Set the role in `.kogen/models.yaml` with `provider: messages-compatible`, a `base_url`, a `model` and an `effort`.
The host below is a configurable placeholder example, not a verified endpoint; no QwenCloud endpoint is documented for this route because none is verified for an intended account and region.
See [configuration.md](configuration.md) for the lineup file.

```yaml
build: {provider: messages-compatible, base_url: https://messages.example.com, model: your-model, effort: high}
```