# Native run trace export

`kogen intent export <run-id> --output <file> [--project <checkout>]` writes one
small, versioned, closed JSON receipt of the retained native evidence of a Build
lineage to a private file outside the checkout, so a runner can save it before it
cleans up the disposable checkout. It is a read-only observation: it never calls a
provider, never needs credentials or an installed runtime, creates no usage store
and changes no native evidence. It is wired beside `kogen intent usage` and
`kogen intent inspect`, before any installed runtime is consulted, and reuses the
usage scan, deduplication, aggregation and coverage behind
`kogen intent usage <run-id> --lineage`.

The runner and its cleanup boundary live outside this repository. The command's
exit code and the retained source evidence are all this work provides to that
boundary: a failed export leaves the named native evidence in the checkout
available for retry. Studio ingestion, remote target verification, rollout,
uploads, promotion and deployment are separate work and are not built here.

## Command

```
kogen intent export <run-id> --output <file> [--project <checkout>]
  [--request-id <text>] [--request-revision <text>]
  [--studio-workspace <text> --studio-project <text> --studio-repo <text> --studio-queue-item <text>]
```

- `<run-id>` is one Build attempt (8 lowercase hex characters). The export covers
  its whole lineage: walk `resumed_from` up to the root attempt, then every attempt
  resumed from a selected attempt or sharing that root, exactly as
  `kogen intent usage <run-id> --lineage` selects them. Attempts are listed root
  first, then by resumption order.
- `--output` is required and names a regular file path that must end up outside the
  checkout.
- The four `--studio-*` options are given all together or not at all. Request and
  Studio values are copied exactly as supplied, each at most 256 bytes of valid
  UTF-8 without control characters; anything else is an argument error.

Standard output is one facts-envelope JSON line
`{schema_version:1, kind:"export", checkout, data, error}`. On success `data` is
`{schema:"kogen.run-trace", schema_version:1, receipt_id, sha256, bytes, reused}`
and the exit code is 0. `sha256` is the lowercase hex SHA-256 over the exact bytes
of the file, `bytes` is their length, `receipt_id` is `trace-` followed by the first
16 hex characters of `sha256`, and `reused` is true only when an identical file
already existed.

### Smallest runner invocation for Studio ingestion

```sh
kogen intent export "$RUN_ID" --output "$PRIVATE_DIR/trace.json"
# then read data.schema_version and data.sha256 from the one stdout JSON line:
#   data.schema_version == 1
#   data.sha256         == SHA-256 over the exact bytes of trace.json
```

The runner reads `data.schema_version` and `data.sha256` from the envelope; the
file itself is the payload below. The checksum is evidence identity only: it is
**not a signature** and **not authorization**, and it never changes approval or
resume authority.

## Errors and exit codes

| Reason | Exit | Meaning |
| --- | --- | --- |
| `intent/run_not_found` | 1 | Unknown or malformed run id. |
| `intent/export_conflict` | 1 | An existing file at the destination has different bytes. |
| `intent/invalid_argument` | 2 | Bad option, value or partial Studio identity. |
| `environment/output_unavailable` | 3 | Destination is a symbolic link, has a missing or non-directory parent, is a directory, lies inside the checkout, or cannot be written. |
| `environment/local_data_invalid` | 3 | Unreadable or invalid required local records. |

Storage is atomic and protects against existing-file, symlink and ambiguous-output
effects: a failed export leaves no partial or stray output at the destination, and
the source evidence stays untouched so the export can be retried.

## Custody

The file holds the exact payload bytes (compact JSON with sorted keys and one
trailing newline, at most 262144 bytes) and has mode 0600. Publication is atomic
and never replaces an existing file nor follows a symbolic link at the destination.
A repeat for the same evidence reads back the identical file and prints the same
`receipt_id` and `sha256` with `reused:true`. The payload contains no clock reading,
so identical terminal evidence always yields identical bytes.

## Payload

Closed object, `schema` `kogen.run-trace`, `schema_version` 1. Top-level keys
exactly: `schema`, `schema_version`, `request`, `selected_run`, `intent`, `lineage`,
`terminal`, `attempts`, `first_red`, `shape_refine`, `usage`, `limitations`.

- `request`: `{id, revision, studio}` with the caller-supplied values or null;
  `studio` is `{workspace, project, repo, queue_item}` or null.
- `selected_run`: the requested run id.
- `intent`: `{slug, base_head}` where `base_head` is the `start_head` recorded by the
  root attempt's `result.json`, or null.
- `lineage`: `{root_run, attempts:[run ids], continuation_ids:[run ids of attempts
  that have a recorded predecessor], retry_count}`; `retry_count` is the length of
  `continuation_ids`.
- `terminal`: `{run_id, state, commit}` of the last attempt in the lineage, as its
  facts record states them (`commit` null unless recorded).
- `first_red`: the first red the evidence proves, in lineage order (below).
- `shape_refine[]`: native Shape and Refine evidence (below).
- `usage`: `{lineage:{...aggregate fields, duplicate_responses, coverage},
  provenance:"retained_request_log"}` (below).
- `limitations`: sorted safe tokens naming what is missing (for example an
  unfinalized attempt or a record that could not be read).

### attempts[]

Each attempt holds:

- `run_id`, `predecessor` (the recorded `resumed_from`, else null), `root_run`,
  `state`, `phase`, `outcome` (the `outcome` of its `result.json`, else null),
  `finalized` (true only when `result.json` was read), `reason`, `started_at`,
  `base_head`, `candidate_tree` (the `tree` of its latest recorded verification
  summary, else null), `commit`.
- `terminal_stop`: null for a missing or unrecognized stop in this attempt's
  `result.json`; otherwise exactly `{phase, reason, repair, resume_checkpoint,
  next_owner, evidence}`, with unknown components null. Phase is one of `startup`,
  `build`, `verification`, `review`, `commit`. Reason is `{category, kind}` with
  safe identifiers, or null if neither is safe. Repair is `{disposition, reason}`:
  disposition is `handed_off`, reason is `valid_blocking_verdict`,
  `repair_limit_reached` or `no_valid_verdict`; either may be null. Checkpoint is
  `{run_id, stage}` only when both are valid; stage is `startup`, `builder`,
  `builder_usage_limit`, `builder_verify`, `tool`, `review`, `review_verify`,
  `review_retry_verify`, `review_only`, `commit` or `commit_failed`. This is the
  recorded identity, not current resume eligibility. Next owner is `build` or
  `review`, never inferred.
- Stop evidence is null or exactly a recorded `{kind:"review_receipt", run_id,
  review, sha256}` with positive integer review and a 64-digit lowercase hex digest,
  or `{kind:"verification_failure", run_id, pass, tree, check, status}` with a
  positive integer pass and a 40- or 64-digit lowercase hex tree. Run IDs must be
  valid. Check is null unless it matches `[A-Za-z0-9_][A-Za-z0-9_.-]*` within
  64 bytes; status is a non-negative integer or null. Integers are exact signed
  64-bit values. No evidence target is opened and no pointer is inferred or
  substituted from other facts.
- `approval_sha256` and `checkpoint_sha256`: SHA-256 of the exact bytes of the
  attempt's `approval.json` and `checkpoint.json`, else null; the bytes themselves
  are never copied.
- `verification[]`: `{n, green, tree, failing}` from the facts record.
- `reviews[]`: `{n, verdict, findings}` where `findings` is the number of findings;
  finding text is never copied.
- `phases[]`: `{phase, started_at, elapsed_ms}` from the retained `phase_duration`
  events, empty when none were retained.
- `model_active_ms`, `unknown_requests`, `passes`, `repairs`: each from
  `result.json` or null.
- `routes[]`: one entry per distinct recorded
  `{role, phase, configured_model, effective_model, configured_effort,
  effective_effort}` of the attempt's retained request rows with its `requests`
  count; a field the row did not record is null, and nothing is filled from project
  defaults.
- `usage`: null when the attempt has no retained request rows; otherwise the
  aggregate fields `requests, completed, failed, cancelled, unknown_usage,
  inconsistent, known_input, known_cached, known_write, known_output,
  known_reasoning, unknown_fields`. A response counted in several attempts' logs (a
  copy carried into a resumed attempt's log) is counted once, in the earliest
  attempt of the lineage, so per-attempt values never add up to more than the
  lineage value.

### usage

Top-level `usage.lineage` carries the same aggregate fields plus
`duplicate_responses` and `coverage`. `coverage` carries the existing coverage
`status`, `summary_unknown_requests`, `unrepresented_unknown_requests`,
`retained_attempts` and `completed_operations` values. A measured zero stays `0`; a
missing count is counted under `unknown_fields` and is never reported as zero;
`cost` is never present. `provenance` is `retained_request_log`.

### first_red

The first red the evidence proves, in lineage order. A check of the attempt's
`check_comparison` whose `before.state` is `failed` is a baseline red:
`{state:"observed", attempt, attribution:"baseline", phase:"baseline", pass:null,
check:<name>, code:<before.status or null>}`. Otherwise the lowest-numbered
verification summary with a non-empty `failing` list is a candidate red:
`{state:"observed", attempt, attribution:"candidate", phase:"verification",
pass:<n>, check:<first failing name>, code:<status of the check_comparison check of
that name when its after.state is failed and after_pass equals n, else null>}`.
With no such evidence it is exactly `{state:"unknown"}`; nothing is invented.

### shape_refine[]

One entry per retained `.kogen/local/shaping/<slug>/events.ndjson` of the Intent's
slug (`kind:"shape"`, `id` the slug) and per `.kogen/local/refinements/<id>/` whose
`result.json` names that slug (`kind:"refine"`, `id` the directory name, ordered by
id), each with `role`, `executor`, `model`, `effort` taken from its
`executor_started` event, null where absent.

## Safe values only

Only values that match a safe form are copied: run ids, slugs, hex digests, RFC 3339
timestamps, non-negative integers, and identifiers of at most 64 characters from
`[A-Za-z0-9._:-]` (outcomes, states, reasons, roles, models, efforts, verdicts,
check names). Everything else becomes null (or is dropped from `failing`, with a
limitation token). Prompts, transcripts, request bodies, tool arguments, command
lines and outputs, check commands, blocker or finding text, raw checkpoint bytes,
credential or environment values and absolute filesystem paths are never read into
the payload.

## Three distinct completion kinds

These stay distinct and the export never conflates them: local native completion,
signed GitHub publication, and deployment or target readback.

1. **Local native completion** — what this receipt records: the retained native
   evidence of a Build lineage in this checkout.
2. **Signed GitHub publication** — a signed commit published to GitHub; separate
   work, not implied by this receipt.
3. **Deployment** or target readback — rollout to a remote target and reading it
   back; separate work, not implied by this receipt.

The checksum is evidence identity only: not a signature, not a deployment receipt
and not authorization.