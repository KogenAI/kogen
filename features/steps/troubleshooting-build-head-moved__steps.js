'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, When, Then, After } = require('@cucumber/cucumber');

const prefix = 'troubleshooting-build-head-moved: ';
const root = path.resolve(__dirname, '../..');
const HEADING = 'HEAD moved during a Build';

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
  return out.join('\n');
}

function sub(world) {
  return subsection(world.tbhmGuide, HEADING);
}

Given(prefix + 'the troubleshooting guide is read', function () {
  this.tbhmGuide = fs.readFileSync(path.join(root, 'docs', 'troubleshooting.md'), 'utf8');
});

Then(prefix + 'the subsection {string} comes directly after {string} and before {string}', function (title, after, before) {
  const headings = this.tbhmGuide.split('\n').filter((l) => l.startsWith('### '));
  const i = headings.indexOf('### ' + title);
  assert.ok(i >= 0, `no subsection headed "### ${title}"; headings: ${headings.join(' | ')}`);
  assert.equal(headings[i - 1], '### ' + after, `the subsection before "${title}" is ${headings[i - 1]}`);
  assert.equal(headings[i + 1], '### ' + before, `the subsection after "${title}" is ${headings[i + 1]}`);
});

Then(prefix + 'that subsection contains the refusal line {string} in a fenced block', function (line) {
  const found = blocks(sub(this)).some((b) => b.lines.includes(line));
  assert.ok(found, `no fenced block of the subsection holds the line ${line}`);
});

Then(prefix + 'that subsection names exit status 1 and no other exit status', function () {
  const text = sub(this).join('\n');
  const all = [...text.matchAll(/exit status (\d+)/g)].map((m) => m[1]);
  assert.ok(all.length > 0, 'the subsection does not say "exit status 1"');
  assert.deepEqual([...new Set(all)], ['1'], `exit statuses named: ${all.join(', ')}`);
  assert.ok(!text.includes('changed_since_approval'), 'the subsection quotes the changed_since_approval refusal');
});

Then(prefix + 'that subsection says {string} is the first 8 characters of {string}', function (name, what) {
  const text = prose(sub(this)).replace(/\s+/g, ' ');
  const want = '`' + name + '` is the first 8 characters of ' + what;
  assert.ok(text.includes(want), `the subsection prose lacks: ${want}`);
});

Then(prefix + 'that subsection says the Build committed nothing', function () {
  assert.ok(/committed nothing/.test(prose(sub(this))), 'the subsection prose lacks "committed nothing"');
});

Then(prefix + 'that subsection tells the reader to look at the commits that moved HEAD and then run {string} in a fenced sh block', function (command) {
  const lines = sub(this);
  const text = lines.join('\n');
  const look = prose(lines).search(/look at the commits that moved HEAD/i);
  assert.ok(look >= 0, 'the subsection prose does not tell the reader to look at the commits that moved HEAD');
  const shBlocks = blocks(lines).filter((b) => b.info === 'sh');
  assert.ok(shBlocks.some((b) => b.lines.includes(command)), `no fenced sh block holds ${command}`);
  assert.ok(text.indexOf('```sh') > text.search(/look at the commits that moved HEAD/i), 'the sh block comes before the advice to look at the commits');
});

Then(prefix + 'that subsection does not tell the reader to approve again or resume the Build', function () {
  const text = sub(this).join('\n');
  assert.ok(!text.includes('kogen intent approve'), 'the subsection mentions kogen intent approve');
  assert.ok(!/resume/i.test(text), 'the subsection mentions resuming');
});

function runTest(world) {
  const r = spawnSync('go', ['test', '-count=1', '-run', '^TestProjectAnswersDocumentIsCurrent$', '.'], {
    cwd: path.join(world.tbhmWork, 'cli'),
    encoding: 'utf8',
    timeout: 100000,
  });
  world.tbhmResult = { status: r.status, out: (r.stdout || '') + (r.stderr || '') + (r.error ? String(r.error) : '') };
}

Given(prefix + 'a scratch copy of the cli and docs folders', { timeout: 110000 }, function () {
  this.tbhmWork = fs.mkdtempSync(path.join(os.tmpdir(), 'tbhm-'));
  fs.cpSync(path.join(root, 'cli'), path.join(this.tbhmWork, 'cli'), { recursive: true });
  fs.cpSync(path.join(root, 'docs'), path.join(this.tbhmWork, 'docs'), { recursive: true });
});

When(prefix + 'the document test runs on the copy', { timeout: 110000 }, function () {
  runTest(this);
});

Then(prefix + 'the document test passes and the copied guide holds {string}', function (line) {
  const guide = fs.readFileSync(path.join(this.tbhmWork, 'docs', 'troubleshooting.md'), 'utf8');
  assert.ok(guide.split('\n').includes(line), `the copied guide lacks the line ${line}`);
  assert.equal(this.tbhmResult.status, 0, `TestProjectAnswersDocumentIsCurrent did not pass:\n${this.tbhmResult.out}`);
  assert.match(this.tbhmResult.out, /^ok\s+kogen/m, `go test did not report ok:\n${this.tbhmResult.out}`);
});

When(prefix + 'the line {string} is deleted from the copied guide and the document test runs', { timeout: 110000 }, function (line) {
  const file = path.join(this.tbhmWork, 'docs', 'troubleshooting.md');
  const kept = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l !== line);
  fs.writeFileSync(file, kept.join('\n'));
  runTest(this);
});

Then(prefix + 'the document test fails with output naming {string}', function (line) {
  assert.notEqual(this.tbhmResult.status, 0, `TestProjectAnswersDocumentIsCurrent still passed with the line deleted:\n${this.tbhmResult.out}`);
  assert.ok(this.tbhmResult.out.includes('FAIL'), `go test output has no FAIL:\n${this.tbhmResult.out}`);
  assert.ok(this.tbhmResult.out.includes(line), `the failure output does not name the line ${line}:\n${this.tbhmResult.out}`);
});

After(function () {
  if (this.tbhmWork) fs.rmSync(this.tbhmWork, { recursive: true, force: true });
});
