'use strict';

const assert = require('node:assert/strict');
const { execFile, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const root = path.resolve(__dirname, '../..');
const slug = 'fixture';
const draft = `.kogen/intents/${slug}`;
const record = `.kogen/local/shaping/${slug}`;
const owned = [`.kogen/project.yaml`, `${draft}/intent.md`, `${draft}/acceptance.feature`, `${draft}/controls.json`, 'features/steps/fixture_steps.js'];
const check = 'wrong_implementation';
const command = 'sh accept.sh';
let built;

async function invoke(w, args, inProject = true) {
  try {
    const { stdout, stderr } = await exec(w.bin, inProject ? [...args, '--project', w.repo] : args,
      { cwd: w.tmp, env: w.env, timeout: 30000 });
    return { code: 0, out: stdout + stderr };
  } catch (e) {
    if (!Number.isInteger(e.code)) throw e;
    return { code: e.code, out: e.stdout + e.stderr };
  }
}

function write(w, file, text) {
  const dest = path.join(w.repo, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
}
function git(w, ...args) {
  return execFileSync('git', args, { cwd: w.repo, env: w.env, encoding: 'utf8' }).trim();
}
function snapshot(w) {
  const local = [ `${record}/not-ready.json`, `${record}/events.ndjson`, '.kogen/local/approvals/fixture.json' ];
  const state = Object.fromEntries([...owned, ...local].map(file => {
    const p = path.join(w.repo, file);
    return [file, fs.existsSync(p) ? fs.readFileSync(p, 'base64') : null];
  }));
  return { state, head: git(w, 'rev-parse', 'HEAD'), work: git(w, 'status', '--porcelain', '--untracked-files=all') };
}
function build(w) {
  w.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kogen-retained-recheck-'));
  w.repo = path.join(w.tmp, 'repo');
  w.bin = path.join(w.tmp, 'install', 'bin', 'kogen');
  fs.mkdirSync(w.repo);
  fs.mkdirSync(path.dirname(w.bin), { recursive: true });
  if (built) {
    fs.copyFileSync(built, w.bin);
  } else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kogen-retained-binary-'));
    process.once('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
    built = path.join(dir, 'kogen');
    execFileSync('go', ['build', '-o', built, '.'], { cwd: path.join(root, 'cli'), timeout: 85000 });
    fs.copyFileSync(built, w.bin);
  }
  const install = path.dirname(path.dirname(w.bin));
  fs.writeFileSync(path.join(install, 'node-path'), `${process.execPath}\n`);
  fs.mkdirSync(path.join(install, 'lib', 'cucumber'), { recursive: true });
  fs.symlinkSync(path.dirname(path.dirname(path.dirname(require.resolve('@cucumber/cucumber/package.json')))),
    path.join(install, 'lib', 'cucumber', 'node_modules'), 'dir');
  w.env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|KOGEN_)/.test(k)));
  Object.assign(w.env, { HOME: path.join(w.tmp, 'home'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
  fs.mkdirSync(w.env.HOME);
}
// Same one-scenario Cucumber Messages protocol as the focused Shape consumer fixture.
function messages(status) {
  const uri = `${draft}/acceptance.feature`;
  return [
    { gherkinDocument: { uri, feature: { children: [{ scenario: { id: 'ast', location: { line: 2 }, steps: [{ id: 'ast-step', location: { line: 3 }, keyword: 'Then ' }], examples: [] } }] } } },
    { pickle: { id: 'p', uri, name: 'First', astNodeIds: ['ast'], steps: [{ id: 'p-step', astNodeIds: ['ast-step'], text: 'the candidate succeeds' }] } },
    { testCase: { id: 'c', pickleId: 'p', testSteps: [{ id: 't', pickleStepId: 'p-step' }] } },
    { testCaseStarted: { id: 's', testCaseId: 'c' } },
    { testStepFinished: { testCaseStartedId: 's', testStepId: 't', testStepResult: { status, ...(status === 'FAILED' ? { message: 'AssertionError: expected a successful candidate' } : {}) } } },
    { testCaseFinished: { testCaseStartedId: 's', willBeRetried: false } },
  ].map(e => JSON.stringify(e)).join('\n') + '\n';
}

async function seed(w, mode) {
  build(w);
  w.requests = 0;
  w.server = http.createServer((req, res) => { w.requests++; req.resume(); res.writeHead(400).end(); });
  await new Promise(resolve => w.server.listen(0, '127.0.0.1', resolve));
  w.env.KOGEN_PROVIDER_URL = `http://127.0.0.1:${w.server.address().port}`;
  const credentials = path.join(w.env.HOME, '.kogen', 'credentials');
  fs.mkdirSync(credentials, { recursive: true });
  fs.writeFileSync(path.join(credentials, 'chatgpt.json'), JSON.stringify({ client_id: 'oaiapp_fixture', access_token: 'fake-access', refresh_token: 'fake-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600 }), { mode: 0o600 });
  w.trace = path.join(w.tmp, 'trace');
  git(w, 'init', '-q');
  git(w, 'config', 'user.name', 'Kogen Test Owner');
  git(w, 'config', 'user.email', 'fixture@example.invalid');
  git(w, 'config', 'commit.gpgsign', 'false');
  write(w, '.gitignore', '.kogen/local/\n');
  write(w, '.kogen/project.yaml', 'version: 1\ncommands:\n  acceptance: {run: sh accept.sh, steps_dir: features/steps}\n');
  write(w, 'accept.sh', `#!/bin/sh
case "$KOGEN_ACCEPTANCE_FEATURES" in */check.feature) : > "$KOGEN_ACCEPTANCE_REPORT"; exit 0;; esac
printf '%s\\n' "$(cat answer.txt)" >> ${JSON.stringify(w.trace)}
case "$(cat answer.txt)" in
  broken) exit 127;;
  green) cp green.ndjson "$KOGEN_ACCEPTANCE_REPORT"; exit 0;;
  red) cp red.ndjson "$KOGEN_ACCEPTANCE_REPORT"; exit 1;;
esac
exit 2
`);
  write(w, 'green.ndjson', messages('PASSED'));
  write(w, 'red.ndjson', messages('FAILED'));
  // The card always sees red during seed; switch the tracked pin first for the other cases.
  write(w, 'answer.txt', mode === 'a reference failure' ? 'green\n' : 'red\n');
  git(w, 'add', '-A');
  git(w, 'commit', '-qm', 'Fixture project');
  write(w, `${draft}/intent.md`, '# Fixture intent\n\nSlug: fixture\nModel: not applicable — nothing to model\nAcceptance:\n- .kogen/intents/fixture/acceptance.feature\n- features/steps/fixture_steps.js\n\nThe fixture.\n\n## Decisions\n- Fixture decision. (source: request)\n\n## Tests\n- none: fixture\n\n## Feasibility\n- none\n');
  write(w, `${draft}/acceptance.feature`, 'Feature: Fixture\n  Scenario: First\n    Then the candidate succeeds\n');
  write(w, 'features/steps/fixture_steps.js', '// fixture steps\n');
  const reference = mode === 'a reference failure' ? 'red' : 'green';
  write(w, `${draft}/controls.json`, JSON.stringify({ correct: { files: { 'answer.txt': `${reference}\n` } }, wrong: [] }));
  write(w, 'answer.txt', 'red\n');
  const card = await invoke(w, ['intent', 'approve', slug]);
  const hash = /^SHA-256: ([0-9a-f]{64})$/m.exec(card.out);
  assert.ok(card.code === 5 && hash, `Could not obtain the fixture's package hash: ${card.code}\n${card.out}`);
  if (mode === 'a broken runner') {
    write(w, 'answer.txt', 'broken\n');
    git(w, 'add', 'answer.txt');
    git(w, 'commit', '-qm', 'Fixture with missing runner tool');
  } else git(w, 'restore', 'answer.txt');
  fs.rmSync(w.trace, { force: true });
  const head = git(w, 'rev-parse', 'HEAD');
  const tree = git(w, 'rev-parse', 'HEAD^{tree}');
  const sha = hash[1];
  write(w, `${record}/not-ready.json`, JSON.stringify({ gate: 'contract_review', problems: ['Retained finding for First'] }));
  write(w, `${record}/events.ndjson`, [
    { event: 'static_checks', head, tree, sha256: sha, outcome: 'passed' },
    { event: 'contract_review', package: sha, result: 'refused', items: [{ scenario: 'First', why: 'Retained finding for First', evidenced: true }], environment: [] },
    { event: 'property_check', package: sha, properties: [{ property: 'Candidate succeeds', kind: 'new', scenarios: ['First'] }] },
    { event: 'submission_refused', gate: 'contract_review', problems: ['Retained finding for First'] },
    { event: 'session_end' },
  ].map(e => JSON.stringify(e)).join('\n') + '\n');
}

function observe(kind, data) {
  const { result: r, trace, unchanged, requests, approve, build: blocked } = data;
  assert.equal(unchanged, true, 'recheck changed the draft, its custody, approval or Git state');
  assert.equal(requests, 0, 'recheck requested a provider');
  const expect = (result, code, ...parts) => {
    assert.equal(result.code, code, result.out);
    for (const part of parts) assert.ok(result.out.includes(part), `missing ${JSON.stringify(part)} in:\n${result.out}`);
  };
  switch (kind) {
    case 'refused':
      expect(r, 5, 'intent/recheck_refused:', `gate: ${check}`, 'scenario: First', `command: ${command}`, 'evidence: with the reference in place: scenario "First" failed');
      assert.deepEqual(trace, ['green', 'red']);
      break;
    case 'pass':
      expect(r, 0, 'recheck fixture: pass (diagnostic only)', `gate: ${check}`);
      assert.deepEqual(trace, ['red', 'green']);
      expect(approve, 1, 'intent/not_ready:');
      expect(blocked, 5, 'intent/not_approved:');
      break;
    case 'unavailable':
      expect(r, 3, 'intent/recheck_unavailable:', `gate: ${check}`);
      assert.deepEqual(trace, []);
      break;
    case 'model':
      expect(r, 3, 'intent/recheck_unavailable:', 'gate: contract_review', 'model-free recheck', 'Retained finding for First');
      assert.deepEqual(trace, []);
      break;
    case 'runner':
      expect(r, 3, 'intent/recheck_runner_failure:', `gate: ${check}`, `command: ${command}`, 'missing tool', '127');
      assert.ok(!r.out.includes('intent/recheck_refused:'), r.out);
      assert.deepEqual(trace, ['broken']);
      break;
    default: throw new Error(`Unknown observation ${kind}`);
  }
}

if (require.main === module) {
  // Qualify the observer against shaped local records, not a fake Go/Cucumber runner.
  const ok = { unchanged: true, requests: 0 };
  const result = (code, out) => ({ code, out });
  const gate = `\n  gate: ${check}\n  command: ${command}`;
  const samples = {
    refused: { result: result(5, `intent/recheck_refused: Reference check failed${gate}\n  scenario: First\n  evidence: with the reference in place: scenario "First" failed`), trace: ['green', 'red'] },
    pass: { result: result(0, `recheck fixture: pass (diagnostic only)${gate}`), trace: ['red', 'green'], approve: result(1, 'intent/not_ready:'), build: result(5, 'intent/not_approved:') },
    unavailable: { result: result(3, `intent/recheck_unavailable: missing custody${gate}`), trace: [] },
    model: { result: result(3, 'intent/recheck_unavailable: unavailable for model-free recheck\n  gate: contract_review\n  evidence: Retained finding for First'), trace: [] },
    runner: { result: result(3, `intent/recheck_runner_failure: missing tool (127)${gate}`), trace: ['broken'] },
  };
  try {
    for (const [kind, data] of Object.entries(samples)) observe(kind, { ...ok, ...data });
    if (process.argv[2] === 'bad') observe('pass', { ...ok, ...samples.pass, build: result(0, 'landed fixture') });
    console.log('accepted diagnostic and custody observations');
  } catch (e) {
    if (process.argv[2] !== 'bad' || !(e.code === 'ERR_ASSERTION' && e.actual === 0 && e.expected === 5 && e.message.startsWith('landed fixture'))) throw e;
    console.log('rejected a passing diagnostic that released Build');
    process.exitCode = 1;
  }
} else {
  const { Given, When, Then, After, setDefaultTimeout } = require('@cucumber/cucumber');
  setDefaultTimeout(115000);
  const prefix = 'intent-recheck-retained-draft: ';
  const key = Symbol('retained recheck fixture');
  Given(prefix + 'the built Kogen CLI', function () { build(this[key] = {}); });
  Given(prefix + 'a retained fixture with {word} {word} {word}', async function (a, b, c) { await seed(this[key] = {}, [a, b, c].join(' ')); });
  Given(prefix + 'its {word} custody is unavailable', function (kind) {
    if (kind === 'missing') fs.rmSync(path.join(this[key].repo, record, 'events.ndjson'));
    if (kind === 'draft') fs.appendFileSync(path.join(this[key].repo, draft, 'intent.md'), '\nCurrent draft edit.\n');
    if (kind === 'project') git(this[key], 'commit', '--allow-empty', '-qm', 'Changed project base');
  });
  async function recheck(w, gate) {
    const before = snapshot(w);
    const result = await invoke(w, ['intent', 'recheck', slug, ...(gate ? [gate] : [])]);
    const trace = fs.existsSync(w.trace) ? fs.readFileSync(w.trace, 'utf8').trim().split('\n') : [];
    w.observed = { result, trace, unchanged: JSON.stringify(before) === JSON.stringify(snapshot(w)), requests: w.requests };
  }
  When(prefix + 'I recheck the {word} gate', async function (gate) { await recheck(this[key], gate); });
  When(prefix + 'I recheck without selecting a gate', async function () { await recheck(this[key]); });
  When(prefix + 'I ask for recheck help', async function () { this[key].help = await invoke(this[key], ['intent', 'recheck', '--help'], false); });
  Then(prefix + 'the diagnostic refuses and identifies First and sh accept.sh', function () { observe('refused', this[key].observed); });
  Then(prefix + 'the diagnostic passes but approval and Build remain held', async function () {
    const approve = await invoke(this[key], ['intent', 'approve', slug]);
    const build = await invoke(this[key], ['intent', 'build', slug]);
    observe('pass', { ...this[key].observed, approve, build, requests: this[key].requests });
  });
  Then(prefix + 'the diagnostic is unavailable without running acceptance', function () { observe('unavailable', this[key].observed); });
  Then(prefix + 'the retained model finding is explicitly unavailable for model-free recheck', function () { observe('model', this[key].observed); });
  Then(prefix + 'the runner failure names sh accept.sh without a draft verdict', function () { observe('runner', this[key].observed); });
  Then(prefix + 'the CLI explains the slug and optional gate', function () {
    assert.equal(this[key].help.code, 0, this[key].help.out);
    assert.match(this[key].help.out, /Usage: kogen intent recheck <slug> \[<gate>\] \[--project DIR\]/);
    assert.match(this[key].help.out, /wrong_implementation/);
  });
  After({ tags: '@intent-recheck-retained-draft' }, async function () {
    const w = this[key];
    if (!w) return;
    if (w.server?.listening) await new Promise((resolve, reject) => w.server.close(e => e ? reject(e) : resolve()));
    if (w.tmp) fs.rmSync(w.tmp, { recursive: true, force: true });
  });
}
