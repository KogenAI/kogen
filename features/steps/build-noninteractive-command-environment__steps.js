const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Given, When, Then, After, AfterAll } = require('@cucumber/cucumber');
const H = require('./go_driver_support.js');

const P = 'build-noninteractive-command-environment: ';
const SENTINEL = 'caller-sentinel';
const DEFAULTS = { FORCE_COLOR: null, NO_COLOR: '1', NPM_CONFIG_PROGRESS: 'false', npm_config_progress: 'false' };
const EXPLICIT = { FORCE_COLOR: '2', NO_COLOR: 'explicit', NPM_CONFIG_PROGRESS: 'true', npm_config_progress: 'true' };
const FAILURE_LINE = 'kogen-fixture-real-failure: expected 1 got 2';

let suitePromise, suite;
const getSuite = () => suitePromise || (suitePromise = H.setupSuite().then(s => (suite = s)));
AfterAll(function () { if (suite) H.cleanupSuite(suite); });
After(async function () { if (this.nce) await H.cleanupCase(this.nce.c); });

// The test executable of the fixture: found only through the PATH the caller gives the Build. It records the variables it sees
// as one JSON line in a log outside the repository, and exits 3 after printing a real failure line when it is called as check-fail.
function writeTool(root) {
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const js = path.join(bin, 'record.cjs');
  fs.writeFileSync(js, `const fs = require('node:fs');
const e = process.env;
const keys = ['FORCE_COLOR', 'NO_COLOR', 'NPM_CONFIG_PROGRESS', 'npm_config_progress', 'CALLER_SENTINEL'];
const label = process.argv[2];
fs.appendFileSync(e.KOGEN_FIXTURE_LOG, JSON.stringify({ label, env: Object.fromEntries(keys.map(k => [k, k in e ? e[k] : null])) }) + '\\n');
if (label === 'check-fail') { console.log(${JSON.stringify(FAILURE_LINE)}); process.exit(3); }
`);
  const tool = path.join(bin, 'kogen-fixture-tool');
  fs.writeFileSync(tool, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(js)} "$@"\n`, { mode: 0o755 });
  fs.chmodSync(tool, 0o755);
  return bin;
}

function writeIntent(c) {
  const dir = path.join(c.repo, '.kogen/intents/fixture'), steps = path.join(c.repo, 'features/steps');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(steps, { recursive: true });
  fs.writeFileSync(path.join(dir, 'intent.md'), `# Preserve the fixture

Slug: fixture
Model: not applicable — no model for this fixture

Acceptance:
- .kogen/intents/fixture/acceptance.feature
- features/steps/integration_steps.js

## Tests
- the fixture stays as it is: the acceptance scenario (existing)

## Source comparison
- addressed: preserve app.txt fixture behavior; source request; contract Tests and acceptance.feature.

## Feasibility
- none
`);
  fs.writeFileSync(path.join(dir, 'acceptance.feature'), `Feature: Integration fixture
  Scenario: The actual Cucumber runner passes
    Given the fixture is available
    Then the acceptance check passes
`);
  fs.writeFileSync(path.join(steps, 'integration_steps.js'), `const { Given, Then } = require('@cucumber/cucumber');

Given('the fixture is available', function () {
  this.fixtureAvailable = true;
});

Then('the acceptance check passes', function () {
  if (!this.fixtureAvailable) throw new Error('fixture was not available');
});
`);
}

// The same project the shared helper makes, except that the configured checks are written and committed before the Intent is approved,
// so the approval covers them.
async function makeProject(s, checks) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(H.workDir(), 'nce-')));
  const repo = path.join(root, 'repo'), home = path.join(root, 'home'), tmp = path.join(root, 'tmp');
  for (const d of [repo, home, tmp]) fs.mkdirSync(d, { recursive: true });
  const globalConfig = path.join(home, '.gitconfig');
  fs.writeFileSync(globalConfig, '');
  const server = await new H.FakeProvider([H.fn('submit_configuration', { setup: [], fix: [], checks: [], protect: [] })]).start();
  const env = { HOME: home, PATH: s.path, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1', KOGEN_PROVIDER_URL: `http://127.0.0.1:${server.port}`, KOGEN_AUTH_URL: `http://127.0.0.1:${server.port}`, TMPDIR: tmp };
  const c = { suite: s, root, repo, home, tmp, env, globalConfig, server, started: new Set() };
  try {
    fs.writeFileSync(path.join(repo, 'README.md'), '# Fixture project\n');
    fs.writeFileSync(path.join(repo, 'app.txt'), 'baseline\n');
    for (const args of [['init', '-q', '--initial-branch=main'], ['config', 'user.name', 'Kogen Integration'], ['config', 'user.email', 'kogen-integration@example.invalid'], ['add', 'README.md', 'app.txt'], ['commit', '-q', '-m', 'fixture baseline']]) await H.gitBang(c, args);
    H.seedCredentials(c, 'valid');
    const init = await H.runKogen(c, ['init']);
    assert.equal(init.code, 0, `kogen init failed: ${init.out}`);
    H.configure(c, { checks, protect: [] });
    await H.git(c, ['add', '.kogen/project.yaml']);
    await H.git(c, ['commit', '-qm', 'Configure the noninteractive environment fixture']);
    writeIntent(c);
    await H.approve(c);
    return c;
  } catch (error) {
    await H.cleanupCase(c);
    throw error;
  }
}

async function fixture(world, failing) {
  const s = await getSuite();
  const checks = failing
    ? [{ name: 'fixture-real-failure', run: 'kogen-fixture-tool check-fail' }]
    : [{ name: 'fixture-default', run: 'kogen-fixture-tool check-default' },
       { name: 'fixture-explicit', run: 'FORCE_COLOR=2 NO_COLOR=explicit NPM_CONFIG_PROGRESS=true npm_config_progress=true kogen-fixture-tool check-explicit' }];
  const c = await makeProject(s, checks);
  const bin = writeTool(c.root);
  const log = path.join(c.root, 'tool-log.jsonl');
  fs.writeFileSync(log, '');
  const parent = { PATH: `${bin}:${s.path}`, FORCE_COLOR: '1', NO_COLOR: 'parent-value', NPM_CONFIG_PROGRESS: 'true', npm_config_progress: 'true', CALLER_SENTINEL: SENTINEL, KOGEN_FIXTURE_LOG: log };
  world.nce = { failing, c, log, parent, start: await H.git(c, ['rev-parse', 'HEAD']) };
}
Given(P + 'a native Build fixture whose parent sets FORCE_COLOR, NO_COLOR, NPM_CONFIG_PROGRESS, npm_config_progress and a caller sentinel', { timeout: 300000 }, async function () { await fixture(this, false); });
Given(P + 'a native Build fixture with the same parent environment whose only check fails for a real reason', { timeout: 300000 }, async function () { await fixture(this, true); });

const call = (name, args) => H.fn(name, args);
const approveReview = () => call('submit_review', { verdict: 'approve', findings: [] });
const finishScript = (shell) => [call('shell', { command: `kogen-fixture-tool ${shell}` }), call('write_file', { path: 'app.txt', content: 'candidate\n' }), call('finish', { summary: 'Change app.txt' })];
const run = (w, args) => H.runKogen(w.nce.c, args, { env: w.nce.parent });
async function commits(w) { return Number(await H.git(w.nce.c, ['rev-list', '--count', `${w.nce.start}..HEAD`])); }

When(P + 'the Build runs to the end', { timeout: 300000 }, async function () {
  this.nce.c.server.setScript([...finishScript('builder-shell'), approveReview()]);
  this.nce.build = await run(this, ['intent', 'build', 'fixture']);
});
When(P + 'the Build runs with a failing check', { timeout: 300000 }, async function () {
  this.nce.c.server.setScript(finishScript('builder-shell'));
  this.nce.build = await run(this, ['intent', 'build', 'fixture']);
});
When(P + 'the Build stops after its builder shell command and is resumed with a second shell command', { timeout: 300000 }, async function () {
  const w = this, c = w.nce.c;
  c.server.setScript([call('shell', { command: 'kogen-fixture-tool builder-shell' }), { http: [400, H.REFUSED] }]);
  w.nce.first = await run(w, ['intent', 'build', 'fixture']);
  const dirs = H.runDirs(c);
  w.nce.runs = dirs.length;
  if (dirs.length !== 1) return;
  c.server.setScript([call('shell', { command: 'kogen-fixture-tool resume-shell' }), ...finishScript('resume-shell').slice(1), approveReview()]);
  w.nce.build = await run(w, ['intent', 'resume', path.basename(dirs[0])]);
});

function entries(w) {
  return fs.readFileSync(w.nce.log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}
const pick = (entry, expected) => Object.fromEntries(Object.keys(expected).map(k => [k, entry.env[k]]));

Then(P + 'the Build landed with exit 0 and one new commit', async function () {
  assert.equal(this.nce.build.code, 0, this.nce.build.out);
  assert.equal(await commits(this), 1, this.nce.build.out);
});
Then(P + 'the first Build stopped and the resume landed with exit 0 and one new commit', async function () {
  assert.equal(this.nce.runs, 1, 'the first Build must leave exactly one run to resume: ' + this.nce.first.out);
  assert.notEqual(this.nce.first.code, 0, this.nce.first.out);
  assert.equal(this.nce.build.code, 0, this.nce.build.out);
  assert.equal(await commits(this), 1, this.nce.build.out);
});
Then(P + 'the check and the builder shell tool both saw the documented noninteractive defaults', function () {
  const all = entries(this);
  const labels = all.map(e => e.label);
  const wanted = this.nce.runs === 1 ? ['builder-shell', 'resume-shell', 'check-default'] : this.nce.failing ? ['builder-shell', 'check-fail'] : ['builder-shell', 'check-default'];
  for (const label of wanted) assert.ok(labels.includes(label), `${label} never ran: ${JSON.stringify(labels)}`);
  for (const e of all.filter(x => x.label !== 'check-explicit')) assert.deepEqual(pick(e, DEFAULTS), DEFAULTS, `${e.label}: ${JSON.stringify(e)}`);
});
Then(P + 'the configured check resolved its tool through the configured PATH and saw the caller sentinel', function () {
  const all = entries(this);
  assert.ok(all.some(e => e.label === 'check-default'), 'the check did not run its PATH tool: ' + JSON.stringify(all));
  for (const e of all) assert.equal(e.env.CALLER_SENTINEL, SENTINEL, JSON.stringify(e));
});
Then(P + 'the project command that sets its own color and npm progress variables kept them', function () {
  const e = entries(this).find(x => x.label === 'check-explicit');
  assert.ok(e, 'the explicit check never ran');
  assert.deepEqual(pick(e, EXPLICIT), EXPLICIT, JSON.stringify(e));
});
Then(P + 'the Build did not land and the failing check output was retained unchanged', async function () {
  assert.notEqual(this.nce.build.code, 0, this.nce.build.out);
  assert.equal(await commits(this), 0, 'a failed check must not commit');
  const fed = this.nce.c.server.providerRequests().map(r => JSON.stringify(r.json.input)).join('\n');
  assert.ok(fed.includes(FAILURE_LINE), 'the failing check output was not retained: ' + this.nce.build.out);
  assert.ok(entries(this).some(e => e.label === 'check-fail'), 'the failing check never ran');
});
Then(P + 'docs\\/configuration.md documents the policy for the four variables', function () {
  const text = fs.readFileSync(path.join(H.ROOT, 'docs/configuration.md'), 'utf8');
  for (const name of ['FORCE_COLOR', 'NO_COLOR', 'NPM_CONFIG_PROGRESS', 'npm_config_progress']) assert.ok(text.includes(name), `docs/configuration.md does not name ${name}`);
  assert.match(text, /noninteractive/i);
});
