'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Then } = require('@cucumber/cucumber');

const root = path.resolve(__dirname, '../..');
const cli = path.join(root, 'cli');
const command = 'go test ./internal/claudecode -run TestParseSetupToken -vet=off -v';
const existing = ['trimmed_token', 'missing_marker', 'missing_token'];

Then('claude-setup-token-parser-tests: one verbose run of the parser test passes the three existing cases and four new ones', { timeout: 118000 }, function () {
  const run = spawnSync('go', ['test', './internal/claudecode', '-run', 'TestParseSetupToken', '-vet=off', '-v'], {
    cwd: cli,
    env: { ...process.env, GOFLAGS: '-trimpath' },
    encoding: 'utf8',
    timeout: 110000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const output = `${run.stdout || ''}${run.stderr || ''}`;
  const context = `\ncommand: ${command} (cwd cli)\nstatus: ${run.status} signal: ${run.signal} error: ${run.error ? run.error.message : 'none'}\n${output}`;
  assert.equal(run.status, 0, `go test did not exit 0${context}`);
  assert.doesNotMatch(output, /--- (FAIL|SKIP):/, `a TestParseSetupToken subtest failed or was skipped${context}`);
  assert.match(output, /^--- PASS: TestParseSetupToken \(/m, `TestParseSetupToken did not run and pass${context}`);
  const passed = [...output.matchAll(/^\s+--- PASS: TestParseSetupToken\/(\S+) \(/gm)].map(m => m[1]);
  for (const name of existing) {
    assert.ok(passed.includes(name), `existing subtest TestParseSetupToken/${name} did not pass${context}`);
  }
  assert.equal(passed.length, existing.length + 4, `expected ${existing.length + 4} passing TestParseSetupToken subtests (three existing plus four new), saw ${passed.length}: ${passed.join(', ')}${context}`);
  assert.equal(new Set(passed).size, passed.length, `subtest names must be distinct: ${passed.join(', ')}${context}`);
});
