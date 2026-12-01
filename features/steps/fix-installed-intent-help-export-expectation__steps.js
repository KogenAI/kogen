'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, Then } = require('@cucumber/cucumber');

const prefix = 'fix-installed-intent-help-export-expectation: ';
const root = path.resolve(__dirname, '../..');
const handlersRel = 'test/acceptance/support/handlers.js';
const specRel = 'spec/features/09-cli-and-process.feature';
const helpTestRel = 'cli/help_pages_spec_test.go';
const usageRow = '  usage [run-id]          Explain local retained provider usage\\n';
const exportRow = '  export <run-id> --output <file>  Export a native run trace before cleanup\\n';
const inspectRow = '  inspect <run-id>         Inspect recorded Build evidence\\n';
const helperName = 'exportHelpFixture';
const directCall = 'helpPageErrors(printedHelpPages(), string(chapter), string(handlers))';
const expectedCommands = [
  'kogen intent frob',
  'kogen intent build',
  'kogen intent build a --detach',
  'kogen intent shape a b c',
];

// The intentHelp constant is a plain template literal with only \n escapes.
function intentHelpOf(source) {
  const match = /^const intentHelp = `([^`]*)`;$/m.exec(source);
  assert.ok(match, `${handlersRel} has no single-line "const intentHelp = \`...\`;" declaration`);
  return new Function('return `' + match[1] + '`;')();
}

function commandRows(page) {
  const lines = page.split('\n');
  const start = lines.indexOf('Commands:');
  assert.ok(start >= 0, `help page has no Commands: line:\n${page}`);
  const rows = [];
  for (let i = start + 1; i < lines.length && lines[i] !== ''; i++) rows.push(lines[i]);
  return rows;
}

function occurrences(text, needle) {
  return text.split(needle).length - 1;
}

// Go sources under cli/, without vendored or third-party trees.
function goSources(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'third_party' || entry.name === 'vendor' || entry.name === 'node_modules') continue;
      found.push(...goSources(full));
    } else if (entry.name.endsWith('.go')) found.push(full);
  }
  return found;
}

// The focused child run reports its own failures; keep its text but drop its stack frames so this
// step's AssertionError is the failure that is reported.
function withoutStackFrames(text) {
  return text.split('\n').filter(line => !/^\s+at /.test(line)).join('\n');
}

Given(prefix + 'the shared intent help expectation in the acceptance handlers', function () {
  this.intentHelpSource = fs.readFileSync(path.join(root, handlersRel), 'utf8');
  assert.ok(this.intentHelpSource.includes('const intentHelp = `'), `${handlersRel} must declare intentHelp`);
});

Given(prefix + 'the Go test sources of the cli package', function () {
  this.goSources = goSources(path.join(root, 'cli')).map(file => ({ file: path.relative(root, file), text: fs.readFileSync(file, 'utf8') }));
  assert.ok(this.goSources.some(s => s.file === helpTestRel), `${helpTestRel} must exist`);
});

Then(prefix + 'its command rows are exactly, in order:', function (doc) {
  const actual = commandRows(intentHelpOf(this.intentHelpSource));
  assert.deepEqual(actual, doc.split('\n'), `intentHelp command rows in ${handlersRel}`);
});

Then(prefix + 'the export row appears exactly once, between the usage and inspect rows', function () {
  const source = this.intentHelpSource;
  assert.equal(occurrences(source, exportRow), 1, `${handlersRel} must contain the export row exactly once`);
  assert.equal(occurrences(source, usageRow + exportRow + inspectRow), 1, `${handlersRel} must have the export row directly after the usage row and before the inspect row`);
});

Then(prefix + 'the four intent usage examples of chapter 09 pass against the installed package', { timeout: 115000 }, function () {
  const spec = fs.readFileSync(path.join(root, specRel), 'utf8').split('\n');
  const lineNumbers = [];
  const commands = [];
  spec.forEach((line, i) => {
    const cells = line.split('|').map(c => c.trim());
    if (cells.length >= 5 && /^kogen intent /.test(cells[1]) && cells[3] === 'intent') {
      lineNumbers.push(i + 1);
      commands.push(cells[1]);
    }
  });
  assert.deepEqual(commands, expectedCommands, `${specRel} intent usage example rows`);
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('KOGEN_ACCEPTANCE_')) delete env[key];
  const args = [
    'node_modules/@cucumber/cucumber/bin/cucumber.js', '--strict', '--tags', 'not @live',
    '--require', 'steps/*.js', '--require', 'support/*.js', '--format', 'progress',
    `../../${specRel}:${lineNumbers.join(':')}`,
  ];
  const r = spawnSync(process.execPath, args, { cwd: path.join(root, 'test/acceptance'), encoding: 'utf8', env, timeout: 105000 });
  const out = withoutStackFrames(`${r.stdout || ''}${r.stderr || ''}`);
  assert.equal(r.status, 0, `focused usage examples (${specRel} lines ${lineNumbers.join(', ')}) exited ${r.status}:\n${out}`);
  assert.match(out, /4 scenarios \(4 passed\)/, `focused usage examples did not all pass:\n${out}`);
});

Then(prefix + 'no Go source in the cli package defines or calls exportHelpFixture', function () {
  const offenders = this.goSources.filter(s => s.text.includes(helperName)).map(s => s.file);
  assert.deepEqual(offenders, [], `Go sources under cli/ still mention ${helperName}`);
});

Then(prefix + 'the chapter 09 help-page test passes the canonical handlers text directly', function () {
  const source = this.goSources.find(s => s.file === helpTestRel).text;
  assert.equal(occurrences(source, directCall), 1, `${helpTestRel} must call ${directCall} exactly once`);
  assert.equal(occurrences(source, 'helpPageErrors(printedHelpPages(),'), 1, `${helpTestRel} must have only the one comparison of the printed pages with the canonical handlers text`);
});
