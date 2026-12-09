'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Given, Then } = require('@cucumber/cucumber');

const prefix = 'troubleshooting-intent-exists: ';
const root = path.resolve(__dirname, '../..');

// Heading lines of the guide as { level, title, index }, ignoring lines inside fenced blocks.
function headings(lines) {
  const out = [];
  let fence = false;
  lines.forEach((l, index) => {
    if (l.startsWith('```')) fence = !fence;
    else if (!fence) {
      const m = /^(#{1,6}) (.*)$/.exec(l);
      if (m) out.push({ level: m[1].length, title: m[2], index });
    }
  });
  return out;
}

// Returns the lines of the subsection headed "### <title>" up to the next heading of any level.
function subsection(guide, title) {
  const lines = guide.split('\n');
  const hs = headings(lines);
  const i = hs.findIndex((h) => h.level === 3 && h.title === title);
  assert.ok(i >= 0, `docs/troubleshooting.md has no subsection headed "### ${title}"; headings: ${hs.map((h) => h.title).join(' | ')}`);
  const end = i + 1 < hs.length ? hs[i + 1].index : lines.length;
  return lines.slice(hs[i].index + 1, end);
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
  return out.join('\n').replace(/\s+/g, ' ').trim();
}

function sentences(text) {
  return text.split(/(?<=[.!?])\s+/).filter((s) => s.length > 0);
}

function proseOf(world, title) {
  return prose(subsection(world.tieGuide, title));
}

Given(prefix + 'the troubleshooting guide is read', function () {
  this.tieGuide = fs.readFileSync(path.join(root, 'docs', 'troubleshooting.md'), 'utf8');
});

Then(prefix + 'the line {string} is held in a fenced block of exactly one subsection, which is titled {string}', function (line, title) {
  const lines = this.tieGuide.split('\n');
  const hs = headings(lines).filter((h) => h.level === 3);
  const holders = hs.filter((h, i) => {
    const end = i + 1 < hs.length ? hs[i + 1].index : lines.length;
    return blocks(lines.slice(h.index + 1, end)).some((b) => b.lines.includes(line));
  });
  assert.equal(holders.length, 1, `${holders.length} subsections hold the line ${line} in a fenced block: ${holders.map((h) => h.title).join(' | ')}`);
  assert.equal(holders[0].title, title, `the line ${line} is held by "${holders[0].title}", not "${title}"`);
});

Then(prefix + 'the subsection {string} is a child of {string} and comes directly after {string} and before {string}', function (title, parent, after, before) {
  const hs = headings(this.tieGuide.split('\n'));
  const i = hs.findIndex((h) => h.level === 3 && h.title === title);
  assert.ok(i >= 0, `no subsection headed "### ${title}"; headings: ${hs.map((h) => h.title).join(' | ')}`);
  let p = i - 1;
  while (p >= 0 && hs[p].level > 2) p--;
  assert.ok(p >= 0 && hs[p].level === 2, `"${title}" has no parent heading`);
  assert.equal(hs[p].title, parent, `the parent heading of "${title}" is "${hs[p].title}", not "${parent}"`);
  assert.equal(hs[i - 1] && hs[i - 1].title, after, `the heading before "${title}" is "${hs[i - 1] && hs[i - 1].title}", not "${after}"`);
  assert.equal(hs[i + 1] && hs[i + 1].title, before, `the heading after "${title}" is "${hs[i + 1] && hs[i + 1].title}", not "${before}"`);
});

Then(prefix + 'the prose of {string} names exit status {int} and no other exit status', function (title, status) {
  const all = [...proseOf(this, title).matchAll(/exit status (\d+)/g)].map((m) => m[1]);
  assert.ok(all.length > 0, `the prose of "${title}" does not say "exit status ${status}"`);
  assert.deepEqual([...new Set(all)], [String(status)], `exit statuses named: ${all.join(', ')}`);
});

Then(prefix + 'the prose of {string} says the refusal costs no model time', function (title) {
  assert.ok(proseOf(this, title).includes('costs no model time'), `the prose of "${title}" lacks "costs no model time"`);
});

Then(prefix + 'the prose of {string} says to edit the Intent files and run {string}', function (title, command) {
  const hit = sentences(proseOf(this, title)).filter((s) => s.includes('`' + command + '`'));
  assert.ok(hit.length > 0, `the prose of "${title}" does not name the command \`${command}\``);
  assert.ok(hit.some((s) => /\bedit\b/i.test(s)), `no sentence naming \`${command}\` tells the reader to edit the Intent files: ${hit.join(' ')}`);
});

Then(prefix + 'the prose of {string} says to delete the folder {string} and shape again', function (title, folder) {
  const hit = sentences(proseOf(this, title)).filter((s) => /\bdelete\b/i.test(s) && s.includes('`' + folder + '`'));
  assert.ok(hit.length > 0, `no sentence of "${title}" tells the reader to delete the folder \`${folder}\``);
  assert.ok(hit.some((s) => /shape again/i.test(s)), `the delete advice does not say to shape again: ${hit.join(' ')}`);
});

Then(prefix + 'the prose of {string} says pending shaping questions are answered with {string} and are not refused with this message', function (title, command) {
  const hit = sentences(proseOf(this, title)).filter((s) => /pending shaping questions/i.test(s));
  assert.ok(hit.length > 0, `the prose of "${title}" does not mention pending shaping questions`);
  assert.ok(hit.some((s) => s.includes('`' + command + '`') && /not refused/i.test(s)), `no sentence says pending shaping questions are answered with \`${command}\` and are not refused: ${hit.join(' ')}`);
});

Then(prefix + 'the prose of {string} does not tell a reader with pending shaping questions to delete a folder', function (title) {
  const hit = sentences(proseOf(this, title)).filter((s) => /pending/i.test(s) && /\bdelete\b|\bremove\b/i.test(s));
  assert.deepEqual(hit, [], `a sentence about pending questions tells the reader to delete: ${hit.join(' ')}`);
});
