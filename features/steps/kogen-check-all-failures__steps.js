const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, When, Then, After } = require('@cucumber/cucumber');

// Drives `make check` in a temporary directory that holds a copy of the repository's Makefile and scripts/
// plus a project configuration of its own. The repository's own (slow) checks are never run.

const REPO = process.cwd();
const dirs = [];
After(function () {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tempProject(world) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kogen-check-all-failures-'));
  dirs.push(dir);
  world.dir = dir;
  world.stubBin = null;
  return dir;
}

const yamlQuote = s => `'${s.replace(/'/g, "''")}'`;

function writeConfig(dir, commands) {
  fs.mkdirSync(path.join(dir, '.kogen'), { recursive: true });
  const lines = ['version: 1', 'commands:', '  checks:'];
  commands.forEach((c, i) => lines.push(`    - name: c${i + 1}`, `      run: ${yamlQuote(c)}`));
  lines.push('  acceptance:', "    run: 'exit 99'", '');
  fs.writeFileSync(path.join(dir, '.kogen/project.yaml'), lines.join('\n'));
}

// The check commands of the repository's own .kogen/project.yaml: the `run:` lines indented six spaces.
function repoCheckCommands() {
  const text = fs.readFileSync(path.join(REPO, '.kogen/project.yaml'), 'utf8');
  const cmds = [];
  for (const line of text.split('\n')) {
    const m = /^ {6}run: (.*)$/.exec(line);
    if (!m) continue;
    const v = m[1].trim();
    cmds.push(v.startsWith("'") ? v.slice(1, -1).replace(/''/g, "'") : v);
  }
  assert.ok(cmds.length > 0, 'no check commands found in the repository .kogen/project.yaml');
  return cmds;
}

Given('kogen-check-all-failures: a temporary project with the repository check list and stubbed Go tools', function () {
  const dir = tempProject(this);
  fs.mkdirSync(path.join(dir, '.kogen'));
  fs.copyFileSync(path.join(REPO, '.kogen/project.yaml'), path.join(dir, '.kogen/project.yaml'));
  // The repository's real checks need the whole toolchain and the full suite: give them inert stand-ins.
  for (const d of ['cli', 'docs', 'test']) fs.mkdirSync(path.join(dir, d));
  fs.writeFileSync(path.join(dir, 'test/suite.sh'), 'exit 0\n');
  const bin = path.join(dir, '.stub-bin');
  fs.mkdirSync(bin);
  for (const t of ['go', 'gofmt']) fs.writeFileSync(path.join(bin, t), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  this.stubBin = bin;
  this.expected = repoCheckCommands();
});

Given('kogen-check-all-failures: a temporary project with this check list:', function (table) {
  const dir = tempProject(this);
  writeConfig(dir, table.raw().map(r => r[0]));
});

When('kogen-check-all-failures: make check runs in the temporary project', function () {
  const dir = this.dir;
  if (fs.existsSync(path.join(REPO, 'Makefile'))) fs.copyFileSync(path.join(REPO, 'Makefile'), path.join(dir, 'Makefile'));
  if (fs.existsSync(path.join(REPO, 'scripts'))) fs.cpSync(path.join(REPO, 'scripts'), path.join(dir, 'scripts'), { recursive: true });
  const nodeDir = process.env.KOGEN_NODE ? path.dirname(process.env.KOGEN_NODE) : '';
  const env = { ...process.env, PATH: [this.stubBin, nodeDir, process.env.PATH].filter(Boolean).join(path.delimiter) };
  const r = spawnSync('sh', ['-c', 'make check 2>&1'], { cwd: dir, env, encoding: 'utf8', timeout: 90000 });
  this.status = r.status;
  this.output = r.stdout || '';
  this.lines = this.output.split('\n');
});

function describe(world) {
  return `exit status ${world.status}, output:\n${world.output}`;
}

Then('kogen-check-all-failures: the exit status is zero', function () {
  assert.equal(this.status, 0, `make check should exit zero; got ${describe(this)}`);
});

Then('kogen-check-all-failures: the exit status is not zero', function () {
  assert.ok(this.status !== 0 && this.status !== null, `make check should exit non-zero; got ${describe(this)}`);
});

function summaryAt(world) {
  const at = world.lines.indexOf('check summary:');
  assert.ok(at >= 0, `no line "check summary:" in ${describe(world)}`);
  return at;
}

function assertSummary(world, expected) {
  const at = summaryAt(world);
  const got = world.lines.slice(at + 1, at + 1 + expected.length);
  assert.deepEqual(got, expected, `the ${expected.length} lines after "check summary:" differ; ${describe(world)}`);
}

Then('kogen-check-all-failures: the summary lists every check command of the repository as PASS', function () {
  assertSummary(this, this.expected.map(c => `PASS ${c}`));
});

Then('kogen-check-all-failures: the summary lists, in order:', function (table) {
  assertSummary(this, table.raw().map(([status, cmd]) => `${status} ${cmd}`));
});

Then('kogen-check-all-failures: the output {string} appears above the summary under the failure line of {string}', function (out, cmd) {
  const sum = summaryAt(this);
  const head = this.lines.indexOf(`== FAIL ${cmd}`);
  assert.ok(head >= 0 && head < sum, `no line "== FAIL ${cmd}" above the summary in ${describe(this)}`);
  let end = sum;
  for (let i = head + 1; i < sum; i++) if (this.lines[i].startsWith('== FAIL ')) { end = i; break; }
  assert.ok(this.lines.slice(head + 1, end).includes(out), `output line "${out}" is not under "== FAIL ${cmd}" in ${describe(this)}`);
});

Then('kogen-check-all-failures: no failure line appears for {string}', function (cmd) {
  assert.ok(!this.lines.includes(`== FAIL ${cmd}`), `unexpected "== FAIL ${cmd}" in ${describe(this)}`);
});

Then('kogen-check-all-failures: the file {string} exists in the temporary project', function (name) {
  assert.ok(fs.existsSync(path.join(this.dir, name)), `${name} was not created, so its command did not run; ${describe(this)}`);
});
