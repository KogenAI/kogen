const { Given, When, Then } = require('@cucumber/cucumber');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fixture, defects, observe } = require('./fix-self-fixture-steps-dir__fixture/config.cjs');
const script = path.resolve('test/live/projects/kogen.sh');

Given('fix-self-fixture-steps-dir: init recommended {string}', function (dir) {
  this.dir = dir;
  this.input = fixture(dir, dir + '/*.js');
});
Given('fix-self-fixture-steps-dir: the generated configuration has {string}', function (defect) {
  this.input = defects(this.input, this.dir, defect);
});
When('fix-self-fixture-steps-dir: the self project is configured', function () {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'self-'));
  try {
    const file = path.join(cwd, '.kogen/project.yaml');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, this.input);
    const result = spawnSync('sh', ['-ec', '. "$1"; configure', 'self', script], {
      cwd, env: { ...process.env, KOGEN_SELF_REPO: cwd }, encoding: 'utf8', timeout: 10000
    });
    if (result.error) throw result.error;
    assert.equal(result.signal, null);
    this.status = result.status;
    this.diagnostic = result.stderr;
    this.output = fs.readFileSync(file, 'utf8');
    const readme = path.join(cwd, 'test/intents/steps/README.md');
    this.readme = fs.existsSync(readme) && fs.readFileSync(readme, 'utf8');
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});
Then('fix-self-fixture-steps-dir: the field is {string} and only its runner glob becomes {string} beside the usual self additions', function (dir, glob) {
  assert.equal(this.status, 0, this.diagnostic);
  observe(this.output, dir, glob);
});
Then('fix-self-fixture-steps-dir: configure refuses without writing', function () {
  assert.notEqual(this.status, 0);
  assert.equal(this.output, this.input);
  assert.equal(this.readme, false);
});
