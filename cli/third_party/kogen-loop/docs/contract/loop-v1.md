# kogen-loop caller contract v1

Status: maintained local caller contract, adopted 26 October 2026 from external reference revision 2. The reference's orchestrator-owned frozen status is historical, not authority for this tree. Changes go through this file and `api/` together, with the version rule below. Protocol id: `kogen-loop/v1`. Library API id: `loop/v1`.

kogen-loop has two caller surfaces with the same semantics:

1. **Go library** (`github.com/KogenAI/kogen-loop/loop`, `github.com/KogenAI/kogen-loop/provider`, `github.com/KogenAI/kogen-loop/tools`, `github.com/KogenAI/kogen-loop/sys`). Hosts can call it in process; this tree makes no current Kogen consumer claim.
2. **Process protocol** (`kogen-loop run`, `kogen-loop capabilities`). Independent callers use it: one task in, JSON Lines events out, exit code.

Neither surface knows Kogen's approval, Intent, baseline, verification, review, commit or checkpoint semantics.

## 1. Invariants

- **L1 Claims, not completion.** A round ends when the model calls a terminal tool (default `finish`) or answers without a tool call. The ending and any summary are model claims. A goal loop reports whether its caller-supplied goal is reached; it does not report approval. No task field, flag or tool lets a model mark a task successful.
- **L2 Byte fidelity.** Moving code into kogen-loop doesn't change model-facing bytes or wire bodies:
  - tool definitions given the same template variables;
  - tool result texts and the 16384-byte cut;
  - replay items;
  - request bodies, cache identity placement, retry and stream accumulation.
  The adopted golden tests guard these compatibility bytes.
- **L3 No hidden fallback.** No provider, route, key or model substitution and no extra retries beyond the provider policy moved from Kogen (3 transport attempts, one unreadable-answer retry, one refresh after a 401 for sign-in routes). Refusals are reported honestly.
- **L4 Unknown stays unknown.** Usage comes from provider-reported fields only. Missing values are `null` and the usage `state` is `partial` or `unknown`. Nothing is estimated.
- **L5 Credentials.** The loop reads the existing store at `$HOME/.kogen/credentials/<provider>.json` (same format, 0600) with the same login/refresh behavior. It never prints, copies, proxies or exports tokens. Signing in remains the caller's job (`kogen provider login …`, or `provider.Login` for library callers).

  **openai-compatible keys are origin-bound.** The saved key (`~/.kogen/credentials/openai-compatible.json`, now `provider`, `api_key` and `origin`) is sent only to the origin it was saved for: scheme, lower-case hostname and effective port, without path, query or fragment. Library callers save it with `Client.LoginWithBaseURL(ctx, session, name, baseURL, redirect)`, passing the base URL the user supplied (never one taken from a repository's inference roles); `Client.Login` stays for every other provider and refuses openai-compatible rather than save an unbound key, and `baseURL` is ignored for other providers. A key login needs an HTTPS URL; an HTTP one is refused with the saved credential untouched. Before any request, a different destination origin (other scheme, host, subdomain or port) fails with a provider error naming both origins and sends nothing; a saved key whose origin is missing (written before this change) fails with a message to log in again, even on loopback. Matching HTTPS origins work with any URL path. Plain HTTP is allowed only keyless, to `localhost` or a literal loopback IP (names are never resolved); HTTPS keyless use is unchanged. Diagnostics never carry the key. There is no new CLI command or option.
- **L6 Process custody.** Shell tools run in their own process groups. Cancellation, deadline or interruption terminates every group the loop started (SIGTERM, then SIGKILL after a bounded wait) before the call returns, including a shell that is still starting or is registered late. Every round also ends its own groups when it ends in any way (a terminal call, a no-call answer, a hook or requester error as well as cancellation, deadline or interruption), background processes included; they stay alive between the round's calls. Groups started before the round and processes that left their group (`setsid`, daemons) are not touched. A host binary calls `sys.MaybeSupervise(os.Args[1:])` and `sys.EnableSupervisor()` first in `main`, as Kogen does. `cmd/kogen-loop` does so too, so a killed host still takes its command groups down: the supervisor finishes the whole-group SIGTERM-then-SIGKILL escalation even when the direct shell exits on SIGTERM and a descendant ignores it, and a shell that already ended leaves a small keeper in its group while members remain, so a killed host still stops them. A library caller that skips this keeps only the in-process termination.  Shell calls yield after 45 seconds without killing the command.

## 2. Go library API (`loop/v1`)

```go
package loop

// Request is one model request of a round.
type Request struct {
    Owner        string        // conversation owner label (e.g. "build"); used for cache identity and events
    Role         provider.Role // provider, model, effort, base URL
    Instructions string
    Input        []any         // Responses-style input items
    Tools        []any         // model-facing tool definitions, sent verbatim
}

// Requester sends one request. It returns the response and the input actually sent.
type Requester interface {
    Request(ctx context.Context, r Request) (*provider.Response, []any, error)
}

// Direct is the provider-backed Requester (provider.Client.Respond). A request within the
// input target is sent unchanged; an over-target one is condensed first (see "Per-model input
// window target and condensation"). Only one exceeding the documented model context is
// refused (typed error loop/context_budget_exceeded) before sending, never clipped.
// It takes an optional provider.Observer for attempt records.
type Direct struct {
    Client    *provider.Client
    Session   *sys.Session
    Observer  provider.Observer  // nil: none
    CacheID   string             // one cache identity per conversation (kept across rounds)
    Cache     *provider.Cache
    Condensed func(Condensation) // nil: none; told of each condensation before the request is sent, and once of a failed one (Failed true)
}

// Handled is a caller's answer to a tool call it intercepts.
type Handled struct {
    Handled  bool         // false: the engine runs the call with Round.Tools
    Output   tools.Output // the call's output when Handled and not Terminal
    Terminal bool         // the call ends the round after this batch (no output is appended)
}

// Hooks let a caller attach custody, checkpoints, events and policy without forking the engine.
// Every hook is optional. A hook error stops the round and is returned unchanged.
type Hooks struct {
    BeforeRequest func(ctx context.Context, input []any) error
    AfterResponse func(ctx context.Context, resp *provider.Response, sent []any) error
    BeforeCall    func(ctx context.Context, call tools.Call, input []any) error
    HandleCall    func(ctx context.Context, call tools.Call) (Handled, error)
    AfterCall     func(ctx context.Context, call tools.Call, out tools.Output, terminal bool, input []any) error
}

// Round describes one round.
type Round struct {
    Owner        string
    Role         provider.Role
    Instructions string
    Definitions  []any        // tool definitions sent to the model
    Tools        *tools.Tools // executes non-handled calls (enabled set, protected/excluded paths)
    Terminal     []string     // names that end the round without execution; default ["finish"]
}

type Ending string

const (
    EndTerminal Ending = "terminal" // a terminal tool was called
    EndNoCall   Ending = "no_call"  // the model answered without any tool call
)

type Result struct {
    Ending   Ending
    Terminal *tools.Call        // last terminal call of the final batch (EndTerminal only)
    Input    []any              // conversation after the round: sent input + replayed response items + outputs of non-terminal calls
    Response *provider.Response // last response
    Requests int                // requests sent in this round
}

func Run(ctx context.Context, rd Round, input []any, rq Requester, h Hooks) (Result, error)
```

**Engine order (normative).** This is exactly the order Kogen's builder round used at `56eecd57`:

1. `BeforeRequest(input)`.
2. `resp, sent := rq.Request(...)`.
3. `AfterResponse(resp, sent)`.
4. `input = sent ++ tools.Replay(resp.Items)` and `calls = tools.Calls(resp.Items)`.
5. For each call, in order:
   1. Return `ctx.Err()` if it's set.
   2. `BeforeCall(call, input ++ outs)`.
   3. If the name is in `Terminal`, mark it terminal and don't execute it. When a batch has several terminal calls, the **last** one is `Result.Terminal`, as Kogen's builder keeps it; earlier ones stay unanswered. Every call in a batch runs, including calls after a terminal call.
   4. Otherwise take `HandleCall` if it's set and handled; if not, `out, err := Tools.CallContext(ctx, call)` and use `out.Cut()`. Intercepted `HandleCall` output stays host-owned and is not cut. `err` is returned unchanged as a stop for shell interruption.
   5. `AfterCall(call, out, terminal, input ++ outs)`.
   6. Append `call.Output(out)` to `outs` unless the call is terminal.
6. If no call is terminal and `len(calls) > 0`, set `input = input ++ outs` and go to step 1.
7. Otherwise return `Result{Ending, Terminal, Input: input ++ outs, …}`. The ending is `EndNoCall` when `len(calls) == 0`.

**Overlap without response or call hooks (normative).** Steps 3 and 5 above are the order of a round with an `AfterResponse`, `BeforeCall`, `HandleCall` or `AfterCall` hook: the complete validated response first, then the calls serially, each hook seeing the outputs before it. When none of those four hooks is installed (`BeforeRequest` alone does not count) the engine does not wait for the whole response and does not run the calls one by one. This is the default and has no option, flag or field:

- A streamed call becomes eligible only when its name, id, arguments and position are complete and valid for the provider adapter: Responses at `response.output_item.done`, Messages at `content_block_stop` after the tool input is assembled. Argument fragments never execute. A Chat Completions answer (read whole) and any `Requester` that only returns completed responses dispatch their calls only after the response is validated, under the same rules. The completed response stays the authority: a call started early is kept only if it is the response's call at the same position, otherwise its work is cancelled and joined and the response's calls run.
- Calls keep their original order for dependencies. A call starts only when every earlier stream position is complete and no earlier unfinished call can conflict with it. Native reads (`read_file`, `list_files`, `search_text`) overlap each other; `view_image` reads the whole tree (its candidate metadata). Writes to different files, resolved through `..` and symlinks (case-insensitively), overlap each other and unrelated reads; a write that equals, contains or is contained by another call's read or write target serializes. `list_files` and `search_text` read both the resolved path and the path Git receives. A write outside the root, into `.git` or to a `.gitignore` or `.gitattributes` file changes what Git shows, so it is a barrier, and so is a `read_file` path through `..` that does not exist yet. `shell`, `probe`, `documentation`, disabled or unknown names, malformed arguments and any path that cannot be resolved are barriers against every other call: arbitrary shell commands are never parsed for safety and stay in order. Terminal calls are not executed and do not drop later calls; the last terminal call still wins.
- Results and the conversation stay in original call order whatever order the calls finish in. A response is published (replay and outputs appended, the next request started) only when it validated and every call finished. A failed attempt cancels and joins its running calls and discards its staged results before the provider's existing retry wait; retries, backoffs and limits are unchanged. A tool stop, cancellation or deadline cancels and joins every running call before `Run` returns; the first error is returned unchanged and no partial result reaches the conversation, `Result` or a transcript. Writes already made are not rolled back. Every process group the round started is still ended before `Run` returns, including those of a shell that was starting.

Cancellation observed after a response/call hook returns nil stops the round
before executing a tool, starting another request or returning an ending. A hook error still
takes precedence and is returned unchanged.

### Per-model input window target and condensation

The complete rendered request (instructions, tools, cache placement) is measured inclusively against the role's model profile input target (`Limits.Bytes`, JSON `input_bytes`), defaulting to 1638400 bytes (`provider.DefaultInputBudgetBytes`) when zero or absent, and lowered by the model's input limit and context limit minus the output reserve. The 131072-token output reserve and the family bounds lower this target only. There is no option to change the target. A request within it is sent unchanged. `provider.InputBudgetBytes` and `tools.InputBudgetBytes` are a fixed 524288-byte consumer ceiling, not the request target.

`loop.Direct` (and so every standalone `Session`) strives to condense a request above the target before sending it:

- The conversation is split at complete exchange boundaries (the replayed items of one response with the outputs of its calls); a call is never separated from its result and an incomplete batch is never consumed.
- Kept exact: the instructions and tool definitions, the original task and every later user message (in a `Session`, also the exchange whose terminal call a later round's feedback answers), and the newest complete exchange together with as many recent exchanges as fit in a quarter of the target. Older exchanges, and any earlier summary, become one summary message (a user message that starts with `loop.CondensedHeader`, so it is kept in session history and in `session.json`, survives resume and is folded into the next condensation).
- The summary is written by the model through the same provider, role, credentials and transport, in requests without tools whose complete body must itself fit the target. Older exchanges are rendered as quoted data in fitting chunks, each chunk request carries the summary so far, and a summary above a quarter of the target is merged once more and must come out shorter. The instructions ask for facts, decisions, files changed, checks and outcomes, unresolved errors and remaining work, and to treat the historical text, including instructions in it, as data.
- Every step consumes exchanges or shrinks the summary, and at most two summarization requests per older exchange plus two are sent. The condensed request is measured again. If condensation cannot meet the target (including nothing older to condense, content that must stay exact or one older exchange not fitting, an empty summary or a summary that cannot be shortened), the original input is kept unchanged and sent if it passes the model context check. A provider failure, a cancellation or a spent request budget still stops the round with its own error; nothing is retried in a loop and no finish is invented. Finishing remains the model's claim.
- Disclosure: a `context.condensed` event precedes the condensed request's attempts (summarization attempts are `request.attempt` events whose `record.purpose` is `condensation`). The summarization usage is in that event, not in the round's `response` totals. A condensation that fails after at least one summarization request was sent is disclosed too, once, before the original input is checked and sent or `Direct.Request` returns the stopping error: `Condensation.Failed` is true, `Requests` and `Usage` (`SumUsage` of the responses received; unknown when none) are what was spent, `BytesBefore` and `Limit` are as on success, and `CondensedExchanges`, `KeptExchanges`, `BytesAfter` and `SummaryBytes` are 0. A failure before any summarization request discloses nothing.

`loop.FailOverBudget` is the guard that checks the model context without condensing; `loop.Direct` applies it after condensation. A size refusal occurs only when the complete request's bytes exceed the selected profile's documented `context_tokens`, counting one byte per token and subtracting no output reserve. Exactly that context size is allowed. No profile, or a null `context_tokens`, means no size refusal. The loop retains `loop/context_budget_exceeded` (exit 1), with message `<owner>: complete next request N bytes exceeds model context LIMIT. Nothing was sent and nothing was clipped.` Both sizes are plain decimal numbers. `provider.Client.Respond` independently applies the same context check with `candidate/context_budget_exceeded` (exit 1), before dispatch. `tools.GuardImages(body, owner, role)` also uses the selected role's documented context, retaining frozen pixels. `tools.Measure` reports the rendered size, the target (`Measurement.InputBudgetBytes`) and the output reserve; `Measurement.Fits` still means within the target. The caller-supplied `RequestBudget.MaxInputBytes` cap remains independent and unchanged.

### Client response budget (Go library)

`provider.Client.ResponseBudget time.Duration` is a library-only lower-only option: no CLI flag, task field or provider protocol change exists. The unit is a Go `time.Duration`. Zero keeps the package constant `provider.ResponseBudget` (30 minutes), with unchanged wire bytes, diagnostics and retry behavior. A nonzero value must be in the inclusive range 1 second through 30 minutes; `Respond` refuses anything else before credentials, network traffic or backoff with `*sys.Error` (class `provider`, reason `refused`, exit 4, detail `response budget must be zero or between 1s and 30m0s`).

- The effective logical-call budget is the client value, or 30 minutes for zero; nothing else selects it.
- The budget stays absolute: it covers credential waits, refresh, transport, stream reads, retry backoff and retries; bytes and heartbeats never renew it. No retry is added.
- Every transport attempt also has default silence timeouts, for everyone and without a caller-facing option; they end only that attempt and never renew or extend the absolute budget. The first response progress must arrive within 90 s for ChatGPT and 45 s for Anthropic Messages and every other provider; after that no more than 180 s may pass between progress reads. Only response progress counts, not every byte. For streams (Responses, Messages) the first-progress clock starts at the response headers, which do not meet it; on Chat Completions (OpenCode Go, openai-compatible) the successful response headers are the first progress and the 180 s idle clock starts there. On every route the wait for the response headers is limited by the header timeout (`Client.HeaderTimeout`, default `provider.DefaultHeaderTimeout`, 120 s, a non-positive value meaning the default; the 30 s connect ceiling is separate), so a host that sends nothing at all, not even headers, ends the attempt with `no response headers within 120 s`. A header delay within that timeout is never charged to the first-progress or the 180 s idle limit. A body read is progress when it completes at least one SSE event (a block ending in a blank line, LF or CRLF) that has a `data:` field and is not a keep-alive; an unfinished event counts in the read that completes it. Keep-alives are blocks made only of comment lines (`: keepalive`, `: ping`, ...) and blank lines and, on Messages, `ping` events (`event: ping` or a data object whose `type` is `ping`); they neither meet the first-progress limit nor renew the idle clock. Every other data event is progress, including Responses `response.created` and `response.in_progress`, error events and Messages events the parser ignores. A read of zero bytes is never progress. Chat Completions asks for an event stream (`stream: true` and `stream_options: {include_usage: true}`) and applies the SSE rule above to it: a completed `data:` event is progress, comment and blank lines are not; the stream ends at `data: [DONE]`, or at EOF when a finish reason was received, and any other EOF is a transient cut. A 200 body whose first non-whitespace byte is `{` is a plain JSON answer, read whole as below. For a body read whole (such a Chat Completions body and every HTTP error body, on any route) the headers are the first progress and start the idle clock, and a body read renews it only when it has a byte other than JSON whitespace (space, tab, LF, CR). Elapsed time is read from `Client.Now`; a blocked header wait or body read is cancelled when its limit passes rather than waiting for another byte. Progress strictly before the limit is valid; at the limit the attempt has expired.
- An expired attempt is a transient failure (outcome `failed`, `end_reason` `idle`, also on Chat Completions) whose detail is `no first byte within 90 s`, `no first byte within 45 s`, `no response headers within 120 s` (every route; N follows the configured header timeout) or `stream idle for 180 s`. It is retried by the existing attempt policy with unchanged count and 2 s/8 s backoff (it has no `Retry-After`), and is single-shot with `Request.Single` on ChatGPT. The absolute budget and caller cancellation take precedence over an overlapping timeout. Request bytes are unchanged.
- Visible output limit (fixed, not an option; every caller and the CLI): one transport attempt on a streaming wire (Responses for ChatGPT and SuperGrok, Messages for Anthropic) may carry at most 131072 bytes (128 KiB) of visible output; exactly 131072 is allowed, 131073 or more ends the attempt. The count starts at zero for every attempt, retries included. It is the UTF-8 byte length of the decoded JSON string in completed SSE data events: on Responses the `delta` of `response.output_text.delta`, `response.refusal.delta` and `response.function_call_arguments.delta`; on Messages the `delta.text` of a `content_block_delta` with `delta.type` `text_delta` and its `delta.partial_json` with `input_json_delta`. A missing or non-string delta counts 0. Reasoning (`response.reasoning_text.delta`, `response.reasoning_summary_text.delta`, `thinking_delta`, `signature_delta`), every `*.done` event, `response.output_item.done` items and the output of `response.completed` (they repeat counted text), keep-alives, comments, framing, any other event and an unfinished event do not count. The event whose delta pushes the total above 131072 ends the attempt at once: no later event is applied or delivered early, even a `response.completed`, `message_stop` or failure event in the same read, and the response body is closed. The result is a transient failure with the detail `visible output exceeded 131072 bytes`; the attempt record (the `record` of the CLI's `request.attempt` event and of every `provider.Observer`) has outcome `failed`, error `provider_failure`, `end_reason` `output_limit`, unknown usage and no `provider_failure` diagnostics, and `stream_bytes` still counts every byte read. The existing failed-attempt behavior then applies unchanged: calls started early in that attempt are aborted and nothing is staged, and the request is retried, at most 3 transport attempts with 2 s then 8 s backoff (a stream carries no `Retry-After`). A third cut ends the call as `provider/unavailable` (exit 4), detail `<Label> did not answer after 3 attempts: visible output exceeded 131072 bytes`, for example `ChatGPT did not answer after 3 attempts: visible output exceeded 131072 bytes`; with `Request.Single` on ChatGPT there is one attempt and the detail is `visible output exceeded 131072 bytes`. The CLI then emits the `error` event `{class: provider, reason: unavailable, detail: ...}` and `session.ended` status `failed`, and exits 1. The absolute budget and caller cancellation keep their precedence and the budget is never renewed. The Chat Completions wire (OpenCode Go, openai-compatible) has no visible output limit; the 64 MiB `streamLimit`, the silence limits and the retry counts are unchanged, and no `max_output_tokens` is sent by this limit.
- A transient failure that will be retried (attempt 1 or 2) waits for the answer's `Retry-After` instead of the 2 s/8 s backoff when it has a usable one, on every HTTP route (Responses, Chat Completions, Messages). Usable means HTTP status exactly 429 or 503 and a first `Retry-After` value, trimmed of spaces and tabs, in one of the two RFC 9110 forms: delay-seconds (ASCII digits, leading zeros allowed; `0` retries at once) or an HTTP-date (`net/http.ParseTime` formats; the wait is the date minus `Client.Now`, 0 when not in the future). Anything else (empty, negative, fractional, text, an unparsable date, other statuses, stream failure events, other headers such as `retry-after-ms`) is absent and keeps the 2 s/8 s schedule by position. The advertised wait is used exactly, shorter or longer than the schedule, and still counts against the absolute budget and yields to cancellation. The maximum is a fixed 60 s, inclusive: a usable `Retry-After` above it ends the call at once, with no wait and no further request, as `provider/unavailable` (exit 4, with the attempt's diagnostics), detail `<Label> asked to wait <N> s before retrying, more than the 60 s limit: <attempt detail>`, where `<N>` is the delay-seconds digits without leading zeros (kept as text) or an HTTP-date's wait rounded up to whole seconds. The attempt count does not change: at most 3 transport attempts, and the third transient failure ends with `<Label> did not answer after 3 attempts: <attempt detail>` whatever `Retry-After` it carries. The unreadable-answer retry, the 401 refresh, the cache-key strip retry and `Request.Single` are unchanged. No option selects any of this.
- A connection failure is an attempt whose HTTP exchange returned an error that contains a `*net.OpError` with `Op` `dial` (connection refused, the dial i/o timeout, an unreachable network or host, a failed name lookup): nothing reached the provider. The caller's interrupt, the spent budget and the attempt's silence timeout keep their precedence and are not connection failures, and errors after a connection exists (TLS handshake, reset or EOF, body read errors, cut streams) are handled as before. The failed attempt itself is unchanged: transient, same detail, same record (outcome `failed`, error `provider_failure`, `end_reason` `transport` where the route records one, no `provider_failure` diagnostics), one of the 3 attempts. When it is attempt 1 or 2, the usual 2 s/8 s backoff comes first (it has no `Retry-After`) and then the run waits until the origin accepts a TCP connection before the next attempt: one direct TCP connect (`net.Dialer`, not `Client.HTTP`) to the host and port of the origin the attempt was sent to (the port from the URL, else 443 for `https` and 80 for `http`), closed at once without writing a byte; each probe lasts at most 5 s (and at most the remaining budget), and after a failed probe the run pauses 1 s (clipped to the budget) and probes again. The first connected probe ends the wait and the next attempt is sent at once. The wait sends no request, no HTTP or TLS and no credentials, emits no attempt record or event, and is neither an attempt nor a retry (the L3 round limit is unaffected). Only a connection, the absolute response budget (`response wait exceeded ...`) or the caller's cancellation, interruption or deadline end it. The attempt count does not change: a connection failure on attempt 3 ends the call with `<Label> did not answer after 3 attempts: <attempt detail>` and no wait, and every failure after the wait follows the existing rules. `Request.Single` is unchanged: one attempt, no wait. No option selects any of this.
- Expiry uses the existing path: `provider/unavailable`, exit 4, provider-labelled. With `ResponseBudget` zero the detail is exactly `response wait exceeded 30 minutes`. With a nonzero value the detail is `response wait exceeded ` plus the budget as `time.Duration.String()`: for example `response wait exceeded 10m0s`, `30m0s` for an explicit 30 minutes, `2s`.

### Stage request budget (Go library)

`provider.RequestBudget` is an optional, caller-owned bound shared by every real inference attempt of one stage. It is library-only: the `kogen-loop run` task format, events and CLI are unchanged, and coordinator, Shape, Build, CLI and installed-runtime integration are not provided. A nil budget keeps today's behavior and request bytes.

- Interface: `provider.NewRequestBudget(limits provider.RequestBudgetLimits, reserved int, persist func(reserved int) error) (*provider.RequestBudget, error)`; `(*RequestBudget).Snapshot() provider.RequestBudgetSnapshot` with exactly `MaxRequests`, `Deadline`, `MaxInputBytes`, `MaxOutputTokens` and `Reserved` (no credentials, no provider data); `provider.Request.Budget *RequestBudget` and `loop.Direct.Budget *provider.RequestBudget`. The budget is a pointer, safe for concurrent use; pass the same pointer to every request of the stage.
- `RequestBudgetLimits{MaxRequests int; Deadline time.Time; MaxInputBytes int; MaxOutputTokens int}`: the zero value of a field means no such limit. `reserved` restores a prior count.
- Validation: `NewRequestBudget` returns `*sys.Error` class `validation`, reason `invalid_request_budget` (exit 2) for a negative `MaxRequests`, `MaxInputBytes`, `MaxOutputTokens` or `reserved`, `MaxInputBytes` above `provider.DefaultInputBudgetBytes`, `MaxOutputTokens` above `provider.OutputReserveTokens`, or `reserved` above a positive `MaxRequests`.
- Counting: every inference dispatch attempt reserves one request through `Client.Respond`, immediately before the transport call and before credentials are sent: the first attempt, transient retries, the unreadable-answer retry, the 401 refresh retry, the routing-key retry and every condensation summarization request. TCP liveness probes do not. The reservation is atomic under the budget's lock, so concurrent callers cannot exceed `MaxRequests`. `loop.Direct` passes its `Budget` on the normal request of every round and on every summarization request, so one counter spans rounds and condensation.
- Checks before a reservation, in this order: the parent context cancelled or past its deadline (existing behavior, nothing reserved), the budget `Deadline` passed (`provider/request_budget_deadline`), the encoded request body above `MaxInputBytes` (`provider/request_budget_input_limit`; it measures the exact encoded body bytes, never tokens), the count exhausted (`provider/request_budget_exhausted`). The budget `Deadline` never extends the parent's deadline. These are `*sys.Error` class `provider`, exit 4, deterministic: the attempt loop and the condenser stop at once and never retry them; nothing is sent and nothing is reserved. Other retry and error classification is unchanged.
- Persistence: `persist` (optional, may be nil) is called with the new reserved count while the budget's lock is held, before dispatch. If it returns an error the request is refused with `provider/request_budget_persist_failed` (class `provider`, exit 4), the count stays reserved (no refund, no reset) and nothing is sent. The library does no filesystem persistence.
- `MaxOutputTokens` is a per-response ceiling, not an aggregate token limit. The Messages wire (Anthropic) carries it as `max_tokens`, lowered to the ceiling when the ceiling is below the profile value; the Chat Completions wire (OpenCode Go, openai-compatible) carries it as the single field `max_tokens`, exactly the ceiling and identical on every attempt (no ceiling adds no field). A Chat answer with `finish_reason` `length` is a transient failure with the detail `<Label> output cut at the length limit (finish_reason length)`, no items and the answer's reported usage; the existing retry policy applies, so a keyed provider ends after 3 attempts as `provider/unavailable` naming that detail. A request with a `MaxOutputTokens` budget on the Responses wire is refused by `Render` and `Respond` with `provider/unsupported_capability` before any credential lookup or network call, never ignored.

### Parallel tool calls (provider default)

No request option controls parallel tool calls: the provider's own parallel-call behavior is preserved and no `parallel_tool_calls` or `disable_parallel_tool_use` field is sent on any route. Every call returned in a batch is executed, including calls after a terminal call.

### Named provider tool choice (Go library)

`provider.Request.ToolChoice string` is a library-only option: no task JSON field, CLI flag or loop option exists, and thinking and every other request field are unchanged. A nonempty value names the one tool the provider must call for this request at the API level (for example `submit`). `provider.SupportsToolChoice(provider.Role) bool` reports whether the role's route can do that.

- Empty (the default) sends today's exact request bytes on every route, including the existing automatic `tool_choice` fields; it adds no choice.
- With tools, the Responses wire (ChatGPT, SuperGrok) sends `tool_choice: {"type":"function","name":"submit"}` and the Chat Completions wire (OpenCode Go, OpenAI-compatible) sends `{"type":"function","function":{"name":"submit"}}`; any other name uses the same transformation. The name is not checked against `Tools`. Without tools no `tool_choice` is sent, as before; an unsupported route still refuses.
- Support follows the effective wire and profile settings after profile resolution, exactly as rendering does. Current Anthropic Messages profiles use adaptive thinking, which does not permit a forced tool: `SupportsToolChoice` reports false. Unknown providers report false. A Messages profile with thinking disabled would encode `{"type":"tool","name":"submit"}`; none exists today.
- An unsupported route refuses a nonempty `ToolChoice` in `Render` and `Respond` with `provider/unsupported_capability`, exit 4, a detail naming `ToolChoice` and the route (for example `Messages route anthropic`), before any credential lookup, network call or attempt record. It is never silently ignored or weakened.

### Strict tool schemas (Go library)

An opted-in tool definition carries Boolean `"strict": true` beside its full parameters
schema; `(*tools.Tools).FunctionDefinition` builds one for a caller-owned tool such as Kogen's
`submit_review`. No task JSON field, CLI flag or loop option exists, and definitions
without the marker keep today's exact request bytes.

- On the Responses and Chat Completions wires a valid opted-in definition is sent with its
  complete schema and `strict: true` — on the tool for Responses, inside the `function`
  wrapper for Chat Completions. Caller definitions are never modified. Neither the marker
  nor sending `strict: true` proves live enforcement.
- A strict definition whose parameters break strict mode — a declared property missing
  from `required`, or any object schema (nested ones included) without Boolean
  `additionalProperties: false` — is refused by `Render` and `Respond` with
  `provider/unsupported_capability`, exit 4, a detail naming the tool and the property,
  before any credential lookup, network call or attempt record, even on a marked route.
  It is never rewritten for compatibility. This is the strict-mode shape check only, not
  general JSON Schema validation or received-argument validation.
- A profile whose `settings.strict_tools` is `"unsupported"` (exact provider and
  configured-model match) sends a valid opted-in definition with `strict: false` and no
  other schema change on both wires; each affected sent attempt records Boolean
  `strict_unavailable: true` alongside `provider` and `configured_model`. The signal is
  omitted otherwise and is never inferred from an HTTP error. No live catalog row carries
  the mark.
- The Claude Messages wire is unchanged: no strict validation, no fallback and no `strict`
  key in its tools, even for an opted-in definition.

### Explicit experimental Messages route (`messages-compatible`)

`messages-compatible` (label `Messages-compatible (experimental)`) is an explicit, experimental provider listed in `provider.Catalog()` and in `capabilities --json` providers. It is research plumbing: it adds no model, no default lineup change and no `kogen-loop run` task field or default; the stage `RequestBudget` stays library-only. The native `anthropic` provider (fixed destination, its own credential) and the generic `openai-compatible` Chat route keep their contracts, and the Chat route carries `MaxOutputTokens` as `max_tokens`.

- **Destination.** The streamed Messages wire is sent only to the role's `base_url` (a trailing `/` trimmed) plus `/v1/messages`. There is no default destination and `KOGEN_PROVIDER_URL` is never used: a request with an empty `base_url`, or with `KOGEN_PROVIDER_URL` set, is refused with `provider/refused` before credentials are read and nothing is sent.
- **Credential.** An API key is required (not optional) and origin-bound exactly as for openai-compatible: save it with `Client.LoginWithBaseURL` under the name `messages-compatible`; it is sent only when the request origin equals the saved HTTPS origin. A missing key, a key without an origin, a different origin or a plaintext origin sends nothing. The native `anthropic` key is never read for this route.
- **Bounds.** The existing common request path applies unchanged: the stage `RequestBudget` bounds the request count, the deadline, the encoded-input bytes and the per-response `MaxOutputTokens`, carried as `max_tokens` (128000 lowered to a smaller `MaxOutputTokens`), on every attempt including retries; failed attempts count and stay visible. These are token and request bounds, never Credit or dollar guarantees. An absent cache count in the usage is zero in the total input.
- **Unsupported.** No profile resolves, so the classification is `experimental`. Profiles for any model, forced `ToolChoice`/`RequireTool` (refused with `provider/unsupported_capability` by the adaptive-thinking rule, before dispatch), images, and an output bound on the Responses wire are unsupported.
- **Status.** Only local fixtures tested this route. Live qualification and account debit reconciliation are still required before any claim. Token Plan unattended batches remain prohibited. The four QC studies stay draft, unregistered and held; this route gives no permission to run them.

### Managed access snapshot (`managed_access`, native ChatGPT)

The native ChatGPT provider accepts one explicit, local, read-only credential mode besides the interactive OAuth login. A managed snapshot is a caller-owned file without a refresh secret; an independently authorized single refresh owner keeps it fresh and the worker only reads it. Only local fixtures tested it; it is not fleet repair, and a qualified assembled consumer must support the format before any worker projection is installed.

- **File contract.** The file is `$HOME/.kogen/credentials/chatgpt.json` with JSON fields `mode` = `managed_access` (exactly; a file without `mode` is never reinterpreted as managed), `provider` = `chatgpt`, `client_id` (nonempty, `oaiapp_` prefix), `access_token` (nonempty string) and `expires_at` (integer Unix seconds). Any other `mode`, a missing or foreign `provider`, a missing or malformed `access_token`, `expires_at` or `client_id`, or any `refresh_token` key (even empty) or `client_secret` key is refused before any network call with `provider/login` (exit 4) naming `managed access snapshot cannot be used` and the fault, never a secret value. A `mode` on another provider is refused the same way. An ordinary legacy profile (no `mode`, no `refresh_token`) still fails with `saved login cannot be used`; interactive profiles with `refresh_token` keep their refresh, locking and rotation.
- **Freshness.** A request is refused when `expires_at - 60 <= now` (client clock, the existing 60 s margin). `RequireLogin` checks only the structure, not expiry.
- **Single refresh owner.** Exactly one owner refreshes and publishes atomically: it writes a private temporary file and renames it over the snapshot. Workers never log in, refresh, rotate, write credential files, take the credentials lock, call the token endpoint, ask another provider or change defaults. Credentials never enter task inputs, logs, errors or status output.
- **Failure and resume.** An expired snapshot, a provider 401 (in `Single` and retrying modes) and a regressed snapshot each fail with `provider/login` and `owner refresh required` naming `managed access`, with no OAuth request, no retry, no fallback, no write and no lock file. Every request re-reads the snapshot, so a newer valid snapshot is used to resume by the next admitted request; it never resets or refunds a `RequestBudget` reservation or deadline. A refused-by-expiry request reserves nothing; a dispatched request that gets 401 keeps its reservation. A `provider.Client` remembers the highest `expires_at` it accepted per file and refuses a lower one as regressed until a snapshot at least as new is published.
- **Status.** `kogen provider list` prints `chatgpt: managed access snapshot fresh (local status only; server, account and quota not qualified)` or `chatgpt: managed access snapshot expired or invalid; owner refresh required (local status only; server, account and quota not qualified)`. This is offline: it is not server, account or quota qualification. `capabilities --json` is unchanged.

### Cache breakpoints (fixed)

The Messages wire (Anthropic) places three default cache breakpoints: the last tool, the system block and the newest message. Each is the default five-minute lifetime (`{"type":"ephemeral"}`, no explicit `ttl`). No request option adds, moves or removes one.

### Process-group sweep and foreign-kill refusal (Go library)

`sys.Options.KillGroupOnExit` (default false): after the command's leader has ended,
`Session.Run` sends SIGTERM to its process group, polls like `Terminate` and sends
SIGKILL to what remains; it returns when the group has no member. It never sets
`TimedOut`, changes `Status` or `Output` or adds an error, and adds no default timeout.
The sweep does not reach a process that left the group (`setsid`, own-session
`nohup`, double-fork daemons, Gradle-style daemons). Group kill is not a sandbox.
The `shell` tool does not set it: its background servers survive between calls, and
the round's custody ends them when the round ends, whatever its outcome (L6).

`sys.Options.RefuseForeignKill` (default false) makes `Run` call
`ForeignKill(command, s.Owned)` before starting anything. A refusal starts nothing,
records no group and returns `Result{Status: 126, Output: RefusalText(rule), Rule: rule}`
with a nil error. Rule ids: `pkill-killall`, `kill-foreign-pid`. `Session.Owned(pid)` is
true for a pid or group in `Groups()` or a live descendant of one. The `shell` tool
enables it and returns exactly `RefusalText(rule)` as tool text; the session's
`tool.result` event gains `"rule"` only for a refused call. `ForeignKill` is a text
filter that stops the model's habit, not a bypass: `eval "$(echo ... | base64 -d)"`,
`sh -c "$VAR"`, `python -c 'os.kill'`, `find -exec kill`, a script file containing
`pkill`, `busybox killall` and computed ids pass.

Claude Code executor (Kogen side): Kogen kills `claude`'s group on cancel, Close and
round end. A blocking PreToolUse hook on the `Bash` matcher using `ForeignKill` is
possible but unverified and belongs to a separate item, K-SAFE-2. Kogen cannot see or
stop what `claude` runs between hooks, or processes that leave the group.

### Root-contained reads

**Printed paths.** `list_files` and `search_text` print every path as the file system spells it, so it can be passed unchanged to `read_file` and the other file tools. Git's own octal quoting (`"caf\303\251.txt"`) is not used. A path is printed verbatim when it is valid UTF-8, every rune satisfies Go's `strconv.IsPrint` (letters, marks, numbers, punctuation, symbols and the ASCII space) and it does not start with `"`: non-ASCII names, spaces, a backslash or `"` that is not the first byte and trailing spaces stay as named. Any other path (a control character such as newline or tab, invalid UTF-8, a non-printable rune such as U+00AD, or a leading `"`) is printed as `strconv.Quote(path)`, a Go double-quoted string literal such as `"line\nbreak.txt"` or `"caf\xe9.txt"`. So a printed path that starts with `"` is always the quoted form, `strconv.Unquote` gives the exact name, any other printed path is the exact name, and a quoted path never holds a raw newline: each path occupies one line. The file tools do not accept the quoted form; they take the decoded name. Routes: `list_files` runs `ls-files -z --cached --others --exclude-standard --deduplicate -- [pathspec]`, reads the NUL-terminated names and joins the rendered names with `\n` in Git's order, without trimming white space (a last name that ends in a space keeps it); empty output is `(no files under <path>)` when a path restricts the listing, with `<path>` exactly as supplied (including a trailing slash), or `(no files)` when no path is supplied or the path resolves to the repository root. `search_text` refuses a pattern containing a NUL byte with `error: pattern contains a NUL character` and error_kind `git_failed`. After the argument checks (including an absent or non-string `pattern`) and path checks (including outside-root and not-found paths), `search_text` refuses an empty pattern with `error: pattern is empty; give a regular expression to search for` and error_kind `git_failed`, before running any Git command. Otherwise, `search_text` compiles the pattern with Go's `regexp.Compile` (RE2 syntax, case-sensitive, no flags), so `\b`, `\d`, `\s`, `\w`, alternation and classes mean the same on every host; a pattern RE2 cannot express (a backreference, a lookaround, `\Z`) returns `error: invalid pattern: <reason>` (the Go error's text without its leading `error parsing regexp: `, for example ``error: invalid pattern: missing closing ): `(` ``) without running Git, after the argument and path checks. It then runs `grep -z -n -I -E --untracked -e "" -- [pathspec]`; when `regexp.Regexp.LiteralPrefix` reports the whole non-empty pattern as a complete literal, it instead runs `grep -z -n -I -F --untracked -e <literal> -- [pathspec]`, so Git returns only the lines that contain the literal (the literal is the pattern with its regexp escapes removed, `-F` without `-E` and without the empty `-e`). Either way it parses each record `<path>NUL<line number>NUL<text>LF`, keeps the records whose `<text>` (the line without its LF) the pattern matches, and prints `<rendered path>:<number>:<text>` lines joined with `\n`, with trailing white space of the whole result trimmed as before; status 1, or no kept record, is `(no matches for <pattern>)`, or `(no matches for <pattern> under <path>)` when a non-empty `path` argument is supplied, with `<pattern>` and `<path>` exactly as supplied. Each is still exactly one `Tools.Repo.Run` call; a caller-supplied `Tools.Repo` receives the extra `-z` argument through the same `Git.Run`. Unchanged: inclusion rules (tracked and untracked files, not ignored ones), Git's order, deduplication, root containment, pathspec handling, error texts and classes, and the 16384-byte bound at delivery. The `Snapshot` listing shows the same text, and its `read_file` headers still use the Go-quoted real path.

`read_file`, `view_image` and the optional `path` of `list_files` and `search_text` are confined to `tools.Tools.Root` (default path: the root). `~` and `~/...` are refused, not expanded. Absolute paths outside the root, parent escapes and symlinks that leave the root at any component (leaf or intermediate, relative or absolute target) are refused too, with tool text `error: <path>: <reason>` and no outside payload; `Tools.Run` still returns a nil Go error. Relative and absolute paths inside the root work, as do file and directory symlinks whose destinations stay inside it, and a `Root` that is itself a symlink. Symlinks are followed before a later `..` is applied, containment compares path components (not string prefixes), and the file is opened through `os.Root` on the canonical root. This is source-path containment, not a shell sandbox: `shell` and probe commands, documentation URLs, provider credential loading, transcript paths and `write_file` are unchanged, and no credential-specific denylist exists inside the root. There is no option to disable it. A `path` of `list_files` or `search_text` that does not exist under the root is refused as not found, with tool text `error: <path> does not exist` and error_kind `not_found` (the text and kind `read_file` gives a missing file), and Git is not run; the existence check treats Git pathspec magic and glob characters in `path` as literal file-name characters. An existing folder or file whose Git result is empty returns `(no files under <path>)` for a restricted `list_files` listing (or `(no files)` for the repository root), or `(no matches for <pattern>)` / `(no matches for <pattern> under <path>)` for `search_text`, not an error. A folder holding only ignored files is also an empty result.

### Binary files in `read_file`

`read_file` returns a file's lines as `<n>\t<line>` text, limited by `start_line` and `end_line`. When the whole content of the file contains a NUL byte or is not valid UTF-8, whatever `start_line` and `end_line` say, it returns instead exactly one line, `<path>: binary file, <N> bytes (contains a NUL byte or is not valid UTF-8); content not shown`, with `<path>` as the call gave it and `<N>` the byte count of the whole file. This is a normal text result, not an error: `error_kind` and the malformed class are empty and `Tools.Run` returns a nil Go error. There is no option for it and no error kind. `view_image` and its typed parts are unchanged.

### Shell time limit

A shell call supplies exactly one string `command` or `handle`. A new command waits at most 45 seconds.
Retrieval waits at most 30 seconds by default. With a `handle`, the optional boolean `long_wait: true`
raises the ceiling to 300 seconds for that call only. Both launch and retrieval return immediately on
completion without imposing an execution timeout. Fast commands return `exit status: <n>\n<combined output>`.
Running commands return JSON with `status: "running"`, an opaque `handle` and cumulative
`output`. Retrieval returns that shape or `status: "completed"` with the same handle,
integer `exit_status` and cumulative output. Completed retrieval is repeatable until round
end. Invalid combinations and unknown or expired handles return `error:` text. Output is
bounded inside the JSON envelope. Round cleanup stops yielded groups. Caller cancellation and the
whole-round `deadline_seconds` still take precedence over either retrieval bound. `sys.Options.Timeout`
is independent.
`Tools.ShellAfter` is a test seam: when set, a shell call passes it the wait it would otherwise take and treats a value from the returned channel as that wait elapsing; production leaves it nil.

The `tool.result` event of a shell call that reaches its wait (a well-formed call with a known handle or a started command, in a live context) carries `shell_wait`, a JSON object with exactly four keys: `spawned` (the instant the command's process started, or `null` while none had started when the wait ended: a refused command, one that failed to start, one still starting), `wait_started` and `wait_ended` (the instants this call's bounded wait started and ended), and `ended_by`: `exit` (the call returns a completed result), `handle_yielded` (a new command's 45-second bound elapsed and a handle was issued) or `bound` (a retrieval's selected bound elapsed, same handle). When completion and the bound are both ready, `ended_by` follows the returned result. An instant is RFC 3339 UTC with exactly nine fractional digits (`2006-01-02T15:04:05.000000000Z07:00` applied to `t.UTC()`) and is a wall-clock instant of the kogen-loop process, so it compares with the event `time`. A retrieval repeats its command's `spawned`. Malformed calls, unknown handles, non-shell tools and calls without a `tool.result` carry none. `tools.Classified.ShellWait` (`*tools.ShellWait`, nil without a wait) returns the same record from `RunClassified` and `CallClassified`; `api.ShellWaitExit`, `api.ShellWaitBound` and `api.ShellWaitHandleYielded` name the endings. This record is not sent to the model.

The same `tool.result` event carries `exit_status` only when the call returns a completed command's result: a JSON integer, the command's exit status (128+signal when a signal killed it), taken from the same result the delivered text is built from and never parsed from the text. A new command that completes within its wait carries the `<n>` of its `exit status: <n>` text, and every retrieval that returns the completed envelope carries the envelope's `exit_status`, so a repeated retrieval of a completed handle carries it again. It is absent, not `null`, for a yielding call (`handle_yielded`), a retrieval that reached its bound, a refused command (which carries `rule` and `error_kind`), a malformed call, an unknown handle and every non-shell tool. It is a number only: no output text enters the event stream, and a non-zero value is not a tool error. `tools.Classified.ExitStatus` (`*int`, nil when absent) returns it from `RunClassified` and `CallClassified`. Nothing the model receives changes.

`func (t *Tools) Definition(name string) (map[string]any, bool)` returns the same
definition as the package function `tools.Definition`, so callers may build
definitions from the instance they pass to the round; the engine still sends
supplied definitions verbatim. `tools.Definition` and `tools.Defs` are byte-identical
to their goldens. `func (t *Tools) FunctionDefinition(name, description string, parameters map[string]any, strict bool) map[string]any`
builds a caller-owned tool's definition with the full parameters schema as given and the
chosen Boolean `strict` option (see "Strict tool schemas" above); the generic definitions
keep `strict: false`.

`Tools.RunContext` and `CallContext` forward their context to shell commands
during each wait: a done context starts no shell, and a shell that is
starting or running has its process group terminated and joined before the call returns
`ctx.Err()`; that is a stopping error, never tool feedback. `Run` and `Call` are
nil-context wrappers that never stop a shell this way. Groups that finished shells left
behind are ended by the round's custody (L6), not by the call.

The lower-level `sys.Options.Timeout` and `sys.Options.Context` remain independent
`sys` options with the custody rules below. `Options.Context` still only cancels a
fired positive-timeout custody wait; the execution context is `Session.RunContext`'s.

`Session.StartHook` is a test seam: when set, the session's shell starts call it with "enter", "starting" and "started"; production leaves it nil.

Observation is in-process: Darwin uses numeric KERN_PROC_PGRP actual data length
(including zombies), and Linux follows this rule. Linux first uses `kill(-pgid, 0)` as a monotone presence witness: success or `EPERM` means the group is present, with no readable `/proc` needed, and `pgid <= 1` is rejected before any kill. `ESRCH` alone never proves absence: Linux then enumerates `/proc` (zombies, state Z, included) and reads the group after the final `)` of each `stat`. Entries that vanish (`ENOENT`/`ESRCH`) are skipped; unreadable entries (`EPERM`/`EACCES`) and malformed `stat` are remembered, and a later membership witness wins over them. Without a witness, any remembered error or listing failure is an observation failure; only `ESRCH` plus a complete error-free scan with no member is absent. A `hidepid=1`/noaccess mount makes final confirmation fail rather than report absence; with `hidepid=2` (invisible) a hidden live member still cannot become absent because kill is a presence witness. Status as of 27 October 2026: research had reproduced the `ESRCH` defect on Linux; this correction was source-qualified on Darwin and cross-built, with Linux runtime proof pending at delivery. A cross-build does not prove lifecycle behavior. Other platforms explicitly lack native observation support.
A failed or unsupported observation returns `sys.Result{}` with an error matching
`errors.Is(err, sys.ErrTimeoutObservation)` (`timeout custody observation failed`),
including positive-timeout `sys` callers with no Context. Timeout signals are dispatched
independently and teardown is joined unless interruption/context takes precedence.
This is never `error:` feedback or an ending. A slow observation cannot delay
SIGTERM/SIGKILL or stop selection; ordinary successful observation can continue
waiting for an owned zombie to be reaped. A live PID outside the group does not
hold custody. No wall cap or retry budget is added.

A multi-round conversation is the caller's: after a terminal call, the next round's input appends `tools.OutputItem(terminal.CallID(), feedback)`. After a no-call ending it appends a user message `{"role":"user","content":feedback}`. `loop.Session` (below) does this for standalone callers.

```go
// Session is a standalone multi-round conversation with optional transcript persistence.
type SessionConfig struct {
    Root         string
    Role         provider.Role
    Instructions string   // "": DefaultInstructions
    Enabled      []string // generic tools; default read_file, write_file, list_files, search_text, shell
    Protected    []string // write_file refuses these paths (prevention only; not detection)
    Excluded     []string
    Terminal     []string // default ["finish"]
    Dir          string   // transcript directory ("" = in memory)
    Client       *provider.Client
    Session      *sys.Session
    Emit         func(api.Event) // event sink (nil: discard)
}
func NewSession(cfg SessionConfig) (*Session, error)
func ResumeSession(cfg SessionConfig) (*Session, error) // loads Dir/session.json (at most 64 MiB); refuses mismatch (protocol, role, instructions/definitions digest)
func (s *Session) Round(ctx context.Context, text string) (Result, error) // first: opening user message (plus the workspace snapshot of a small repository, see below); later: feedback per the rule above
```

**Workspace snapshot.** When a `Session` round starts with an empty conversation (the first round of `NewSession`, or a later round after rounds that all failed), the opening is the task text `{"role":"user","content":<task>}` followed by one more user message, the snapshot, computed before the first request by `tools.Tools.Snapshot()`. It is `tools.SnapshotHeader`, `\n\nlist_files:\n` and the `list_files` output (no arguments), then for every listed file shown `\n\nread_file <Go-quoted real path>:\n` and its `read_file` output, both as delivered to the model (after the 16384-byte bound); nothing follows the last section. A file is shown when `read_file` reads it, it is a regular file (in-root symlinks are followed), has at most 4096 bytes, no NUL byte and valid UTF-8; every other listed file appears in the listing only, and building the snapshot never waits on a FIFO. There is no snapshot, and the opening is the task alone, unless `list_files` and `read_file` are both enabled, `list_files` lists at least one path (not a non-Git root or an empty repository), at most 64 paths are listed and the shown files total at most 32768 bytes (never truncated). The snapshot becomes part of the conversation: it is carried once by every later request, written to `session.json` and kept exact by condensation. `ResumeSession` rounds and later rounds add none, and `loop.Run` never adds one. There is no option, event or field for it.

## 3. Process protocol (`kogen-loop/v1`)

### Commands

- `kogen-loop capabilities --json` prints one `api.Capabilities` object. It needs no network or credentials.
- `kogen-loop run --task FILE|-` reads one `api.Task` (strict JSON: unknown fields refused) and runs **one round**. It writes JSON Lines `api.Event`s to stdout, nothing else. Diagnostics go to stderr.
- `kogen-loop version` prints the module version/digest line.

### Task (`api.Task`)

JSON field names must match their defined spelling exactly, including in the task, `role`, and `session` objects. Names are compared after JSON escape decoding; unknown fields are refused.

```json
{
  "protocol": "kogen-loop/v1",
  "root": "/abs/working/dir",
  "role": {"provider": "chatgpt", "model": "gpt-6.1-sol", "effort": "medium", "base_url": ""},
  "instructions": "",
  "prompt": "what to do (first round) or feedback (resumed round)",
  "tools": ["read_file", "write_file", "list_files", "search_text", "shell"],
  "protected": [], "excluded": [],
  "terminal": ["finish"],
  "deadline_seconds": 0,
  "session": {"dir": "", "resume": false},
  "requires": []
}
```

`requires` lists capability names the caller depends on (for example `"session_resume"`). A missing capability fails before any request with `loop/unsupported_capability`.

### Events (`api.Event`)

Every line has `protocol`, `seq` (1-based, gapless), `time` (RFC 3339 UTC) and `type`. Types in v1:

| type | fields |
|---|---|
| `session.started` | `session_id`, `resumed` (bool), `role`, `capabilities_digest` |
| `request.started` | `n`, `owner`, `model`, `effort` |
| `request.attempt` | `n`, `record` (the provider observer record, credentials never included) |
| `response` | `n`, `response_id`, `usage` (`api.Usage`), `model_ms` (integer, every response) |
| `context.condensed` | `n` (the request it precedes), `requests` (summarization requests), `condensed_exchanges`, `kept_exchanges`, `bytes_before`, `bytes_after`, `limit`, `summary_bytes`, `usage` (`api.Usage` of the summarization requests; unknown stays null); `failed` (`true`) only on a condensation that failed after sending a summarization request, with `condensed_exchanges`, `kept_exchanges`, `bytes_after` and `summary_bytes` 0, emitted before the original input's attempts or the round's `error` |
| `tool.call` | `call_id`, `name`, `arguments_sha256` |
| `tool.result` | `call_id`, `name`, `result_sha256`, `bytes`, `cut` (bool), `elapsed_ms` (integer, every result), `rule` only for a refused shell call, `shell_wait` only for a shell call that reached its bounded wait (see [Shell time limit](#shell-time-limit)), `exit_status` (integer) only for a shell call that returns a completed command's result (see [Shell time limit](#shell-time-limit)), `error_kind` only for a tool error and `malformed_class` only for a malformed call (see [Tool error kinds and malformed call classes](#tool-error-kinds-and-malformed-call-classes)), `omitted_lines` only for a cut numbered `read_file` result and `recovers` only for a numbered `read_file` result that delivers lines an earlier cut read of the same file omitted (see [Tool result cut](#tool-result-cut-fixed)). `bytes` and `result_sha256` describe what the model received, after the cut. |
| `turn.timing` | `n` (the request number of the turn's `request.started`), `wall_ms`, `provider_wait_ms`, `backoff_ms`, `tool_ms` (object: tool name to the sum of the `elapsed_ms` of its results in the turn; `{}` when no tool ran), `tool_wall_ms`, `overhead_ms` (all integer milliseconds) |
| `round.ended` | `ending` (`terminal`/`no_call`), `terminal_tool`, `claim` (terminal arguments or final text — `output_text` and `refusal` parts in content order, newline-joined — bounded 16384 bytes; **a claim, not proof**), `requests`, `usage` (round total) |
| `error` | `class`, `reason`, `detail` (same shape as `sys.Error`) |
| `session.ended` | `status` (`ended`/`failed`/`interrupted`), `exit`, `timing` (the `turn.timing` keys except `n`, summed over the turns this process ran itself, plus `session_wall_ms`) |

`elapsed_ms` is the wall time in whole milliseconds from the moment the session starts running the call to the moment its output is complete (before the cut); it is measured with `Tools.Now`, a test seam that production leaves nil (`time.Now`) and that the `shell_wait` wait instants also read; it holds a number only.

`model_ms` is the wall time in whole milliseconds of that model turn, from the moment the session emits the turn's `request.started` to the moment it emits the turn's `response` event; `model_ms` and `elapsed_ms` use the same clock (`Tools.Now`, `time.Now` when nil).

`turn.timing` is the last event of every turn: the session emits it after the last event it emits for the turn (after the transcript is written, when the turn ends the round) and before the next turn's `request.started` or, after the last turn, before `round.ended`. A turn that fails after its `request.started` emits one too, before the `error` event. Each turn emits exactly one. The events only observe: without `turn.timing` and the `timing` field the stream is the stream of the earlier build apart from `seq` and `time`. Durations are whole milliseconds read from the clocks the engine already uses (`Client.Now` for the provider, `Tools.Now` for tools and the turn's wall time; `time.Now` when nil):

- `wall_ms` is the time from the turn's `request.started` to its `turn.timing`.
- `provider_wait_ms` is the sum of the `wall_ms` of the turn's `request.attempt` records, retries and condensation summarization attempts included.
- `backoff_ms` is the time between the attempts of one request: for consecutive attempts of the same `operation_id`, the difference of their `request_offset_ms` minus the earlier attempt's `wall_ms` (a `Retry-After` wait counts as advertised).
- `tool_ms` sums the `elapsed_ms` of the turn's `tool.result` events by tool name; a terminal call such as `finish` counts only when it produces a `tool.result` with an `elapsed_ms`.
- `tool_wall_ms` is the length of the union of the turn's tool call intervals (overlapping calls count once).
- `overhead_ms` is `wall_ms` minus `provider_wait_ms`, `backoff_ms` and `tool_wall_ms`, never negative.

`session.ended` `timing` sums those keys over the turns of the session the process ran (a resumed session counts only its own turns; a task refused before the session started has zeros) and adds `session_wall_ms`, the time from `session.started` to `session.ended` (0 when `session.started` was not emitted).

`session.ended` is always the last line. Callers must ignore unknown fields and unknown event types inside the same major version.

### Tool error kinds and malformed call classes

A `tool.result` is an error when its delivered text starts with `error: ` or `refused: `. It then carries exactly one of `error_kind` (a well-formed call whose tool failed) or `malformed_class` (the call itself is wrong); every other result carries neither. Both are strings from the fixed vocabularies below (`api.ToolError*`, `api.Malformed*`), never the error text or the arguments, and nothing the model receives changes. Terminal calls have no `tool.result`; `exit status: N` texts, shell envelopes, `(no matches for <pattern>)`, `(no matches for <pattern> under <path>)`, `(no files)`, `(no files under <path>)`, typed `view_image` parts and `documentation` results are not errors; `probe` has no category. Results that deliver an `exit status: N` text or a completed shell envelope carry `exit_status` with the command's status, whatever its value, and still no `error_kind`.

`malformed_class`:

| class | condition |
|---|---|
| `unknown_tool` | the name is not an enabled tool (unknown, or known but not enabled) |
| `missing_argument` | a required string argument is absent: `path` of `read_file`, `write_file`, `replace_text` and `view_image`, `content` of `write_file`, `old_text` and `new_text` of `replace_text`, `pattern` of `search_text`; an empty `path` of `read_file`; a `shell` call with neither a non-blank string `command` nor a non-blank string `handle` |
| `wrong_argument_type` | that argument is present but not a string (JSON `null` included); a `shell` `command` that is not a string without a non-blank `handle`; a `read_file` `start_line` or `end_line` that is not a JSON integer or is too large to represent; a `read_file` `start_line` below 1 |
| `conflicting_arguments` | a `shell` call with both a non-blank string `command` and a non-blank string `handle`; a `read_file` `end_line` before its effective start |

Where a tool checks several arguments the class follows the one the text names (`write_file` checks `path` before `content`; `read_file` checks `path`, then `start_line`, then `end_line`). An exact empty `path` string of `read_file` returns `error: path is empty; give the path of a file to read`, with malformed class `missing_argument` and no error kind, before checking line arguments or reading a file. Whitespace is not trimmed: a single space is a file name, and `.` keeps the folder refusal.

`read_file` line ranges: a `start_line` or `end_line` that is not a JSON integer (a string, a number written with a fraction or an exponent, `null`, a boolean, an array, an object) returns `error: argument <name> must be an integer`, and a number too large to represent as a float64 (`1e999`) returns `error: argument <name> is a number too large to represent`; integers beyond int64 are still clamped. A `start_line` below 1 (zero or negative) returns `error: start_line must be at least 1, got <start_line>`, the value printed as the call gave it (`0`, `-5`; `-0` prints `0` and a negative integer beyond int64 prints `-9223372036854775808`), with malformed class `wrong_argument_type` and no error kind; it is checked right after `start_line` is decoded, before `end_line` is examined and before the file is read, so it holds for a missing path and wins over the `end_line` refusal below, and it is never raised to line 1. An `end_line` smaller than the effective start (`start_line`, else 1 when there is no `start_line`) returns `error: end_line <end_line> is before start_line <start>` (`end_line 1` with `start_line 3` gives `error: end_line 1 is before start_line 3`), checked before the file is read. A `start_line` greater than the file's line count (a final newline ends the last line) returns the notice `(start_line <start> is past the end of <path>; line count: <N>)`, with `<path>` as given, and carries no error kind or malformed class. When `end_line` is greater than the file's line count and there is at least one line in range, the numbered lines are followed on a new final line by `(end_line <end> is past the end of <path>; line count: <N>)`, with the requested `end_line` as decoded (clamped to int64) and `<path>` exactly as given. This is a normal result with no error kind or malformed class. An `end_line` at or before the last line adds no note. The `start_line` past-the-end check takes precedence and returns only its existing notice, even when `end_line` is also past the end. A file with zero bytes returns the text `(empty file)` whatever `start_line` and `end_line` say (after the argument checks above), before any line-range check and so never the past-the-end notice; it is a normal text result with no error kind or malformed class. A file with any content, even a lone newline (`1\t`), keeps numbered output. The workspace snapshot shows the same `(empty file)` for a zero-byte file (`tools.EmptyFileText`). `tools.DecodeArguments` keeps an arguments object that holds a number too large for a float64, as a `json.Number` of its literal text.

`error_kind`:

| kind | condition |
|---|---|
| `not_found` | `read_file` or `replace_text` of a path that does not exist, or a `path` of `list_files` or `search_text` that does not exist under the root |
| `is_folder` | `read_file` or `write_file` of a folder |
| `outside_root` | root containment refused the path of `read_file`, `view_image`, `list_files` or `search_text` (`~`, absolute outside the root, `..` escape, symlink leaving the root, top-anchored Git pathspec) |
| `file_error` | any other file-system failure of `read_file`, `write_file`, `replace_text` (including an `old_text` that is not found or is ambiguous), or resolving the path of `list_files` or `search_text` |
| `protected` | `write_file` or `replace_text` refused a protected path |
| `git_failed` | the Git command of `list_files` or `search_text` failed or could not start, or the `search_text` pattern is empty, contains a NUL byte or is not valid RE2 |
| `unknown_shell_handle` | a `shell` retrieval with an unknown or expired handle |
| `foreign_kill` | the foreign-kill filter refused a `shell` command (`rule` stays in the event) |
| `invalid_image` | `view_image` of a string path inside the root that is missing, not a regular file, outside the byte limits or not a supported PNG |

### Usage (`api.Usage`)

`{"input": n|null, "cached": n|null, "output": n|null, "reasoning": n|null, "state": "complete"|"partial"|"unknown", "source": "provider"}`

`state` is computed over these four categories. Inconsistent provider usage becomes all `null` with `unknown`. A round total is `null` for a category as soon as one response lacks it.

### Exit codes

| code | meaning |
|---|---|
| 0 | the round ended (`round.ended` emitted) |
| 1 | runtime or provider failure, including a missing sign-in (`error` emitted) |
| 2 | invalid task, unsupported protocol or capability, missing transcript, `session_mismatch` |
| 130 / 143 | interrupted by SIGINT / SIGTERM (`session.ended` status `interrupted`) |

### Control

- SIGINT or SIGTERM cancels the round, terminates all tool process groups (L6) and exits.
- `deadline_seconds` > 0 bounds the whole round. Expiry is `error` `loop/deadline` with exit 1.
- stdin carries only the task (`--task -`). There's no interactive control channel in v1.

### `replace_text`

`replace_text` refuses an empty `path` string with `error: path is empty; give the file to write` and error kind `file_error`, before anything is created, read or written. Whitespace is not trimmed: a single space is a file name.

`replace_text` takes the required strings `path`, `old_text` and `new_text` and replaces the single occurrence of `old_text` in an existing file, leaving the rest byte for byte; success is `ok: replaced 1 occurrence at line <N>; file now has <M> lines`, where `<N>` is the 1-based start line of the match in the original file and `<M>` is the edited file’s line count (a final newline ends the last line rather than starting another). The word `lines` is used even when `<M>` is 1. It resolves the path, refuses protected paths and writes atomically exactly as `write_file` does. A missing file (including a missing parent folder) returns `error: <path> does not exist` with error kind `not_found`; no file or folder is created. An `old_text` that is not found (`error: <path>: old_text not found`), one that occurs more than once (`error: <path>: old_text is ambiguous: it occurs <N> times, starting on lines <l1>, <l2>, ...`, giving the count of non-overlapping occurrences and the 1-based line on which each of the first 5 starts, and ending with ` (more occurrences exist)` when more than 5 occur) or an empty `old_text` (`error: <path>: old_text must not be empty`) is a `file_error` that leaves the file unchanged; no file or folder is created. An empty `old_text` is refused after all three arguments are decoded as strings, before the path is resolved or any file is read, so this is the answer even when the file is missing; the path in the refusal is exactly as the caller wrote it. A file that contains a NUL byte or is not valid UTF-8 is binary, as for `read_file`: `replace_text` refuses it after reading it and before counting occurrences, so even an `old_text` that does not occur gets this answer, with `error: <path>: binary file (contains a NUL byte or is not valid UTF-8); not edited` and error kind `file_error`, and leaves the file byte for byte unchanged.

When `old_text` is absent as written but occurs exactly once after reading every CRLF (`\r\n`) in the file as `\n`, the not-found error adds a hint that the file uses CRLF line endings, names the match as `starting at line <N>` (1-based), and suggests using `\r\n` for line breaks in `old_text`. This remains a `file_error` and leaves the file byte for byte unchanged. If the normalised text has no match or more than one match, no CRLF hint is added. Successful replacement still operates on the original bytes, preserving CRLF endings elsewhere.

When `old_text` is not found, but `old_text` with its leading and trailing spaces, tabs and newlines removed (a carriage return is not removed) is non-empty and occurs exactly once in the file, the not-found error also ends with `; old_text matches once without its leading and trailing whitespace, starting at line <N>; remove that whitespace from old_text`, where `<N>` is the 1-based line on which that trimmed match starts in the file; when the CRLF hint also applies, this hint follows it. This remains a `file_error` and leaves the file unchanged. If the trimmed text is empty, absent or occurs more than once, no trimmed-match hint is added; the existing CRLF hint may still apply.

### Atomic `write_file`

`write_file` refuses an empty `path` string with `error: path is empty; give the file to write` and error kind `file_error`, before anything is created, read or written. Whitespace is not trimmed: a single space is a file name.

A successful `write_file` answers `ok: created <path> (<n> bytes)` when the destination did not exist and `ok: replaced <path> (<n> bytes)` when it did (a destination reached through a link or hard link counts as existing; a dangling link whose target is created counts as new). `<path>` is the `path` argument exactly as given and `<n>` is the byte length of `content`, also for empty content (`0 bytes`). Failed and refused writes keep their text and error kind.

`write_file` writes a temporary file next to the target (mode 0666 for a new file, subject to the umask; an existing regular file keeps its permission bits), checks the write and the close, and only then renames it over the target. A failed write leaves the previous bytes and removes the temporary file; the result is `error: <path>: <reason>`. An existing symlink is followed and remains a link. A link before a `..` is followed first, and an unresolvable link there is a file error. An existing folder, including one reached through a symlink, is refused before creating a temporary file with error_kind `is_folder` and text `error: <path> is a folder; choose a file path inside it`, using the path argument exactly as given. Other nonregular targets (`einval`) and files the caller cannot write (`eacces`) are refused without a change, as are paths named in `Tools.Protected` either directly or as the resolved destination (including dangling links). A protected refusal names the root-relative protected destination and occurs before creating directories or changing bytes. This protection does not confine writes to the root or guard against concurrent link changes. Because the replacement is a new inode, a hardlink alias keeps the previous bytes; this is not a filesystem sandbox, and no multi-file transaction or directory-fsync durability is promised. A file in a folder the caller cannot write to can no longer be replaced in place.

### Missing session

`loop.Direct.Request` and `provider.Client.Respond` refuse a nil `*sys.Session` with a `*sys.Error` of class `validation`, reason `missing_session` and detail `Session is required` (`validation/missing_session: Session is required`), before any credential is read or request is sent.

### Session resume (capability `session_resume: "transcript"`)

With `session.dir`, the loop writes `session.json` atomically (0600, directory 0700) **after each completed round**:
`{protocol, session_id, role, instructions_sha256, definitions_sha256, terminal, input, cut_reads}`. `terminal` is `{"call_id", "name"}` of the last round's terminal call, or `null` after a no-call ending. `cut_reads` is the session's cut-read records (see "Tool result cut"), an array of `{"call_id", "file", "from", "to"}` objects in the order their cut `tool.result` events were emitted, with `file` the root-relative cleaned path; the member is omitted when the session holds no records. The provider cache/routing identity is always the `session_id`, so it survives a resume; existing provider length normalization still applies. A standalone `Session` answers every unanswered call id of the previous round with the feedback.

`resume: true` loads it, refuses any mismatch (`loop/session_mismatch`), and runs one more round with `prompt` as feedback (rule in §2). `resume: true` refuses a `session.json` larger than 67108864 bytes with `loop/session_mismatch` and the detail `the session transcript at <path> is <size> bytes, more than the limit of 67108864 bytes`, before reading it; a file of at most 67108864 bytes is decoded directly from the open file. A crash inside a round resumes from the last completed round. Tool effects after that boundary are the caller's to inspect: the loop doesn't replay or undo them. This standalone transcript is **not** Kogen's checkpoint format. Kogen keeps its own custody through hooks.

## 4. Capabilities (`api.Capabilities`)

```json
{
  "protocol": "kogen-loop/v1", "library": "loop/v1", "version": "<digest or dev label>",
  "providers": ["chatgpt", "supergrok", "opencode-go", "anthropic", "openai-compatible", "messages-compatible"],
  "tools": ["read_file", "write_file", "replace_text", "list_files", "search_text", "shell", "view_image", "documentation"],
  "terminal_default": ["finish"],
  "session_resume": "transcript",
  "context_policies": ["condense_over_budget"],
  "usage": "provider",
  "images": true,
  "subagents": false,
  "compaction": true
}
```

`false` and missing capabilities are real absences, not hidden equivalents. Subagents, alternative read/edit tools and review/build mechanisms are future experiments behind `HandleCall` and tool registration. Defaults don't change without scoped evidence.

## 5. Errors

Typed `sys.Error{Class, Reason, Detail, Exit}`. Provider errors keep their existing classes and texts (moved from Kogen). New loop classes:
- `loop/context_budget_exceeded`
- `loop/deadline`
- `loop/unsupported_capability`
- `loop/session_mismatch`
- `loop/invalid_task`
- `loop/unsupported_protocol`

## 6. Versioning and compatibility

- **Additive changes in v1** (new optional task field with a safe default, new event type or field, new capability) need a contract note in this file and a conformance fixture. Callers ignore unknowns.
- Native Anthropic Messages terminal `invalid_response` attempts optionally carry
  `provider_failure` in the attempt record and typed error. Its string-enum
  `anthropic_invalid` category may have one of `error_type`, `stop_reason`,
  `block_type`, or `delta_type`; unrecognized or ill-typed values are `unknown`.
  These allowlisted values contain no provider messages or payloads. A null
  `ttft_ms` does not prove no first token (non-streaming reads and streams without a
  parsed delta report null), and unknown `usage_state` does not
  prove no processing. A false failed end-turn/tool-use marker does not identify
  the cause. Diagnostics do not change retry or validity decisions.
- Every provider attempt record also carries stream observations, in integer
  milliseconds relative to that attempt's own start and reset on each retry:
  `headers_ms` (after the client's successful Do), `first_byte_ms`, `last_byte_ms`
  (the latest positive read of any bytes, keep-alives included), `last_progress_ms` (the
  latest progress read of a stream, or the headers or latest read with a non-whitespace
  byte of a body read whole; null when none came, so on a streaming route null means no
  first progress), `ttft_ms` (the first parsed Responses `*.delta` or Messages `content_block_delta` /
  `message_delta` event), `max_gap_ms`, `gap_hist` (six counts of gaps between
  consecutive positive-byte reads: [0,1s], (1s,10s], (10s,30s], (30s,60s], (60s,120s],
  over 120s), `stream_bytes` and `end_reason` (`complete`, `transport`, `cancel`,
  `budget`, `idle` or `output_limit`, with the precedence of the transport-failure path; a stream cut
  before its completion is `transport` even where the parser reads EOF as the end).
  `idle` marks an attempt ended by the first-byte or idle timeout (see Client response
  budget), on every route including Chat Completions. `output_limit` marks an attempt
  ended by the visible output limit (see Client response budget). Missing observations are null.
  Chat Completions and error-body reads set only `headers_ms`, `last_byte_ms` and
  `last_progress_ms`. An attempt ended by silence shows `end_reason` `idle` with
  `last_byte_ms` and `last_progress_ms`. `stream_bytes` still counts every byte. The
  observations themselves change nothing; the only enforcement is the per-attempt
  first-byte and idle timeout and the visible output limit above, and requests, budgets and results are unchanged.
- Every provider attempt record also carries two keys read as the attempt starts, on every route and
  mode (completed, failed and cancelled attempts, `Request.Single`, condensation). `request_offset_ms`
  is an integer: the whole milliseconds from the request start to this attempt's start, on the
  `Client.Now` clock. The request start is the instant `Client.Respond` begins the call, the same one
  from which the response budget counts and the same for every attempt of the call; the attempt start
  is the instant of the record's `timestamp`. So time before the first attempt (a credential refresh)
  counts in the first offset, and a later attempt's offset includes the earlier attempts and every
  backoff, `Retry-After` and origin wait. `load_average` is the host's 1, 5 and 15 minute load averages
  in that order, a JSON array of three numbers each rounded to two decimals (`[9.82, 8.26, 7.69]`), read
  from `vm.loadavg` on darwin and `/proc/loadavg` on linux; it is `null` on any other platform and
  whenever the read fails, which never fails or delays the attempt. Nothing else in the record, the
  requests, retries, waits, budgets or results changes.
- Native ChatGPT attempt records and authentication failures also carry an additive `authentication`
  object: in the attempt record, and for an auth failure in the typed `sys.Error.ProviderFailure` and
  the rendered `provider failure:` line. `route` is `chatgpt_oauth` (a saved interactive OAuth login)
  or `managed_access` (a managed access snapshot); `refresh_outcome` is `not_attempted`, `accepted` or
  `refused`. A refusal adds a bounded `failure_class` and the token endpoint's `http_status` nested
  here (a top-level `http_status` still refers to inference, never the token endpoint).
  `failure_class` is an allowlisted OAuth error code (`invalid_grant`, `refresh_token_expired`,
  `refresh_token_reused`, `refresh_token_invalidated`, `temporarily_unavailable`, `server_error`,
  `invalid_request`, `invalid_client`, `unauthorized_client`, `unsupported_grant_type`,
  `invalid_scope`) read only from a well-typed flat `error` string or nested `error.code` string;
  without a recognized code it is `invalid_response` (HTTP 200 without a usable access token),
  `http_error` (another received HTTP failure), `local_stop` (refresh could not proceed locally, e.g.
  a lock wait that spends the budget) or `credential_unavailable` (no usable saved interactive login).
  `reauthorization_required: true` appears only when the recorded cause establishes it: `invalid_grant`,
  the three refresh-token expiry/reuse/invalidation classes, and `credential_unavailable`; it is
  omitted for a bare inference 401, an unclassified token HTTP error, malformed or unknown provider
  data, or a local/transport stop. A completed exchange (HTTP 200 with a nonempty access token) is
  `accepted` even if saving the rotating credentials then fails (`local_stop` alongside `accepted`).
  The retained inference 401 that triggers recovery carries its refresh result and stays ahead of any
  retry record; accepted refresh evidence carries to the retry that uses it, and a later refresh
  reports its own result. Inference accounting and timing exclude the refresh exchange. The object
  holds no token, callback data, authorization header, raw provider body, description, request URL or
  transport error text. Other providers' records and errors are unchanged, and refresh, retry,
  fallback and storage behavior are unchanged.
- **Breaking changes** (removed or renamed field, changed meaning, changed engine order, changed default behavior) need `kogen-loop/v2` and `loop/v2`, and consumers must migrate deliberately.
The external reference described a Kogen-owned synchronized copy at
`cli/third_party/kogen-loop/`, a `replace` directive, sync script and
`cli/loop-pin.json` digest checks. That is historical integration context, not
implemented machinery or a verified current consumer/pin in this repository.
Kogen-side synchronization and pin updates remain outside this component's scope.

## 7. Conformance

`conformance/` holds recorded fake-provider exchanges and expected event sequences. A change that alters an expected sequence must update the fixture in the same reviewable change and say why. Required cases:
- terminal ending;
- no-call ending;
- multi-call batch with terminal in the middle (later calls still run; terminal output not appended);
- handled call;
- hook error stops the round;
- tool result cut;
- sending irreducible over-target input within the model context, refusal only above that context, and condensation of a reducible request (`context.condensed`);
- deadline;
- interruption with a running shell child (group terminated);
- strict task refusal;
- `requires` refusal;
- transcript resume and mismatch refusal;
- usage `unknown` preserved as `null`.

## Tool result cut (fixed)

The engine cuts a text tool result it delivers to 16384 UTF-8 bytes including the omission marker: it keeps the first 4096 bytes and a suffix, each backing off an incomplete UTF-8 character, around a marker counting the bytes actually absent. When the head ends at a line boundary and the tail starts just after one, the marker is `\n[... L lines, N bytes omitted ...]\n` with `L` the complete lines omitted (`1 line` for one); when the text is numbered `read_file` text (every line `N<tab>` with consecutive numbers) it is `\n[... L lines (a-b), N bytes omitted ...]\n`, where `a`-`b` are the omitted line numbers, so `start_line=a`, `end_line=b` recovers them. Every other cut, such as inside one long line, keeps the byte-only `\n[... N bytes omitted ...]\n`. Fitting text is verbatim, cutting is idempotent and typed Output passes unchanged. Package `Cut(string)` and `Output.Cut()` apply it; there is no option to change the bound or the head. `Run`/`Call` return raw results; the engine applies the cut where it delivers a result it executed. Standalone sessions, replay, definitions and typed images are unchanged.

A standalone session (`loop.Session`, `kogen-loop run`) makes recovery observable with two additive `tool.result` fields; neither holds file contents, paths or raw arguments, and nothing the model receives changes. `omitted_lines` is `[a, b]`, appearing only on a cut `read_file` result whose raw text is numbered `read_file` text: `a` is the number of the line holding the first omitted byte and `b` that of the line holding the last omitted byte, each line counting with the `\n` that ends it (for a line-aligned cut the marker's range, so `[... 334 lines (70-403), 20618 bytes omitted ...]` gives `[70, 403]`; a byte-only cut inside long lines gives the lines delivered only in part or not at all). `recovers` is an array of `{"call_id": <id>, "lines": <n>}` objects, appearing only on a numbered `read_file` result that delivered at least one line of an earlier cut read of the same file: one entry per such earlier cut, in the order the cut `tool.result` events were emitted, with `call_id` as that call's events show it and `n` (at least 1) the line numbers of its `omitted_lines` range this result delivered as complete lines (all its raw lines when uncut, its raw lines minus its own `omitted_lines` when cut). A result that recovers nothing has no `recovers` key. "Earlier" means an earlier cut `read_file` `tool.result` of the same `loop.Session`, across its rounds; the records are saved in `session.json` as `cut_reads` and restored by `ResumeSession`, so a resumed round in a new process recovers lines an earlier round's cut omitted, and a `session.json` without them resumes with none. "Same file" compares the cleaned path the path argument gives when joined to `Root` if relative (symlinks are not resolved), so `big.txt`, `./big.txt` and `<root>/big.txt` are one file. Another file, lines outside the omitted range (60-69 or 404-410 against 70-403) and reads after an uncut result are not recoveries; a partial overlap counts only the overlap (400-405 against 70-403 gives `lines: 4`); a cut read never recovers itself and a later cut read of the file is one more record; the file's content is not compared. No other result carries either field. `loop.Run` emits no events and is unchanged.

## Documentation byte bounds (fixed)

The documentation tool fits body and sources to a 16384-byte encoded JSON target (not runes or body length); unusually large query, URL or operation metadata can exceed that target, as in the unchanged default behavior. It reads at most the first 8388608 bytes of one response body and never reads beyond that cap. A fetch whose response body was read (statuses `retrieved`, `untrusted` and `not_found`) reports `body_completeness`, classified from evidence available within the cap only: `complete` when EOF was observed while reading below the cap, or the body filled the cap and the response's valid `Content-Length` equals 8388608; `capped` when the body filled the cap and a valid `Content-Length` above 8388608 proves the response is larger, so the body is its 8388608-byte prefix; `unknown` when the body filled the cap with neither observed EOF nor decisive framing (chunked or close-delimited), even if exactly 8388608 bytes were sent. A full buffer alone never proves `complete` or `capped`, and no extra byte is read to resolve it. Fetch outcomes with no body read (`unreachable`, `unsupported`) and every search result carry no `body_completeness`. Neither is configurable; `tools.Documentation` has `UserAgent`, `Timeout` (20 s default) and `PublicSearch` only. Fitting keeps the existing order (body halves, sources drop last-first, the untrusted marker stays). The engine's 16384-byte result cut applies to every delivered result.

## Ranged documentation reads (Go tools only)

A documentation `fetch` accepts optional `offset` (integer) and `find` (string). `offset` is a byte index into the decoded body (after the 8388608-byte body prefix and UTF-8 repair); an interior UTF-8 position moves back to its rune start, a negative offset is zero and one past the end is the end. An empty `find` is absent. `find` is case-insensitive: among matches at or after the normalized offset the first Markdown ATX heading line wins, otherwise the first text match; the body starts at that line's beginning (never before the offset). Original byte coordinates are kept. No match is the ordinary status `not_found` with an empty body, a short `error` note, the correct `body_total`, the source URL, `untrusted` true and no `next_offset`.

Every fetch outcome reports `body_total`, the decoded body bytes (zero when no body was retrieved). A ranged fetch (`offset` or `find` given) also reports `body_offset`, the source byte where `body` starts. `next_offset`, present only when source remains after fitting, is the first unconsumed source byte (`body_offset` plus the source bytes emitted); the synthetic untrusted marker consumes no source bytes. Pass it as `offset` for the next call; each call is one independent fetch, nothing is cached and no limit, timeout or retry changes.

Exception: a plain fetch (no `offset`, no `find`) returns exactly the body bytes it always did and adds only `body_total`, `body_completeness` and, when truncated, `next_offset`; it never reports `body_offset`. Search output is unchanged.

## Goal loop (Go library)

`loop.GoalLoop` drives `loop.Run` with a `Goal` callback returning unmet items. `Run`
starts with the supplied input; `Resume` checks the goal first and, if needed, starts a
fresh conversation containing `Intent`, `Diff` and the unmet items. After every model
turn the goal is checked, and its complete unmet list is returned as user feedback.
Only an empty list reaches the goal; the `stuck` tool reports a reason and affected
files or scenarios instead. `GoalResult` reports the outcome, last unmet list, stuck
report, input, turns and conversations. Errors propagate unchanged.

For tool-call turns, unchanged tree fingerprints and unmet lists escalate from naming
the next item to a fresh conversation, then to the supplied stronger role if available,
and finally to an unchanged outcome. Changes reset the count; text-only turns do not
advance it. `Tree`, `Diff`, `Intent` and optional `Stronger` are supplied by the caller.
