'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Then } = require('@cucumber/cucumber');

const root = path.resolve(__dirname, '../..');
const cli = path.join(root, 'cli');

// The other six existing top-level tests of the readiness package start real subprocesses
// and take about a minute together, so no run here includes them.
const slow = [
  'TestClaudeChecks',
  'TestRunClaudeAuthStatusErrors',
  'TestInstallCheck',
  'TestRunReportsInOrderAndChecksTheRepositoryRoot',
  'TestRunOutsideRepositoryStillReportsAllChecks',
  'TestRunConfigReports',
];
const baseline = [
  'TestText',
  'TestEmptyReportPrintsNothing',
  'TestNonFailureStatusPrintsNoFixLine',
  'TestOutsideRepositoryAndMissingConfigFixes',
];

// One scratch copy of cli holds a readiness test binary compiled once. In the copy only, the
// condition `if !repo.CanCommit() {` of checkGit becomes `if kogenMutated(!repo.CanCommit()) {`,
// where the environment variable KOGEN_READINESS_MUTATION picks the behavior: unset keeps the
// real result, "pass" always reports a repository able to commit, "fail" never does.
// The production checkout is never edited.
const target = 'if !repo.CanCommit() {';
let built;

function build() {
  if (built) return built;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'readiness-git-identity-'));
  const copy = path.join(dir, 'cli');
  fs.cpSync(cli, copy, { recursive: true });
  const file = path.join(copy, 'readiness', 'readiness.go');
  const source = fs.readFileSync(file, 'utf8');
  assert.equal(source.split(target).length - 1, 1, `cli/readiness/readiness.go must contain exactly one \`${target}\``);
  fs.writeFileSync(file, source.replace(target, 'if kogenMutated(!repo.CanCommit()) {'));
  fs.writeFileSync(path.join(copy, 'readiness', 'kogen_mutation.go'), [
    'package readiness',
    '',
    'import "os"',
    '',
    'func kogenMutated(real bool) bool {',
    '\tswitch os.Getenv("KOGEN_READINESS_MUTATION") {',
    '\tcase "pass":',
    '\t\treturn false',
    '\tcase "fail":',
    '\t\treturn true',
    '\t}',
    '\treturn real',
    '}',
    '',
  ].join('\n'));
  const binary = path.join(dir, 'readiness.test');
  const compile = spawnSync('go', ['test', '-c', '-vet=off', '-o', binary, './readiness'], {
    cwd: copy,
    env: { ...process.env, CGO_ENABLED: '0', GOFLAGS: '-trimpath' },
    encoding: 'utf8',
    timeout: 110000,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(compile.status, 0, `go test -c ./readiness (scratch copy of cli) did not compile: status ${compile.status} signal ${compile.signal} error ${compile.error ? compile.error.message : 'none'}\n${compile.stdout || ''}${compile.stderr || ''}`);
  built = { binary, cwd: path.join(copy, 'readiness') };
  return built;
}

function run(mutation) {
  const { binary, cwd } = build();
  const env = { ...process.env };
  delete env.KOGEN_READINESS_MUTATION;
  if (mutation) env.KOGEN_READINESS_MUTATION = mutation;
  const args = ['-test.v', `-test.skip=^(${slow.join('|')})$`];
  const result = spawnSync(binary, args, { cwd, env, encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  const context = `\nreadiness test binary ${args.join(' ')} with KOGEN_READINESS_MUTATION=${mutation || '(unset)'}\nstatus: ${result.status} signal: ${result.signal} error: ${result.error ? result.error.message : 'none'}\n${output}`;
  return { result, output, context };
}

function passed(output) {
  return [...output.matchAll(/^\s*--- PASS: (\S+) \(/gm)].map(m => m[1]);
}

function rejects(mutation, why) {
  const { result, output, context } = run(mutation);
  assert.equal(result.status, 1, `the fast readiness tests must exit 1 because a test fails when ${why}${context}`);
  assert.match(output, /^\s*--- FAIL: \S+ \(/m, `no readiness test failed when ${why}${context}`);
}

Then('readiness-git-identity-recovery-test: the fast readiness tests catch a repository wrongly reported as lacking or having a commit identity', { timeout: 118000 }, function () {
  rejects('pass', 'a repository without a commit identity is reported as passing');
  rejects('fail', 'every repository is reported as lacking a commit identity');
  const { result, output, context } = run('');
  assert.equal(result.status, 0, `the fast readiness tests did not exit 0 on the unchanged code${context}`);
  assert.doesNotMatch(output, /--- (FAIL|SKIP):/, `a readiness test failed or was skipped${context}`);
  for (const name of baseline) {
    assert.ok(passed(output).includes(name), `existing test ${name} did not pass${context}`);
  }
  const added = passed(output).filter(n => !baseline.includes(n) && n !== 'TestModelsChecks' && !n.startsWith('TestModelsChecks/'));
  assert.ok(added.length > 0, `no passing readiness test beyond the existing fast ones (${baseline.join(', ')}, TestModelsChecks and its subtests) ran; the new coverage must not live in the six excluded slow tests${context}`);
});
