# Troubleshooting

Each entry gives the exact message, what it means and the next command. `<path>`, `<root>`, `<name>`, `<email>` and `<id>` stand for your own values.
`kogen version` prints `kogen v0.1.0-dev.<sha> (<date>)`; quote it when you report a problem.

## Before a command can run

### Not a Git repository

```
environment/not_a_git_repo: <path>; run git init first
```

You ran the command outside a Git repository. Change into your project, or start one:

```sh
git init
```

### No Git identity

```
environment/git_identity_missing: no Git user.name and user.email; run git config user.name "<name>" and git config user.email "<email>" (global or repository)
```

Kogen commits with your Git identity, and Git has none. Run both commands from the message.

### Not initialised

```
environment/not_initialized: <root> has no .kogen/project.yaml; run kogen init
```

The project has no Kogen configuration yet. Run `kogen init` in the repository.

### Not signed in

```
provider/login: not signed in; run kogen provider login for a supported provider
```

A role needs a login you have not saved. The refusal is several lines: this one, then lines naming the routes.
Sign in with your browser, or with no browser pipe an Anthropic API key on standard input:

```sh
kogen provider login chatgpt
printf '%s' "$ANTHROPIC_API_KEY" | kogen provider login anthropic
```

`kogen init` needs only one signed-in route; it does not need ChatGPT when another route is available.

### Context file refused

```
intent/context_unavailable: /tmp/work/absent.txt: not found
```

`kogen intent build <slug> --context <file>` refuses with exit code 2, before any provider request or repository work. The line names the absolute path of the file, resolved against the folder where you ran `kogen` (not `--project`), and one cause, the first that applies:

- `not found`: the path does not exist.
- `not a regular file`: it exists but is a directory, a socket or another non-file.
- `unreadable`: the file cannot be opened or read.
- `larger than 262144 bytes`: the file is over the limit; exactly 262144 bytes is accepted.
- `not valid UTF-8`: the file is not text.
- `blank`: the file is empty or only whitespace.

Fix the file, or pass the path of another one.

## Build ids and Intents

### Not a Build id

```
candidate/recovery_unsupported: "<id>" is not a Build id; a Build id is 8 lowercase hexadecimal characters, such as 0a1b2c3d; kogen intent list lists Build attempts
candidate/resume_unsupported: "<id>" is not a Build id; a Build id is 8 lowercase hexadecimal characters, such as 0a1b2c3d; kogen intent list lists Build attempts
```

`kogen intent recover`, `kogen intent resume` and `kogen intent resume-corrected` take a Build id, not an Intent slug. Find the id:

```sh
kogen intent list
```

### Intent not found

```
intent/not_found: Intent does not exist: is-even (looked in .kogen/intents/is-even)
  kogen intent list shows existing Intents; ...
```

`kogen intent shape --revise`, `approve` and `build` print this when no Intent has that slug. The first line names the slug and the folder searched. The indented line starting `kogen intent list shows existing Intents;` also names the command that shapes a new Intent, and an indented `did you mean:` line follows when a similar Intent exists.
Run `kogen intent list` to see the Intents and Build attempts of the project, and check the slug and the folder you are in.

### Intent already shaped

```
intent/exists: <slug> is already shaped; edit its files, or delete .kogen/intents/<slug>/ and shape again
```

`kogen intent shape <slug>` prints this with exit status 5 when `.kogen/intents/<slug>` already holds a shaped Intent. The refusal costs no model time: it comes before any model request. To keep the Intent, edit its files and run `kogen intent approve <slug>` to review and approve it. To start over, delete the folder `.kogen/intents/<slug>/` and shape again.
Pending shaping questions are answered with `kogen intent shape <slug> <file>` and are not refused with this message.

### Intent not approved

```
intent/not_approved: <slug> is not approved; review it with kogen intent approve <slug>
```

`kogen intent build <slug>` prints this with exit status 5 when the Intent has no current approval. Either it was never approved, or it already landed: landing removes the approval, so building a landed Intent again gives the same refusal. Review the Intent and approve it:

```sh
kogen intent approve <slug>
```

### Intent changed after approval

```
intent/changed_since_approval: <slug> changed after approval and is now <sha8>; review it again with kogen intent approve <slug>
```

`kogen intent build <slug>` prints this with exit status 1: a file of the Intent changed after approval, so the approval no longer matches the Intent. `<sha8>` is the first 8 characters of the hash of the Intent as it is now. Review the changes and approve again:

```sh
kogen intent approve <slug>
```

### HEAD moved during a Build

```
candidate/head_moved: HEAD moved from <a8> to <b8> during the Build; nothing was committed
```

`kogen intent build <slug>` prints this with exit status 1: another commit landed on the checked-out branch while the Build ran. `<a8>` is the first 8 characters of the HEAD recorded when the Build started, and `<b8>` is the first 8 characters of the HEAD found at commit time. The Build committed nothing. Look at the commits that moved HEAD, then run the Build again:

```sh
kogen intent build <slug>
```

### Recheck unavailable

```
intent/recheck_unavailable: contract_review is unavailable for model-free recheck; retained findings are not a new verdict
```

`kogen intent recheck <slug> contract_review` prints this with exit status 3 for the gate `contract_review`. A retained finding is listed below the first line with its scenario and evidence. No model request is made.

The next command is `kogen intent shape <slug> --revise`: revise the Intent and shape again rather than rechecking. The gate `wrong_implementation`, which is the default, is the one that can be rechecked without a model.

### Inspect outside a project

`kogen intent inspect <id>` outside a Kogen project answers with one JSON line whose `error.detail` names the folder that was looked at. Run `kogen init` in the project folder, or pass `--project` with its path.
Inside a project, an unknown id names `kogen intent list`.

## Setup in a non-Go repository

```
environment/setup_failed: Setup setup-1 failed (status=127).
```

When you shape in a repository that is not a Go project, setup can fail with `go: command not found` in the setup output.
The configured setup command calls `go`. Edit `commands.setup` in `.kogen/project.yaml` to your project's own setup (see [configuration.md](configuration.md)), commit it, and shape again.

## Output that looks wrong

These are what Kogen does today:

- `kogen intent --help` and `kogen provider --help` print the group listing. A command's own page is `kogen intent <command> --help`.
- The no-login refusal is a multi-line message, not one line.
- After an environment refusal, Kogen can still print a `kogen: shape time` line.
