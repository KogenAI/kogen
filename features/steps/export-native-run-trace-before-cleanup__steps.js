'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, When, Then, AfterAll } = require('@cucumber/cucumber');

const ROOT = path.resolve(__dirname, '../..');
const P = 'export-native-run-trace-before-cleanup';
const DOC_DIRS = ['spec/reference', 'docs'];
const TOP_KEYS = ['attempts', 'first_red', 'intent', 'limitations', 'lineage', 'request', 'schema', 'schema_version', 'selected_run', 'shape_refine', 'terminal', 'usage'];
const SECRETS = ['SECRET-LOG-TOKEN-5c1d', 'SECRET-CHECKPOINT-VALUE-9d2e', 'SECRET-OUTPUT-VALUE-77aa', 'SECRET-LEGACY-DETAIL-31bc', 'SECRET-ENV-VALUE-4b8e', 'go test ./...', 'go build ./...'];

const A = 'a1b2c3d4', B = 'e5f6a7b8', SLUG = 'trace-demo';
const BASE = '1'.repeat(40), T1 = '3'.repeat(40), T2 = '4'.repeat(40), COMMIT = '5'.repeat(40);

const temporary = [];
const scratch = prefix => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`))); temporary.push(d); return d; };
AfterAll(() => { for (const d of temporary) fs.rmSync(d, { recursive: true, force: true }); });

let built;
const binary = () => {
  if (!built) {
    built = path.join(scratch('kogen-trace-bin'), 'kogen');
    const env = { ...process.env, GOFLAGS: '-buildvcs=false', GOPROXY: 'off', GOTOOLCHAIN: 'local', GOWORK: 'off' };
    const r = spawnSync('go', ['build', '-o', built, '.'], { cwd: path.join(ROOT, 'cli'), env, encoding: 'utf8', timeout: 540000 });
    assert.equal(r.status, 0, `go build of the kogen CLI failed (${r.status}): ${r.stdout}${r.stderr}${r.error || ''}`);
  }
  return built;
};

const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fill = (w, text) => String(text).replaceAll('<out>', w.out || '<out>').replaceAll('<checkout>', w.repo);
const run = (w, args) => spawnSync(w.bin, args, { cwd: w.repo, env: w.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
const put = (w, rel, content) => {
  const file = path.join(w.repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
};
const lines = events => events.map(e => JSON.stringify(e)).join('\n') + '\n';

function snapshot(dir) {
  const out = {};
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { out[r + '/'] = 'dir'; walk(p, r); } else if (e.isSymbolicLink()) { out[r] = 'link:' + fs.readlinkSync(p); } else { out[r] = sha(fs.readFileSync(p)); }
    }
  };
  if (fs.existsSync(dir)) walk(dir, '');
  return out;
}
const withoutLocal = s => Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith('.kogen/local')));

const getPath = (value, dotted) => dotted.split('.').reduce((v, key) => {
  assert.ok(v !== null && v !== undefined && typeof v === 'object', `cannot read "${dotted}": "${key}" has no parent object`);
  return Array.isArray(v) ? v[Number(key)] : v[key];
}, value);
const stdoutJSON = w => {
  const text = w.result.stdout;
  assert.ok(text.endsWith('\n') && text.trimEnd().split('\n').length === 1, `standard output is not exactly one line: ${JSON.stringify(text)} (stderr ${JSON.stringify(w.result.stderr)})`);
  return JSON.parse(text);
};
const exported = (w, name) => {
  const file = path.join(w.out, name);
  assert.ok(fs.existsSync(file), `the export file ${name} does not exist in the output directory (entries: ${JSON.stringify(fs.readdirSync(w.out))}; exit ${w.result && w.result.code}; stdout ${w.result && w.result.stdout})`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
};
const expectValues = (what, doc, rows, w) => {
  for (const [p, json] of rows) {
    const expected = JSON.parse(fill(w, json));
    assert.deepStrictEqual(getPath(doc, p), expected, `${what}: "${p}" expected ${JSON.stringify(expected)}, got ${JSON.stringify(getPath(doc, p))}`);
  }
};
const sensitive = w => [...SECRETS, w.repo, w.home, w.base, w.out].filter(Boolean);
const scanKeys = (value, name, trail = '') => {
  if (Array.isArray(value)) value.forEach((v, i) => scanKeys(v, name, `${trail}.${i}`));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { assert.notEqual(k, name, `key "${name}" is present at ${trail}.${k}`); scanKeys(v, name, `${trail}.${k}`); }
};

function exportArgs(w, id, table) {
  const args = ['intent', 'export', id];
  for (const [k, v] of table.raw()) args.push(k, fill(w, v));
  return args;
}
function record(w, r) { w.previous = w.result; w.result = { code: r.status, stdout: r.stdout, stderr: r.stderr }; }

function writeFacts(w, id, extra) {
  put(w, `.kogen/local/facts/${id}.json`, {
    checkout_id: w.checkout.id, slug: SLUG, run_id: id, resumed_from: null, root_run: id, started_at: '2026-11-20T10:00:00Z',
    state: 'active', phase: 'building', verification_pass: null, verification: [], reviews: [], reason: null, blockers: [], commit: null,
    resume_status: 'unsupported', evidence_truncated: false,
    locations: { candidate: w.repo, run_dir: path.join(w.repo, '.kogen/local/runs', id), log: path.join(w.repo, '.kogen/local/runs', id, 'log.jsonl'), checkpoint: path.join(w.repo, '.kogen/local/runs', id, 'checkpoint.json') },
    ...extra,
  });
}
const row = (id, response, usage, extra = {}) => ({ event: 'provider_attempt', provider: { operation_id: `op-${id}`, attempt_id: `at-${id}`, provider_response_id: response, timestamp: '2026-11-20T10:00:00Z', outcome: 'completed', usage, wall_ms: 900, ...extra } });

function lineageFixture(w, side) {
  const comparison = {
    after_pass: 1,
    checks: [
      { name: 'build', command: 'go build ./...', before: { state: 'passed' }, after: { state: 'passed' } },
      { name: 'test', command: 'go test ./...', before: side === 'baseline' ? { state: 'failed', status: 1, output: 'SECRET-OUTPUT-VALUE-77aa' } : { state: 'passed' }, after: { state: 'failed', status: 2, output: 'SECRET-OUTPUT-VALUE-77aa' } },
    ],
  };
  const green = { after_pass: 2, checks: comparison.checks.map(c => ({ ...c, after: { state: 'passed' } })) };
  writeFacts(w, A, { state: 'no_progress', phase: 'verifying', reason: 'no_progress', verification_pass: null,
    verification: [{ n: 1, green: false, tree: T1, failing: ['test'], not_run: [], path: path.join(w.repo, '.kogen/local/runs', A, 'log.jsonl') }], reviews: [] });
  writeFacts(w, B, { resumed_from: A, root_run: A, started_at: '2026-11-20T11:00:00Z', state: 'landed', phase: 'committing', reason: 'landed', commit: COMMIT,
    verification: [{ n: 2, green: true, tree: T2, failing: [], not_run: [] }],
    reviews: [{ n: 1, verdict: 'approved', findings: [{ severity: 'note', text: 'SECRET-LOG-TOKEN-5c1d' }, { severity: 'note', text: 'second' }] }] });
  put(w, `.kogen/local/runs/${A}/result.json`, { slug: SLUG, build: A, outcome: 'no_progress', start_head: BASE, passes: 1, not_run: [], reviews: 0, repairs: 0,
    usage: { input: 100 }, model_active_ms: 1500, unknown_requests: 0, attempt_usage: { input: 100 }, resumed_from: null, root_build: null, check_comparison: comparison });
  put(w, `.kogen/local/runs/${B}/result.json`, { slug: SLUG, build: B, outcome: 'landed', start_head: BASE, passes: 2, not_run: [], reviews: 1, repairs: 1, commit: COMMIT,
    usage: { input: 150 }, unknown_requests: 0, attempt_usage: { input: 50 }, resumed_from: A, root_build: A, check_comparison: green });
  put(w, `.kogen/local/runs/${A}/log.jsonl`, lines([
    { event: 'phase_duration', phase: 'building', timestamp: '2026-11-20T10:00:00Z', wall_ms: 1200 },
    { event: 'phase_duration', phase: 'verifying', timestamp: '2026-11-20T10:00:02Z', wall_ms: 800 },
    { event: 'tool_call', name: 'shell', arguments: { command: 'echo SECRET-LOG-TOKEN-5c1d' } },
    row('a1', 'resp-a1', { input: 100, cached: 0, output: 20 }, { phase: 'building', role: 'build', configured_model: 'model-x', effective_model: 'model-x-2026', configured_effort: 'high' }),
  ]));
  put(w, `.kogen/local/runs/${B}/log.jsonl`, lines([
    row('a1', 'resp-a1', { input: 100, cached: 0, output: 20 }, { phase: 'building', role: 'build', configured_model: 'model-x', effective_model: 'model-x-2026', configured_effort: 'high' }),
    row('b1', 'resp-b1', { input: 50, cached: 10, output: 5 }, { timestamp: '2026-11-20T11:00:05Z', phase: 'reviewing', role: 'review', configured_model: 'model-y' }),
  ]));
  for (const id of [A, B]) {
    put(w, `.kogen/local/runs/${id}/approval.json`, { approved: SLUG, by: 'fixture', hash: sha(id) });
    put(w, `.kogen/local/runs/${id}/checkpoint.json`, { stage: 'verify', api_key: 'SECRET-CHECKPOINT-VALUE-9d2e', run: id });
  }
  put(w, `.kogen/local/shaping/${SLUG}/events.ndjson`, lines([
    { event: 'executor_started', executor: 'claude-code', role: 'shape', model: 'model-shape', effort: 'high', session_id: 'SECRET-LOG-TOKEN-5c1d' },
    { event: 'executor_tool', name: 'Bash', arguments: { command: 'echo SECRET-LOG-TOKEN-5c1d' } },
  ]));
  put(w, '.kogen/local/refinements/0123456789abcdef/result.json', { slug: SLUG });
  put(w, '.kogen/local/refinements/0123456789abcdef/events.ndjson', lines([{ event: 'executor_started', executor: 'claude-code', role: 'refine', model: 'model-refine' }]));
  w.snapshot = snapshot(path.join(w.repo, '.kogen/local'));
}

Given(`${P}: a Kogen project checkout and the CLI built from the current sources`, { timeout: 600000 }, function () {
  const bin = binary();
  const base = scratch('kogen-trace'), home = path.join(base, 'home'), repo = path.join(base, 'checkout');
  fs.mkdirSync(home); fs.mkdirSync(repo);
  fs.writeFileSync(path.join(home, '.gitconfig'), '');
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', KOGEN_TRACE_ENV_SECRET: 'SECRET-ENV-VALUE-4b8e' };
  assert.equal(spawnSync('git', ['init', '-q', repo], { env, encoding: 'utf8' }).status, 0, 'git init failed');
  fs.mkdirSync(path.join(repo, '.kogen'));
  fs.writeFileSync(path.join(repo, '.kogen/project.yaml'), 'version: 1\n');
  this.k = { bin, base, home, repo, env };
  const ctx = run(this.k, ['context']);
  assert.equal(ctx.status, 0, `kogen context failed: ${ctx.stdout}${ctx.stderr}`);
  this.k.checkout = JSON.parse(ctx.stdout).checkout;
  assert.equal(this.k.checkout.root, repo, 'the checkout root is the canonical repository path');
});

Given(`${P}: a two-attempt lineage whose first red is on the {word}`, function (side) {
  assert.ok(['baseline', 'candidate'].includes(side), `unknown side ${side}`);
  lineageFixture(this.k, side);
});

Given(`${P}: a legacy run {string} whose result holds only its slug, build, outcome and one unknown request`, function (id) {
  const w = this.k;
  writeFacts(w, id, { slug: 'legacy-demo', started_at: undefined, state: 'no_progress', phase: 'reviewing', reason: 'no_progress' });
  put(w, `.kogen/local/runs/${id}/result.json`, { slug: 'legacy-demo', build: id, outcome: 'no_progress', unknown_requests: 1, detail: 'SECRET-LEGACY-DETAIL-31bc' });
  w.snapshot = snapshot(path.join(w.repo, '.kogen/local'));
});

Given(`${P}: an unfinalized run {string} with only its facts record`, function (id) {
  const w = this.k;
  writeFacts(w, id, { started_at: undefined, state: 'active', phase: 'verifying' });
  w.snapshot = snapshot(path.join(w.repo, '.kogen/local'));
});

Given(`${P}: a private output directory`, function () {
  this.k.out = path.join(this.k.base, 'managed-output');
  fs.mkdirSync(this.k.out, { mode: 0o700 });
});

Given(`${P}: the destination is prepared as {string}`, function (kind) {
  const w = this.k;
  w.watch = [w.out];
  if (kind === 'an existing file with other bytes') fs.writeFileSync(path.join(w.out, 'trace.json'), 'different\n');
  else if (kind === 'a symbolic link') { fs.writeFileSync(path.join(w.out, 'target.json'), 'target\n'); fs.symlinkSync(path.join(w.out, 'target.json'), path.join(w.out, 'trace.json')); }
  else if (kind === 'a path inside the checkout') w.watch = [w.repo];
  else assert.equal(kind, 'a missing parent directory', `unknown destination kind ${kind}`);
  w.before = w.watch.map(d => snapshot(d));
});

When(`${P}: I run kogen intent export {string} with the options:`, function (id, table) {
  record(this.k, run(this.k, exportArgs(this.k, id, table)));
});

When(`${P}: I run the cleanup caller for run {string} with the options:`, function (id, table) {
  const r = run(this.k, exportArgs(this.k, id, table));
  record(this.k, r);
  // The runner's cleanup boundary: the disposable checkout goes away only when the export succeeded.
  if (r.status === 0) fs.rmSync(this.k.repo, { recursive: true, force: true });
});

When(`${P}: I retry the cleanup caller for run {string} into {string} in the output directory`, function (id, name) {
  const r = run(this.k, ['intent', 'export', id, '--output', path.join(this.k.out, name)]);
  record(this.k, r);
  if (r.status === 0) fs.rmSync(this.k.repo, { recursive: true, force: true });
});

When(`${P}: I record the usage and inspect output of run {string}`, function (id) {
  const w = this.k;
  const usage = run(w, ['intent', 'usage', id, '--lineage', '--json']), inspect = run(w, ['intent', 'inspect', id, '--json']);
  assert.equal(usage.status, 0, `usage failed: ${usage.stdout}${usage.stderr}`);
  assert.equal(inspect.status, 0, `inspect failed: ${inspect.stdout}${inspect.stderr}`);
  w.recorded = { usage: usage.stdout, inspect: inspect.stdout };
});

When(`${P}: I run kogen intent export with --help`, function () {
  record(this.k, run(this.k, ['intent', 'export', '--help']));
});

Then(`${P}: the recorded usage command totals are:`, function (table) {
  expectValues('usage totals', JSON.parse(this.k.recorded.usage).data.totals, table.raw(), this.k);
});

Then(`${P}: the recorded inspect output has values:`, function (table) {
  expectValues('inspect output', JSON.parse(this.k.recorded.inspect), table.raw(), this.k);
});

Then(`${P}: the exit code is {int}`, function (code) {
  assert.equal(this.k.result.code, code, `exit code: expected ${code}, got ${this.k.result.code}; stdout ${JSON.stringify(this.k.result.stdout)} stderr ${JSON.stringify(this.k.result.stderr)}`);
});

Then(`${P}: standard output is one JSON line whose values are:`, function (table) {
  expectValues('standard output', stdoutJSON(this.k), table.raw(), this.k);
});

Then(`${P}: standard output contains {string}`, function (text) {
  assert.ok(this.k.result.stdout.includes(text), `standard output does not contain ${JSON.stringify(text)}: ${JSON.stringify(this.k.result.stdout)}`);
});

Then(`${P}: standard output contains none of the sensitive strings`, function () {
  for (const s of SECRETS) assert.ok(!this.k.result.stdout.includes(s), `standard output leaks ${JSON.stringify(s)}`);
});

Then(`${P}: the receipt printed matches the exact bytes of {string} in the output directory`, function (name) {
  const w = this.k, doc = stdoutJSON(w), file = path.join(w.out, name);
  const bytes = fs.readFileSync(file);
  assert.equal(doc.data.sha256, sha(bytes), 'data.sha256 is the SHA-256 over the exact bytes of the file');
  assert.equal(doc.data.bytes, bytes.length, 'data.bytes is the length of the file');
  assert.equal(doc.data.receipt_id, `trace-${sha(bytes).slice(0, 16)}`, 'data.receipt_id is trace- and the first 16 hex characters of the digest');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'the export file has private permissions');
  assert.ok(bytes.length > 0 && bytes.indexOf(0x0a) === bytes.length - 1, 'the export is one JSON line ending in a newline');
});

Then(`${P}: the repeated receipt has the same receipt_id and sha256 as the first`, function () {
  const w = this.k;
  assert.ok(w.previous, 'two exports were run');
  const first = JSON.parse(w.previous.stdout).data, again = stdoutJSON(w).data;
  assert.equal(first.reused, false, 'the first export is not a reuse');
  assert.equal(again.receipt_id, first.receipt_id, 'receipt_id is stable');
  assert.equal(again.sha256, first.sha256, 'sha256 is stable');
  assert.equal(again.bytes, first.bytes, 'bytes is stable');
});

Then(`${P}: the exported file {string} has exactly the top-level keys:`, function (name, doc) {
  const keys = Object.keys(exported(this.k, name)).sort();
  assert.deepStrictEqual(keys, doc.split('\n').map(s => s.trim()).filter(Boolean).sort(), 'top-level keys of the export');
  assert.deepStrictEqual(keys, TOP_KEYS, 'top-level keys of the export');
});

Then(`${P}: the exported file {string} has JSON values:`, function (name, table) {
  expectValues(`export ${name}`, exported(this.k, name), table.raw(), this.k);
});

Then(`${P}: the exported file {string} has JSON at {string} equal to:`, function (name, p, text) {
  const expected = JSON.parse(text), actual = getPath(exported(this.k, name), p);
  assert.deepStrictEqual(actual, expected, `"${p}" expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
});

Then(`${P}: the exported file {string} has JSON at {string} that is a nonempty string`, function (name, p) {
  const v = getPath(exported(this.k, name), p);
  assert.ok(typeof v === 'string' && v !== '', `"${p}" is a nonempty string, got ${JSON.stringify(v)}`);
});

Then(`${P}: the exported file {string} has JSON at {string} equal to the SHA-256 of the fixture file {string}`, function (name, p, rel) {
  const bytes = fs.readFileSync(path.join(this.k.repo, rel));
  assert.equal(getPath(exported(this.k, name), p), sha(bytes), `"${p}" is the SHA-256 of the exact bytes of ${rel}`);
});

Then(`${P}: the exported file {string} has no key named {string} anywhere`, function (name, key) {
  scanKeys(exported(this.k, name), key);
});

Then(`${P}: the exported file {string} is smaller than {int} bytes`, function (name, limit) {
  const size = fs.statSync(path.join(this.k.out, name)).size;
  assert.ok(size < limit, `the export is ${size} bytes, not below ${limit}`);
});

Then(`${P}: the exported file {string} contains none of the sensitive strings`, function (name) {
  const file = path.join(this.k.out, name);
  assert.ok(fs.existsSync(file), `the export file ${name} does not exist (exit ${this.k.result.code}, stdout ${this.k.result.stdout})`);
  const text = fs.readFileSync(file, 'utf8');
  for (const s of sensitive(this.k)) assert.ok(!text.includes(s), `the export leaks ${JSON.stringify(s)}`);
  const absolute = [...text.matchAll(/"(\/[^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(absolute, [], `the export holds absolute filesystem paths: ${absolute.join(', ')}`);
});

Then(`${P}: the output directory holds exactly {string}`, function (names) {
  const expected = names === '' ? [] : names.split(',').sort();
  assert.deepStrictEqual(fs.readdirSync(this.k.out).sort(), expected, 'entries of the output directory');
});

Then(`${P}: the disposable checkout no longer exists`, function () {
  assert.ok(!fs.existsSync(this.k.repo), 'the cleanup caller removed the checkout after a successful export');
});

Then(`${P}: the disposable checkout and its native evidence are unchanged`, function () {
  assert.ok(fs.existsSync(this.k.repo), 'the checkout still exists');
  assert.deepStrictEqual(snapshot(path.join(this.k.repo, '.kogen/local')), this.k.snapshot, 'the retained native evidence under .kogen/local');
});

Then(`${P}: the destination is unchanged`, function () {
  const w = this.k;
  const norm = (s, i) => (w.watch[i] === w.repo ? withoutLocal(s) : s);
  assert.deepStrictEqual(w.watch.map((d, i) => norm(snapshot(d), i)), w.before.map(norm), 'the destination directory, entry by entry, with no new temporary file');
  assert.ok(!fs.existsSync(path.join(w.out, 'missing')), 'no missing parent directory was created');
});

Then(`${P}: the usage and inspect output of run {string} equals what was recorded`, function (id) {
  const w = this.k;
  assert.equal(run(w, ['intent', 'usage', id, '--lineage', '--json']).stdout, w.recorded.usage, 'kogen intent usage output');
  assert.equal(run(w, ['intent', 'inspect', id, '--json']).stdout, w.recorded.inspect, 'kogen intent inspect output');
});

Then(`${P}: the exported lineage usage of {string} matches the recorded usage command totals`, function (name) {
  const totals = JSON.parse(this.k.recorded.usage).data.totals, lineage = exported(this.k, name).usage.lineage;
  for (const key of ['requests', 'completed', 'failed', 'cancelled', 'known_input', 'known_cached', 'known_output', 'known_reasoning']) assert.equal(lineage[key], totals[key], `usage.lineage.${key} equals the usage command's totals.${key}`);
  assert.deepStrictEqual(lineage.unknown_fields, totals.unknown_fields, 'usage.lineage.unknown_fields equals the usage command totals');
});

Then(`${P}: the export documentation names the schema, the command, every payload field and the three distinct completion kinds`, function () {
  const need = ['kogen.run-trace', 'schema_version', 'kogen intent export', '--output', 'sha256', 'receipt_id', 'export_conflict', 'output_unavailable', 'local native completion', 'signed GitHub publication', 'deployment', 'not a signature', 'not authorization', ...TOP_KEYS,
    'predecessor', 'continuation_ids', 'retry_count', 'attribution', 'approval_sha256', 'checkpoint_sha256', 'phases', 'elapsed_ms', 'model_active_ms', 'routes', 'unknown_fields', 'known_cached', 'duplicate_responses'];
  const pages = DOC_DIRS.flatMap(d => fs.readdirSync(path.join(ROOT, d)).filter(f => f.endsWith('.md')).map(f => path.join(d, f)))
    .map(rel => ({ rel, text: fs.readFileSync(path.join(ROOT, rel), 'utf8') }))
    .filter(p => p.text.includes('kogen intent export'));
  assert.ok(pages.length > 0, `no Markdown page under ${DOC_DIRS.join(' or ')} documents the export command`);
  const missing = pages.map(p => ({ rel: p.rel, missing: need.filter(s => !p.text.includes(s)) }));
  assert.ok(missing.some(m => m.missing.length === 0), `no page documents everything; missing by page: ${JSON.stringify(missing)}`);
});
