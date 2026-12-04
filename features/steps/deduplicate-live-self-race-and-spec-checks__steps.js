const { Given, When, Then } = require('@cucumber/cucumber');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.resolve('test/live/projects/kogen.sh');
const suite = path.resolve('test/suite.sh');
const selfCheck = path.resolve('test/live/self-build-check.sh');

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o755 });
}

// Model-free fixture: the project holds only recording stand-ins for the commands the helper may run.
function project(failing) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'self-verify-')));
  const log = path.join(dir, '..', path.basename(dir) + '.log');
  const record = (tool, nodePath) => `printf '%s|%s|%s|%s\\n' ${tool} "$(pwd -P)" ${nodePath} "$*" >> "$KOGEN_FAKE_LOG"\n`;
  write(path.join(dir, 'test/acceptance/node_modules/.bin/cucumber-js'),
    '#!/bin/sh\n' + record('cucumber-js', '"${NODE_PATH:--}"') + '[ "$KOGEN_FAKE_FAIL" = cucumber ] && exit 7\nexit 0\n');
  write(path.join(dir, 'bin/go'),
    '#!/bin/sh\n' + record('go', '"${NODE_PATH:--}"') + '[ "$KOGEN_FAKE_FAIL" = vet ] && [ "$1" = vet ] && exit 9\nexit 0\n');
  fs.mkdirSync(path.join(dir, 'cli'));
  write(path.join(dir, 'spec/check.sh'), '#!/bin/sh\n' + record('spec-check', '"${NODE_PATH:--}"') + 'exit 0\n');
  return { dir, log, failing };
}

Given('deduplicate-live-self-race-and-spec-checks: a self project whose commands only record themselves', function () {
  this.fixture = project('');
});
Given('deduplicate-live-self-race-and-spec-checks: the {word} command of that project fails', function (name) {
  this.fixture.failing = name;
});
When('deduplicate-live-self-race-and-spec-checks: the self verification helper runs', function () {
  const { dir, log, failing } = this.fixture;
  const env = { ...process.env, PATH: path.join(dir, 'bin') + path.delimiter + process.env.PATH,
    KOGEN_SELF_REPO: dir, KOGEN_FAKE_LOG: log, KOGEN_FAKE_FAIL: failing };
  delete env.NODE_PATH;
  try {
    const result = spawnSync('sh', ['-c', '. "$1"; ( set -e; verify_without_kogen )', 'self', script],
      { cwd: dir, env, encoding: 'utf8', timeout: 30000 });
    if (result.error) throw result.error;
    assert.equal(result.signal, null);
    this.status = result.status;
    this.diagnostic = result.stderr;
    this.calls = fs.existsSync(log)
      ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => {
        const [tool, cwd, nodePath, args] = line.split('|');
        return [tool, path.relative(dir, cwd) || '.', nodePath, args];
      })
      : [];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(log, { force: true });
  }
});
Then('deduplicate-live-self-race-and-spec-checks: the helper succeeds', function () {
  assert.equal(this.status, 0, this.diagnostic);
});
Then('deduplicate-live-self-race-and-spec-checks: the helper fails', function () {
  assert.notEqual(this.status, 0, 'the helper reported success although a command failed; calls: ' + JSON.stringify(this.calls));
});
Then('deduplicate-live-self-race-and-spec-checks: the recorded commands are exactly:', function (table) {
  assert.deepEqual(this.calls, table.raw().slice(1));
});
Then('deduplicate-live-self-race-and-spec-checks: no recorded command is a Go test run or a spec check', function () {
  const offending = this.calls.filter(([tool, , , args]) => tool === 'spec-check' || (tool === 'go' && /(^|\s)(test|-race)(\s|$)/.test(args)));
  assert.deepEqual(offending, [], 'the helper ran a race or spec command');
});
Then('deduplicate-live-self-race-and-spec-checks: the repack suite on the landed checkout still runs both commands', function () {
  const text = fs.readFileSync(suite, 'utf8');
  const go = text.match(/\['go', path\.join\(root, 'cli'\), 'go', \[([^\]]*)\]\]/);
  assert.ok(go, 'test/suite.sh has no go layer run from cli');
  const args = go[1].split(',').map(a => a.trim().replace(/^'|'$/g, ''));
  assert.deepEqual([args[0], args.includes('-race'), args[args.length - 1]], ['test', true, './...'], 'the go layer is not go test -race ./...');
  assert.ok(/\['spec', path\.join\(root, 'spec'\), 'sh', \['check\.sh'\]\]/.test(text), 'test/suite.sh has no spec layer running sh check.sh in spec');
  const check = fs.readFileSync(selfCheck, 'utf8');
  assert.ok(/^cd "\$project"$/m.test(check), 'self-build-check.sh does not enter the landed project');
  assert.ok(/HOME="\$work\/suite-home" KOGEN_ARCHIVE="\$archive" sh test\/suite\.sh/.test(check),
    'self-build-check.sh does not run test/suite.sh in the isolated HOME');
});
