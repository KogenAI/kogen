'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Given, When, Then, After } = require('@cucumber/cucumber');
const H = require('./go_driver_support.js');
const { sample, compare } = require('./build-keep-npm-progress-out-of-checks__driver/compare.cjs');
const P = 'build-keep-npm-progress-out-of-checks: ';
const limit = { timeout: 115000 };
Given(P + 'an approved native Build with a non-npm check and neither progress key in the caller', limit, async function () {
  const root = fs.mkdtempSync(path.join(H.workDir(), 'progress-'));
  const release = path.join(root, 'bin/kogen');
  for (const [file, target] of [['lib/cucumber/node_modules', process.env.KOGEN_CUCUMBER], ['lib/quint/node_modules/@informalsystems/quint/dist/src/cli.js', process.env.KOGEN_QUINT]]) {
    const link = path.join(root, file);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(target, link);
  }
  fs.writeFileSync(path.join(root, 'node-path'), process.execPath + '\n');
  fs.writeFileSync(path.join(root, 'lib/VERSION'), 'kogen dev+12345678 (test)\n');
  await H.checked('go', ['build', '-trimpath', '-o', release, '.'], { cwd: path.join(H.ROOT, 'cli'), timeout: 90000 });
  const c = this.progress = await H.project({ release, path: process.env.PATH }, [], { stagedIntent: false });
  // Reconfigure the private fixture and approve that baseline, not its template.
  fs.unlinkSync(H.approvalPath(c.repo, 'fixture'));
  H.configure(c, { checks: [{ name: 'child', run: `${sample} > "$RECORD/check"` }] });
  await H.gitBang(c, ['add', '.kogen/project.yaml']);
  await H.gitBang(c, ['commit', '-qm', 'Configure child environment check']);
  await H.approve(c);
  Object.assign(c.env, { RECORD: c.tmp, FORCE_COLOR: '1', NO_COLOR: 'parent' });
});
After(async function () { if (this.progress) await H.cleanupCase(this.progress); });
When(P + 'the Build stops after its shell and resumes with caller values {string} and {string} and command values {string} and {string}', limit, async function (upper, lower, cu, cl) {
  const c = this.progress;
  const shell = command => H.fn('shell', { command });
  const stop = { http: [400, H.REFUSED] };
  c.server.setScript([shell(`${sample} > "$RECORD/build"`), stop]);
  const first = await H.runKogen(c, ['intent', 'build', 'fixture']);
  assert.equal(first.code, 4, first.out);
  const runs = H.runDirs(c);
  assert.equal(runs.length, 1, first.out);
  c.server.setScript([shell(`${sample} > "$RECORD/resume" && NPM_CONFIG_PROGRESS=${H.shellQuote(cu)} npm_config_progress=${H.shellQuote(cl)} ${sample} > "$RECORD/assignment"`), stop]);
  const resumed = await H.runKogen(c, ['intent', 'resume', path.basename(runs[0])], { env: { NPM_CONFIG_PROGRESS: upper, npm_config_progress: lower } });
  assert.equal(resumed.code, 4, resumed.out);
});
Then(P + 'the non-npm children report the following environments in key order', function (table) {
  compare(this.progress.env.RECORD, table.rows());
});
