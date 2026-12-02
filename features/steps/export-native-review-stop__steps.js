'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const A = 'a1b2c3d4', B = 'e5f6a7b8';
const BASE = '1'.repeat(40), GREEN = '3'.repeat(40), EARLY = '4'.repeat(40), FINAL = '5'.repeat(40);
const PRIVATE = ['fixture finding prose', 'fixture prompt prose', 'fixture transcript prose', '/private-fixture/receipt.json', 'fixture-api-key-DO-NOT-EXPORT', 'future_private_code', 'fixture-bulk-payload'];
const SIZE = 262144;

function expectFields(doc, rows) {
  for (const [key, json] of rows) {
    const actual = key.split('.').reduce((value, part) => value?.[part], doc);
    assert.deepStrictEqual(actual, JSON.parse(json), `trace field ${key}: expected ${json}, got ${JSON.stringify(actual)}`);
  }
}

function expectSafe(bytes, privateValues) {
  assert.ok(bytes.length <= SIZE, `trace is ${bytes.length} bytes; limit ${SIZE}`);
  for (const value of privateValues) assert.ok(!bytes.includes(value), 'trace contains a private or unsupported fixture value');
}

function run(command, args, options = {}) {
  const r = spawnSync(command, args, { encoding: 'utf8', timeout: 10000, ...options });
  assert.equal(r.status, 0, `${command} ${args.join(' ')}: exit ${r.status}\n${r.error || ''}${r.stderr}${r.stdout}`);
  return r.stdout;
}

function put(repo, rel, value) {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
}

function seed(repo, checkout, mode) {
  const outcome = 'review_blocked';
  for (const [i, id] of [A, B].entries()) {
    const resumed_from = i ? A : null;
    const result = {
      slug: 'trace-demo', build: id, start_head: BASE, outcome, resumed_from, root_build: resumed_from,
      passes: i ? 4 : 1, repairs: i ? 3 : 0, unknown_requests: 0,
    };
    const verification = [{ n: 1, green: true, tree: GREEN, failing: [] }];
    if (i) verification.push(
      { n: 2, green: false, tree: EARLY, failing: ['tidy'] },
      { n: 4, green: false, tree: FINAL, failing: ['tidy'] },
    );
    const stage = 'review_verify';
    if (mode === 'native') {
      result.terminal_stop = {
        phase: i ? 'verification' : 'review',
        reason: { category: 'candidate', kind: outcome },
        repair: { disposition: 'handed_off', reason: i ? 'repair_limit_reached' : 'valid_blocking_verdict' },
        resume_checkpoint: { run_id: id, stage }, next_owner: 'review',
        evidence: i ? { kind: 'verification_failure', run_id: id, pass: 4, tree: FINAL, check: 'tidy', status: 1 }
          : { kind: 'review_receipt', run_id: id, review: 1, sha256: '6'.repeat(64) },
      };
    } else if (i) {
      result.terminal_stop = {
        phase: 'verification', reason: { category: 'candidate', kind: outcome, message: PRIVATE[0] },
        repair: { disposition: 'handed_off', reason: PRIVATE[5] },
        resume_checkpoint: { run_id: id, stage: PRIVATE[5], path: PRIVATE[3] }, next_owner: PRIVATE[4],
        evidence: { kind: PRIVATE[5], run_id: id, pass: 4, tree: FINAL, path: PRIVATE[3] },
        prompt: PRIVATE[1], transcript: PRIVATE[2], credential: PRIVATE[4], bulk: PRIVATE[6].repeat(16000),
      };
    }
    put(repo, `.kogen/local/runs/${id}/result.json`, result);
    put(repo, `.kogen/local/runs/${id}/checkpoint.json`, { stage, run: id, transcript: PRIVATE[2] });
    put(repo, `.kogen/local/facts/${id}.json`, {
      checkout_id: checkout.id, slug: result.slug, run_id: id, resumed_from, root_run: A,
      state: outcome, phase: i ? 'verifying' : 'reviewing', reason: outcome,
      started_at: `2026-11-20T1${i}:00:00Z`, verification_pass: null, verification,
      reviews: [{ n: 1, verdict: i ? 'approve' : 'changes', findings: i ? [] : [{ text: PRIVATE[0], path: PRIVATE[3] }] }],
      blockers: [], evidence_truncated: false, commit: null, resume_status: 'potentially_available',
      locations: { candidate: repo },
    });
  }
}

function bind() {
  const { Given, When, Then, AfterAll, setDefaultTimeout } = require('@cucumber/cucumber');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kogen-export-stop-'));
  const binary = path.join(scratch, 'kogen');
  AfterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));
  Given('export-native-review-stop: a disposable export lineage with {string} stop records', { timeout: 115000 }, function (mode) {
    if (!fs.existsSync(binary)) {
      run('go', ['build', '-trimpath', '-o', binary, '.'], { cwd: path.resolve(__dirname, '../../cli'), timeout: 105000 });
    }
    this.out = fs.mkdtempSync(path.join(scratch, 'lineage-'));
    this.repo = path.join(this.out, 'checkout');
    run('git', ['init', '-q', this.repo]);
    fs.mkdirSync(path.join(this.repo, '.kogen'));
    fs.writeFileSync(path.join(this.repo, '.kogen/project.yaml'), 'fixture\n');
    const context = JSON.parse(run(binary, ['context', '--json', '--project', this.repo]));
    assert.equal(context.kind, 'context');
    assert.equal(context.error, null);
    assert.match(context.checkout.id, /^[0-9a-f]{64}$/);
    seed(this.repo, context.checkout, mode);
  });
  When('export-native-review-stop: the runner exports attempt {word} outside that checkout', function (id) {
    const dest = path.join(this.out, 'trace.json');
    const stdout = run(binary, ['intent', 'export', id, '--project', this.repo, '--output', dest]);
    const envelope = JSON.parse(stdout);
    assert.equal(envelope.kind, 'export');
    assert.equal(envelope.error, null);
    this.bytes = fs.readFileSync(dest);
    assert.equal(envelope.data.bytes, this.bytes.length);
    this.trace = JSON.parse(this.bytes);
  });
  Then('export-native-review-stop: the trace retains exactly these field values', function (table) {
    expectFields(this.trace, table.raw());
  });
  Then('export-native-review-stop: the trace has bounded bytes and no private or unsupported fixture values', function () {
    expectSafe(this.bytes, [...PRIVATE, this.repo]);
  });
}

if (require.main !== module) {
  bind();
} else {
  // Focused observer controls, independent of compiling or running the product.
  const stop = { repair: { disposition: 'handed_off', reason: 'repair_limit_reached' }, evidence: { kind: 'verification_failure', pass: 4 } };
  const good = { attempts: [{ terminal_stop: null }, { terminal_stop: stop }], lineage: { attempts: [A, B] } };
  const rows = [['attempts.0.terminal_stop', 'null'], ['attempts.1.terminal_stop', JSON.stringify(stop)], ['lineage.attempts', JSON.stringify([A, B])]];
  const bytes = Buffer.from(JSON.stringify(good));
  expectFields(good, rows);
  expectSafe(bytes, PRIVATE);
  if (process.argv[2] === 'good') {
    console.log('observer accepted the control trace');
  } else if (process.argv[2] === 'bad') {
    const wrong = structuredClone(good);
    wrong.attempts[1].terminal_stop.evidence.pass = 2;
    assert.throws(() => expectFields(wrong, rows), /trace field attempts\.1\.terminal_stop/);
    wrong.attempts[1].terminal_stop.evidence.pass = 4;
    wrong.lineage.attempts.reverse();
    assert.throws(() => expectFields(wrong, rows), /trace field lineage\.attempts/);
    assert.throws(() => expectSafe(Buffer.concat([bytes, Buffer.from(PRIVATE[4])]), PRIVATE), /private or unsupported/);
    assert.throws(() => expectSafe(Buffer.alloc(SIZE + 1), PRIVATE), /bytes; limit/);
    console.log('observer rejected changed pointers, lineage, private values and oversize output');
    process.exitCode = 1;
  } else {
    throw new Error('expected good or bad observer control');
  }
}
