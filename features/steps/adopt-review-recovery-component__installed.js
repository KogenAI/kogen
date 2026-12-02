const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function fullPass(summary) {
  return /^1 scenario \(1 passed\)\n19 steps \(19 passed\)$/m.test(summary);
}

if (require.main === module) {
  process.exitCode = fullPass(fs.readFileSync(0, 'utf8')) ? 0 : 1;
} else {
  const { When, Then } = require('@cucumber/cucumber');
  const feature = 'spec/features/02-shaping.feature';
  When('adopt-review-recovery-component: I exercise {string} against the installed package', { timeout: 120000 }, function (name) {
    this.selection = `cucumber-js --name ^${name}$ ${feature}`;
    this.run = spawnSync(process.execPath, ['node_modules/@cucumber/cucumber/bin/cucumber.js', '--strict', '--require', 'steps/*.js', '--require', 'support/*.js', '--format', 'summary', '--name', `^${name}$`, `../../${feature}`], { cwd: path.resolve('test/acceptance'), encoding: 'utf8', timeout: 110000 });
  });
  Then('adopt-review-recovery-component: the installed scenario passes in full', function () {
    const r = this.run;
    assert.ok(r.status === 0 && fullPass(r.stdout), `${this.selection}: expected one fully executed pass; observed status ${r.status}\n${r.error || ''}${r.stderr}${r.stdout}`);
  });
  Then('adopt-review-recovery-component: the fixture differs from the private baseline only by this line after {string}:', function (anchor, line) {
    const candidate = fs.readFileSync(feature, 'utf8');
    const before = `      ${anchor}\n`;
    const after = before + `      ${line}\n`;
    assert.ok(candidate.includes(after), `${feature}: missing adjacent expectation`);
    const restored = candidate.replace(after, before);
    assert.equal(createHash('sha256').update(restored).digest('hex'), '415abc2e7965afe9922e5ff5f2d27a7ff2d3c5e0e79c73b54181a08762cce7fd', `${feature}: removing only the control line must restore the private baseline fixture`);
  });
}
