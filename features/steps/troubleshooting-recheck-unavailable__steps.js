'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, When, Then, After } = require('@cucumber/cucumber');

const prefix = 'troubleshooting-recheck-unavailable: ';
const root = path.resolve(__dirname, '../..');
const HEADING = 'Recheck unavailable';

// Returns the lines of the subsection headed "### <title>" up to the next heading of any level.
function subsection(text, title) {
  const lines = text.split('\n');
  const start = lines.indexOf('### ' + title);
  assert.ok(start >= 0, `docs/troubleshooting.md has no subsection headed "### ${title}"`);
  let end = lines.length;
  let fence = false;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith('```')) fence = !fence;
    if (!fence && /^#{1,6} /.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end);
}

function blocks(lines) {
  const out = [];
  let cur = null;
  for (const l of lines) {
    if (l.startsWith('```')) {
      if (cur) {
        out.push(cur);
        cur = null;
      } else {
        cur = { info: l.slice(3).trim(), lines: [] };
      }
    } else if (cur) {
      cur.lines.push(l);
    }
  }
  return out;
}

function prose(lines) {
  const out = [];
  let fence = false;
  for (const l of lines) {
    if (l.startsWith('```')) fence = !fence;
    else if (!fence) out.push(l);
  }
  return out.join('\n').replace(/\s+/g, ' ');
}

function sub(world) {
  return subsection(world.trGuide, HEADING);
}

Given(prefix + 'the troubleshooting guide is read', function () {
  this.trGuide = fs.readFileSync(path.join(root, 'docs', 'troubleshooting.md'), 'utf8');
});

Then(prefix + 'the subsection {string} holds one plain fenced block with exactly the line {string}', function (title, line) {
  const bs = blocks(subsection(this.trGuide, title));
  assert.equal(bs.length, 1, `the subsection "${title}" holds ${bs.length} fenced blocks, want 1`);
  assert.equal(bs[0].info, '', `the fenced block is not plain: info string "${bs[0].info}"`);
  assert.deepEqual(bs[0].lines, [line], `the fenced block holds ${JSON.stringify(bs[0].lines)}`);
});

Then(prefix + 'the subsection {string} is a third-level heading under {string}, after {string} and before {string}', function (title, parent, after, before) {
  const heads = [];
  let fence = false;
  this.trGuide.split('\n').forEach((l) => {
    if (l.startsWith('```')) fence = !fence;
    if (!fence && /^#{1,6} /.test(l)) heads.push(l);
  });
  const i = heads.indexOf('### ' + title);
  assert.ok(i >= 0, `no third-level heading "### ${title}"; headings: ${heads.join(' | ')}`);
  assert.equal(heads[i - 1], '### ' + after, `the heading before "${title}" is ${heads[i - 1]}`);
  assert.equal(heads[i + 1], '### ' + before, `the heading after "${title}" is ${heads[i + 1]}`);
  let parentHeading;
  for (let j = i - 1; j >= 0; j--) {
    if (heads[j].startsWith('## ')) {
      parentHeading = heads[j];
      break;
    }
  }
  assert.equal(parentHeading, '## ' + parent, `the second-level heading above "${title}" is ${parentHeading}`);
});

Then(prefix + 'the prose of that subsection says exit status 3 and no other exit status', function () {
  const text = prose(sub(this));
  const all = [...text.matchAll(/exit status (\d+)/g)].map((m) => m[1]);
  assert.ok(all.length > 0, 'the prose does not say "exit status 3"');
  assert.deepEqual([...new Set(all)], ['3'], `exit statuses named: ${all.join(', ')}`);
});

Then(prefix + 'the prose of that subsection names the gate {string}', function (gate) {
  assert.ok(prose(sub(this)).includes('`' + gate + '`'), `the prose does not name the gate \`${gate}\``);
});

Then(prefix + 'the prose of that subsection says no model request is made', function () {
  assert.ok(/no model request is made/i.test(prose(sub(this))), 'the prose lacks "no model request is made"');
});

Then(prefix + 'the prose of that subsection says a retained finding is listed with its scenario and evidence', function () {
  const text = prose(sub(this));
  assert.ok(/retained finding is listed/i.test(text), 'the prose lacks "a retained finding is listed"');
  assert.ok(/scenario and evidence/i.test(text), 'the prose lacks "scenario and evidence"');
});

Then(prefix + 'the prose of that subsection names {string} as the next command', function (command) {
  assert.ok(prose(sub(this)).includes('`' + command + '`'), `the prose does not name \`${command}\``);
});

Then(prefix + 'the prose of that subsection says the gate {string} is the default and can be rechecked without a model', function (gate) {
  const text = prose(sub(this));
  const at = text.indexOf('`' + gate + '`');
  assert.ok(at >= 0, `the prose does not name the gate \`${gate}\``);
  const rest = text.slice(at);
  assert.ok(/default/i.test(rest), 'the prose does not say the gate is the default');
  assert.ok(/rechecked without a model/i.test(rest), 'the prose does not say the gate can be rechecked without a model');
});

Then(prefix + 'the subsection does not tell the reader to retry the recheck of {string}', function (gate) {
  const lines = sub(this);
  const text = prose(lines);
  assert.ok(!/\bretry\b|try again|(run|rerun|repeat)\b[^.]*\bagain\b/i.test(text), `the prose tells the reader to try again: ${text}`);
  assert.ok(!blocks(lines).some((b) => b.lines.some((l) => l.includes('recheck') && l.includes(gate) && l.startsWith('kogen'))), 'a fenced block runs the recheck command');
});

function runTest(world) {
  const r = spawnSync('go', ['test', '-count=1', '-run', '^TestProjectAnswersDocumentIsCurrent$', '.'], {
    cwd: path.join(world.trWork, 'cli'),
    encoding: 'utf8',
    timeout: 100000,
  });
  world.trResult = { status: r.status, out: (r.stdout || '') + (r.stderr || '') + (r.error ? String(r.error) : '') };
}

Given(prefix + 'a scratch copy of the cli and docs folders', { timeout: 110000 }, function () {
  this.trWork = fs.mkdtempSync(path.join(os.tmpdir(), 'trg-'));
  fs.cpSync(path.join(root, 'cli'), path.join(this.trWork, 'cli'), { recursive: true });
  fs.cpSync(path.join(root, 'docs'), path.join(this.trWork, 'docs'), { recursive: true });
});

When(prefix + 'the document test runs on the copy', { timeout: 110000 }, function () {
  runTest(this);
});

Then(prefix + 'the document test passes and the copied guide holds {string}', function (line) {
  const guide = fs.readFileSync(path.join(this.trWork, 'docs', 'troubleshooting.md'), 'utf8');
  assert.ok(guide.split('\n').includes(line), `the copied guide lacks the line ${line}`);
  assert.equal(this.trResult.status, 0, `TestProjectAnswersDocumentIsCurrent did not pass:\n${this.trResult.out}`);
  assert.match(this.trResult.out, /^ok\s+kogen/m, `go test did not report ok:\n${this.trResult.out}`);
});

When(prefix + 'the line {string} is deleted from the copied guide and the document test runs', { timeout: 110000 }, function (line) {
  const file = path.join(this.trWork, 'docs', 'troubleshooting.md');
  const kept = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l !== line);
  fs.writeFileSync(file, kept.join('\n'));
  runTest(this);
});

Then(prefix + 'the document test fails with output naming {string}', function (line) {
  assert.notEqual(this.trResult.status, 0, `TestProjectAnswersDocumentIsCurrent still passed with the line deleted:\n${this.trResult.out}`);
  assert.ok(this.trResult.out.includes('FAIL'), `go test output has no FAIL:\n${this.trResult.out}`);
  assert.ok(this.trResult.out.includes(line), `the failure output does not name the line ${line}:\n${this.trResult.out}`);
});

After(function () {
  if (this.trWork) fs.rmSync(this.trWork, { recursive: true, force: true });
});
