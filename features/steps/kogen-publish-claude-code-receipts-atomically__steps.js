'use strict';
// Acceptance for the atomic publication of the Claude Code receipt. The driver is a throwaway
// test added by a Go build overlay (nothing is written into the checkout): it records a Claude
// Code Build role start and calls stampClaudeCode on a scratch project. The publication failure
// is injected with a file-size limit of 512 bytes on the driver process: the stamped result.json
// is larger than the limit, the preexisting one is smaller. A write in place then truncates
// result.json before it fails; an atomic replacement leaves it untouched.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, When, Then } = require('@cucumber/cucumber');

const P = 'kogen-publish-claude-code-receipts-atomically: ';
const ROOT = path.resolve(__dirname, '../..');
const CLI = path.join(ROOT, 'cli');
const CONFIG = path.join(ROOT, '.kogen/project.yaml');

const NOTE = `package claudecode

// NoteBuildStartedForDriver records a Build role start of the given version.
func NoteBuildStartedForDriver(version string) {
	noteStarted("build", version+" (Claude Code)", refFor("/nonexistent", version))
}
`;
const DRIVER = `package main

import (
	"encoding/json"
	"fmt"
	"os"
	"testing"
	"time"

	"kogen/internal/claudecode"
)

func TestReceiptDriver(t *testing.T) {
	project := os.Getenv("RECEIPT_DRIVER_PROJECT")
	if project == "" {
		t.Skip("driver only")
	}
	claudecode.NoteBuildStartedForDriver(claudecode.Version)
	err := stampClaudeCode(project, map[string]time.Time{})
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	line, _ := json.Marshal(map[string]any{"failed": err != nil, "message": msg})
	fmt.Println("RECEIPT_DRIVER " + string(line))
}
`;

let binary; // the compiled driver, built once per run
function driver() {
  if (binary) return binary;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-driver-'));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  const note = path.join(dir, 'zz_receipt_note.go');
  const test = path.join(dir, 'zz_receipt_driver_test.go');
  fs.writeFileSync(note, NOTE);
  fs.writeFileSync(test, DRIVER);
  const manifest = path.join(dir, 'overlay.json');
  fs.writeFileSync(manifest, JSON.stringify({ Replace: {
    [path.join(CLI, 'internal/claudecode/zz_receipt_note.go')]: note,
    [path.join(CLI, 'zz_receipt_driver_test.go')]: test,
  } }));
  const out = path.join(dir, 'driver.test');
  const build = spawnSync('go', ['test', '-c', '-overlay', manifest, '-o', out, './'], { cwd: CLI, encoding: 'utf8', timeout: 100000 });
  if (build.error) throw build.error;
  assert.equal(build.status, 0, `go test -c ./ in cli (with the receipt driver) failed:\n${build.stdout}${build.stderr}`);
  binary = out;
  return binary;
}

function runDriver(w, limited) {
  const cmd = limited ? 'ulimit -f 1; exec "$0" -test.run "^TestReceiptDriver$" -test.count=1' : 'exec "$0" -test.run "^TestReceiptDriver$" -test.count=1';
  const r = spawnSync('sh', ['-c', cmd, driver()], { cwd: CLI, encoding: 'utf8', timeout: 60000, env: { ...process.env, RECEIPT_DRIVER_PROJECT: w.rcpt.project } });
  if (r.error) throw r.error;
  const line = r.stdout.split('\n').find(l => l.startsWith('RECEIPT_DRIVER '));
  assert.ok(line, `the receipt driver printed no RECEIPT_DRIVER line (exit ${r.status}):\n${r.stdout}${r.stderr}`);
  w.rcpt.answer = JSON.parse(line.slice('RECEIPT_DRIVER '.length));
}

const ctx = w => { assert.ok(w.rcpt, 'no project was set up'); return w.rcpt; };
const siblings = c => fs.readdirSync(path.dirname(c.result)).sort();

Given(P + 'a project whose preexisting Build result.json is a readable result of 500 bytes', function () {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-project-'));
  const run = path.join(project, '.kogen/local/runs/build-1');
  fs.mkdirSync(run, { recursive: true });
  const base = { status: 'landed', commit: 'abc123', pad: '' };
  const size = () => Buffer.byteLength(JSON.stringify(base) + '\n');
  base.pad = 'x'.repeat(500 - size());
  const original = JSON.stringify(base) + '\n';
  assert.equal(Buffer.byteLength(original), 500);
  const result = path.join(run, 'result.json');
  fs.writeFileSync(result, original);
  this.rcpt = { project, result, original, base };
  process.on('exit', () => { try { fs.rmSync(project, { recursive: true, force: true }); } catch {} });
});

When(P + 'the receipt is stamped while writes are limited to 512 bytes', { timeout: 115000 }, function () {
  runDriver(this, true);
});

When(P + 'the receipt is stamped without a limit', { timeout: 115000 }, function () {
  runDriver(this, false);
});

Then(P + 'the stamp returns an error naming the receipt write and the result.json path', function () {
  const c = ctx(this);
  assert.equal(c.answer.failed, true, `stampClaudeCode returned no error although the publication failed; result.json now: ${fs.readFileSync(c.result, 'utf8').slice(0, 80)}`);
  assert.match(c.answer.message, /receipt/i, `the error does not name the receipt write: ${c.answer.message}`);
  assert.ok(c.answer.message.includes(c.result), `the error does not name ${c.result}: ${c.answer.message}`);
});

Then(P + 'the preexisting result.json is byte for byte unchanged and still decodes', function () {
  const c = ctx(this);
  const now = fs.readFileSync(c.result, 'utf8');
  assert.equal(now, c.original, `result.json changed after the failed publication (${Buffer.byteLength(now)} bytes now)`);
  assert.deepEqual(JSON.parse(now), c.base);
});

Then(P + 'no temporary file is left next to result.json', function () {
  const c = ctx(this);
  assert.deepEqual(siblings(c), ['result.json'], 'the run folder holds more than result.json');
});

Then(P + 'the stamp returns no error', function () {
  const c = ctx(this);
  assert.equal(c.answer.failed, false, `stampClaudeCode failed without a limit: ${c.answer.message}`);
});

Then(P + 'result.json holds the original fields, claude_code_version {string} and claude_code_source {string}', function (version, source) {
  const c = ctx(this);
  const now = JSON.parse(fs.readFileSync(c.result, 'utf8'));
  assert.deepEqual(now, { ...c.base, claude_code_version: version, claude_code_source: source });
  assert.deepEqual(siblings(c), ['result.json'], 'the run folder holds more than result.json');
});

// The configured fast checks of .kogen/project.yaml, read from the file and run as written.
function configured(name) {
  const lines = fs.readFileSync(CONFIG, 'utf8').split('\n');
  const at = lines.findIndex(l => l.trim() === `- name: ${name}`);
  assert.ok(at >= 0, `no check named ${name} in .kogen/project.yaml`);
  const m = /^\s*run:\s*'(.*)'\s*$/.exec(lines[at + 1]);
  assert.ok(m, `the check ${name} has no single-quoted run line`);
  return m[1].replaceAll("''", "'");
}

Then(P + 'the configured check {string} passes', { timeout: 115000 }, function (name) {
  const r = spawnSync('sh', ['-c', configured(name)], { cwd: ROOT, encoding: 'utf8', timeout: 110000 });
  if (r.error) throw r.error;
  assert.equal(r.status, 0, `check ${name} failed (exit ${r.status}):\n${r.stdout}${r.stderr}`);
});
