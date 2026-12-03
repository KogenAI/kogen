# Release process

A release is built and qualified once as a signed candidate and then published
byte-for-byte as the final release. EU2 (host `kogen-studio-loops-eu2`, Linux
x86-64) is the sole release owner: it holds the GPG signer and the enrolled SSH
key. GitHub Actions runs only on pushes of candidate and final release tags.

## Candidate tag

EU2 pushes a signed candidate tag `candidate-<version>` (for example
`candidate-v1.2.3` for the final `v1.2.3`) on the exact signed main SHA. The
`build` and `install-check` jobs in `.github/workflows/release.yml` run only for
`candidate-v*` tags: they package that SHA once with the final version string,
run the four-platform install checks and retain the six release files (four
archives `kogen-<version>-{darwin-arm64,darwin-x86_64,linux-x86_64,linux-arm64}.tar.gz`,
`SHA256SUMS`, `install-kogen.sh`) as one artifact named `release`. The build job
writes the exact run ID (`GITHUB_RUN_ID`) and the immutable artifact ID
(`steps.upload.outputs.artifact-id`) to the job summary. Candidate jobs create
no release of any kind.

## Qualification

EU2 (Linux x86-64) and Mac Studio (Darwin arm64) download the exact candidate
artifact and qualify the archives natively on their own machines. Each writes a
proof file, a JSON object:

```json
{
  "platform": "linux-x86_64",
  "version": "v1.2.3",
  "source": "<40-hex commit>",
  "archive": "kogen-v1.2.3-linux-x86_64.tar.gz",
  "archive_sha256": "<sha256 of that archive>",
  "result": "pass"
}
```

Qualification and proof generation stay manual on the owner machines; no script
in this repository generates the manifest or the proofs.

## Downloading the candidate artifact

On either owner machine, with a read credential you already have (`GH_TOKEN`,
`GITHUB_TOKEN`, or an existing `gh` login):

```sh
node packaging/publish-release.cjs download <run-id> <artifact-id> <source> <output-dir>
```

The script asks `gh` only for its stored token (`gh auth token`); it never
starts a login or device flow, never prints the credential and never writes it
anywhere. It checks the run's repository, workflow, source and the artifact,
then writes exactly the six files into `<output-dir>` and prints one
`<sha256>  <name>` line per file.

## The final tag and its manifest

EU2 signs the final `v*` tag over the same source with the trusted release
signer. The tag message is exactly one JSON object with exactly these keys:

- `version`: equals the tag name.
- `source`: the 40-hex commit the tag points to.
- `candidate`: `{tag, run_id, artifact_id}` — the candidate tag and the exact
  run and artifact IDs recorded by the candidate build.
- `files`: the six file names mapped to their lowercase sha256 hex.
- `proofs`: exactly `linux-x86_64` and `darwin-arm64`, each
  `{digest, proof}` — the sha256 of the proof file bytes and their base64.

A proof counts only when its digest matches, its `platform`, `version` and
`source` equal the manifest's, its `archive` is that platform's archive name,
its `archive_sha256` equals the manifest hash of that archive and its `result`
is `pass`.

The trusted signer is the tracked file `packaging/release-signer.asc`, the only
`.asc` file under `packaging/`, holding exactly one OpenPGP public key with
fingerprint `8037246759DA5C84FC1F9502CC835218E2C6F2E5`. It was created with
`gpg --armor --export 8037246759DA5C84FC1F9502CC835218E2C6F2E5`. The uploader
imports only that file into a fresh temporary `GNUPGHOME` and verifies the tag
there, never the caller's keyring.

## Publishing

On a final tag push, the `publish` job runs this command with the job
`GITHUB_TOKEN`:

```sh
node packaging/publish-release.cjs publish --tag "$GITHUB_REF_NAME"
```

The script validates the signature, the signer, the strict manifest, the
source, the candidate run's repository, workflow and result, the artifact, the
exact archive bytes and both platform proofs — in that order, all before any
release is read or written. On failure it prints
`publish-release: refused: <check>: <detail>` and exits 1 without changing
anything. Only then it creates or resumes a draft, uploads and verifies exactly
the six files by downloading their bytes back, and publishes once with a single
`draft: false` update. A release already published for the tag is refused.