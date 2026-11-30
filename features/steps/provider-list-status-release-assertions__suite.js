'use strict';
// Runs the provider-list status scenarios of spec/features/08-chatgpt.feature through kogen's own
// installed-CLI acceptance suite (test/acceptance) against a read-only copy of the release archive
// built from this checkout, and checks the six provider list snapshots of that feature.
// `node features/steps/provider-list-status-release-assertions__suite.js --control good|bad`
// checks the judgments below on fixed inputs (Feasibility observer controls).
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const acceptance = path.join(root, 'test/acceptance');
const FEATURE = 'spec/features/08-chatgpt.feature';
const ARCH = os.arch() === 'x64' ? 'x86_64' : os.arch();
const PLATFORM = `${process.platform}-${ARCH}`;
const STEP_TIMEOUT = 115000;
const PROVIDERS = ['chatgpt', 'supergrok', 'opencode-go', 'anthropic', 'claude-code'];
const CHECKED = 'Login status is local only; no credentials refreshed or account checked\\.';
const RUNTIME = 'claude-code runtime: Claude Code 2\\.1\\.318 not installed\\nOfficial compatibility \\(text/tool input, normal routes only\\):\\n';

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tail(text) {
  const limit = 8000;
  return text.length > limit ? `[... ${text.length - limit} characters omitted ...]\n${text.slice(-limit)}` : text;
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { maxBuffer: 256 * 1024 * 1024, timeout: 110000, ...options }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') {
        reject(new Error(`${command} ${args.join(' ')} did not finish (${error.signal || error.code || error.message}):\n${tail(String(stdout) + String(stderr))}`));
        return;
      }
      resolve({ code: error ? error.code : 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// The newest release archive for this platform in dist/, copied read-only into its own directory.
function immutableCopy() {
  const dist = path.join(root, 'dist');
  const files = fs.existsSync(dist)
    ? fs.readdirSync(dist).filter(name => name.startsWith('kogen-') && name.endsWith(`-${PLATFORM}.tar.gz`))
      .map(name => path.join(dist, name)).filter(file => fs.statSync(file).isFile())
    : [];
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  assert.ok(files[0], `no kogen release archive for ${PLATFORM} in ${dist}; build one with sh packaging/package.sh`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plsra-archive-'));
  const copy = path.join(dir, path.basename(files[0]));
  fs.copyFileSync(files[0], copy);
  fs.chmodSync(copy, 0o444);
  fs.chmodSync(dir, 0o555);
  return { source: files[0], copy, dir, digest: sha256(copy) };
}

async function runScenarios(release, names) {
  assert.ok(names.length > 0, 'no scenarios were listed');
  const cucumber = path.join(acceptance, 'node_modules/@cucumber/cucumber/bin/cucumber.js');
  assert.ok(fs.existsSync(cucumber), `${cucumber} is missing; run (cd test/acceptance && npm ci)`);
  const reports = fs.mkdtempSync(path.join(os.tmpdir(), 'plsra-report-'));
  const report = path.join(reports, 'report.json');
  const args = [cucumber, '--parallel', '4', '--strict', '--tags', 'not @live', '--require', 'steps/*.js', '--require', 'support/*.js',
    '--format', 'progress', '--format', `json:${report}`, ...names.flatMap(name => ['--name', `^${escapeRegex(name)}$`]), path.join('../../', FEATURE)];
  const env = { ...process.env, KOGEN_ARCHIVE: release.copy };
  for (const name of ['KOGEN_ACCEPTANCE_REPORT', 'KOGEN_ACCEPTANCE_FEATURES', 'NODE_PATH']) delete env[name];
  try {
    const result = await run(process.execPath, args, { cwd: acceptance, env, timeout: 105000 });
    let parsed = null;
    try { parsed = JSON.parse(fs.readFileSync(report, 'utf8')); } catch { parsed = null; }
    return { code: result.code, output: result.stdout + result.stderr, report: parsed, names, command: `(cd test/acceptance && KOGEN_ARCHIVE=${release.copy} node ${args.join(' ')})` };
  } finally {
    fs.rmSync(reports, { recursive: true, force: true });
  }
}

// The runner's own summary lines: four scenarios and 47 steps, all passed, exit 0.
function judgeRun(result) {
  const where = `${result.command} exited ${result.code}; output:\n${tail(result.output)}`;
  assert.equal(result.code, 0, `cucumber did not exit 0: ${where}`);
  assert.match(result.output, /^4 scenarios \(4 passed\)$/m, `the runner did not report "4 scenarios (4 passed)": ${where}`);
  assert.match(result.output, /^47 steps \(47 passed\)$/m, `the runner did not report "47 steps (47 passed)": ${where}`);
  if (result.report) {
    const ran = result.report.flatMap(feature => feature.elements || []).map(element => element.name).sort();
    assert.deepEqual(ran, [...result.names].sort(), `the scenarios that ran are not the four named ones: ${where}`);
  }
}

// The status lines and states of one snapshot row, as the anchored regular expression the feature holds.
function expectedParts(row) {
  const head = `^${PROVIDERS.map(name => `${name}: ${escapeRegex(row[name])}\\n`).join('')}`;
  const states = PROVIDERS.map(name => `\\nstates ${name}: ${escapeRegex(row[`states ${name}`])}`).join('');
  return { head: head + RUNTIME, states, tail: `${CHECKED}${states}$` };
}

// The six full-output matches, in order: anchored both ends, the old status lines and local-only
// notice kept, and the five state lines immediately after the notice with exact text.
function judgeLines(featureText, rows) {
  const found = featureText.split('\n').map(line => /^\s*(?:Given|When|Then|And) stdout matches "(\^chatgpt: .*)"$/.exec(line)).filter(Boolean).map(match => match[1]);
  assert.equal(found.length, rows.length, `${FEATURE} has ${found.length} provider list matches starting with "^chatgpt: ", expected ${rows.length}`);
  let middle = null;
  rows.forEach((row, index) => {
    const want = expectedParts(row);
    const line = found[index];
    assert.ok(line.startsWith(want.head), `snapshot ${index + 1} (${row.snapshot}) does not start with the anchored status lines ${want.head}\nit is: ${line}`);
    assert.ok(line.endsWith(want.tail), `snapshot ${index + 1} (${row.snapshot}) does not end with the local-only notice, the exact states ${want.states} and the end anchor\nit is: ${line}`);
    const body = line.slice(want.head.length, line.length - want.tail.length);
    assert.ok(body.includes('(?:Route messages-compatible') && body.includes('Other model/effort/role strings'), `snapshot ${index + 1} (${row.snapshot}) lost the compatibility lines or the optional route line\nit is: ${line}`);
    if (middle === null) middle = body;
    assert.equal(body, middle, `snapshot ${index + 1} (${row.snapshot}) differs from the first snapshot between the status lines and the local-only notice`);
  });
}

function defineSteps() {
  const { Given, When, Then } = require('@cucumber/cucumber');

  Given(/^provider-list-status-release-assertions: an immutable copy of the release archive built from this checkout$/, { timeout: STEP_TIMEOUT }, function () {
    this.plsraRelease = immutableCopy();
  });

  When(/^provider-list-status-release-assertions: the installed-CLI suite runs these scenarios of spec\/features\/08-chatgpt\.feature against the copy:$/, { timeout: STEP_TIMEOUT }, async function (table) {
    this.plsraRun = await runScenarios(this.plsraRelease, table.hashes().map(row => row.scenario));
  });

  Then(/^provider-list-status-release-assertions: 4 scenarios and 47 steps passed and the archive copy is unchanged$/, function () {
    judgeRun(this.plsraRun);
    assert.equal(sha256(this.plsraRelease.copy), this.plsraRelease.digest, 'the archive copy changed during the run');
    assert.equal(sha256(this.plsraRelease.copy), sha256(this.plsraRelease.source), 'the archive copy differs from the archive in dist');
  });

  Then(/^provider-list-status-release-assertions: the six provider list matches of spec\/features\/08-chatgpt\.feature are anchored and end with these states:$/, function (table) {
    judgeLines(fs.readFileSync(path.join(root, FEATURE), 'utf8'), table.hashes());
  });
}

function control(kind) {
  const rows = [
    { snapshot: 'one', chatgpt: 'signed in (user@example.com)', supergrok: 'not signed in', 'opencode-go': 'not signed in', anthropic: 'not signed in', 'claude-code': 'not signed in', 'states chatgpt': 'key saved', 'states supergrok': 'none', 'states opencode-go': 'none', 'states anthropic': 'none', 'states claude-code': 'none' },
    { snapshot: 'two', chatgpt: 'not signed in', supergrok: 'not signed in', 'opencode-go': 'not signed in', anthropic: 'key saved (not verified)', 'claude-code': 'not signed in', 'states chatgpt': 'none', 'states supergrok': 'none', 'states opencode-go': 'none', 'states anthropic': 'key saved', 'states claude-code': 'none' },
  ];
  const middle = '(?:Route messages-compatible \\(experimental\\)\\n)?Other model/effort/role strings and custom routes are experimental\\.\\n';
  const feature = lines => lines.map(line => `    Then stdout matches "${line}"\n`).join('');
  const make = rewrite => feature(rows.map(row => {
    const want = expectedParts(row);
    return rewrite(want, row, want.head + middle + want.tail);
  }));
  const good = make((want, row, line) => line);
  const badWildcard = make((want, row, line) => line.replace(`\\nstates claude-code: ${row['states claude-code']}$`, '\\nstates claude-code: .*$'));
  const badUnanchored = make((want, row, line) => line.slice(0, -1));
  const badOrder = make((want, row, line) => line.replace('\\nstates chatgpt: key saved\\nstates supergrok: none', '\\nstates supergrok: none\\nstates chatgpt: key saved'));
  const passed = { code: 0, output: '4 scenarios (4 passed)\n47 steps (47 passed)\n0m 5.634s (0m 6.117s executing your code)\n', report: null, names: [], command: 'control' };
  const failed = { code: 1, output: '4 scenarios (4 failed)\n47 steps (30 passed, 13 skipped, 4 failed)\n0m 6.479s (0m 6.571s executing your code)\n', report: null, names: [], command: 'control' };
  const holds = judgment => {
    try { judgment(); return true; } catch (error) {
      if (error instanceof assert.AssertionError) return false;
      throw error;
    }
  };
  if (kind === 'good') {
    const results = [holds(() => judgeRun(passed)), holds(() => judgeLines(good, rows))];
    process.stdout.write(`accepted run ${results[0]}\naccepted lines ${results[1]}\n`);
    return results.every(Boolean);
  }
  const rejects = [!holds(() => judgeRun(failed)), !holds(() => judgeLines(badWildcard, rows)), !holds(() => judgeLines(badUnanchored, rows)), !holds(() => judgeLines(badOrder, rows))];
  process.stdout.write(`rejected run ${rejects[0]}\nrejected wildcard ${rejects[1]}\nrejected unanchored ${rejects[2]}\nrejected order ${rejects[3]}\n`);
  return !rejects.every(Boolean);
}

if (require.main === module) {
  const kind = process.argv[3];
  if (process.argv[2] !== '--control' || !['good', 'bad'].includes(kind)) {
    process.stderr.write('usage: node provider-list-status-release-assertions__suite.js --control good|bad\n');
    process.exit(2);
  }
  process.exit(control(kind) ? 0 : 3);
} else {
  defineSteps();
}
