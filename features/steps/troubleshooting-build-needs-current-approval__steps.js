const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, Then } = require('@cucumber/cucumber');

const P = 'troubleshooting-build-needs-current-approval: ';
const root = process.cwd();
const NOT_APPROVED = 'intent/not_approved: <slug> is not approved; review it with kogen intent approve <slug>';
const CHANGED = 'intent/changed_since_approval: <slug> changed after approval and is now <sha8>; review it again with kogen intent approve <slug>';

// Splits the guide into "###" sections with their "##" parent, the lines inside code fences
// and the prose outside them.
function sections(doc) {
  const out = [];
  let parent = '';
  let cur = null;
  let fenced = false;
  for (const line of doc.split('\n')) {
    if (line.startsWith('```')) {
      fenced = !fenced;
      continue;
    }
    if (!fenced && line.startsWith('## ')) {
      parent = line.slice(3).trim();
      cur = null;
      continue;
    }
    if (!fenced && line.startsWith('### ')) {
      cur = { parent, title: line.slice(4).trim(), code: [], prose: [] };
      out.push(cur);
      continue;
    }
    if (cur) (fenced ? cur.code : cur.prose).push(line);
  }
  return out;
}

function guide() {
  return fs.readFileSync(path.join(root, 'docs', 'troubleshooting.md'), 'utf8');
}

function sectionFor(exact) {
  const all = sections(guide());
  const hit = all.filter((s) => s.code.includes(exact));
  assert.equal(hit.length, 1, `docs/troubleshooting.md must hold the exact line in a code block of exactly one subsection: ${exact}`);
  const s = hit[0];
  assert.equal(s.parent, 'Build ids and Intents', `the subsection "${s.title}" must sit under "Build ids and Intents"`);
  const at = all.findIndex((x) => x.title === 'Intent not found');
  assert.ok(at >= 0, 'the "Intent not found" subsection must still exist');
  assert.ok(all.indexOf(s) > at, `the subsection "${s.title}" must come after "Intent not found"`);
  return { ...s, text: s.prose.join('\n'), all: s.prose.concat(s.code).join('\n') };
}

Given(P + 'the troubleshooting guide', function () {
  assert.ok(fs.existsSync(path.join(root, 'docs', 'troubleshooting.md')), 'docs/troubleshooting.md exists');
});

Then(P + 'the not-approved subsection shows the exact refusal line with exit status 5 and the fix', function () {
  const s = sectionFor(NOT_APPROVED);
  assert.match(s.text, /exit(s| status| code)?\s+(with\s+)?(status\s+|code\s+)?5\b/i, `the subsection "${s.title}" must give exit status 5`);
  assert.match(s.text, /never/i, 'the subsection must name "never approved" as a cause');
  assert.ok(s.all.includes('kogen intent approve <slug>'), 'the subsection must name kogen intent approve <slug> as the next command');
});

Then(P + 'the not-approved subsection names a landed Intent as a cause', function () {
  const s = sectionFor(NOT_APPROVED);
  assert.match(s.text, /landed/i, 'the subsection must mention a landed Intent');
  assert.match(s.text, /approval/i, 'the subsection must say what landing removes: the approval');
  assert.match(s.text, /again/i, 'the subsection must say that building a landed Intent again gives the same refusal');
});

Then(P + 'the changed-since-approval subsection shows the exact refusal line with exit status 1 and the advice', function () {
  const s = sectionFor(CHANGED);
  assert.match(s.text, /exit(s| status| code)?\s+(with\s+)?(status\s+|code\s+)?1\b/i, `the subsection "${s.title}" must give exit status 1`);
  assert.doesNotMatch(s.text, /\b5\b/, 'the subsection must not give exit status 5 for this refusal');
  assert.match(s.text, /changed/i, 'the subsection must say that an Intent file changed after approval');
  assert.match(s.text, /no longer match/i, 'the subsection must say that the approval no longer matches');
  assert.match(s.text, /review/i, 'the subsection must tell the user to review');
  assert.match(s.text, /approve\b[\s\S]{0,80}again|again[\s\S]{0,80}approve\b/i, 'the subsection must tell the user to approve again');
  assert.ok(s.all.includes('kogen intent approve <slug>'), 'the subsection must name kogen intent approve <slug> as the next command');
});

let built;
function testBinary() {
  if (built) return built;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'troubleshooting-approval-'));
  const bin = path.join(dir, 'cli.test');
  const r = spawnSync('go', ['test', '-c', '-o', bin, '.'], { cwd: path.join(root, 'cli'), encoding: 'utf8' });
  assert.equal(r.status, 0, `go test -c in cli failed:\n${r.stdout}${r.stderr}`);
  built = { dir, bin };
  return built;
}

// Runs the existing document test from the built cli test binary in a scratch folder whose
// ../docs/troubleshooting.md is the given text.
function runDocumentTest(doc) {
  const { dir, bin } = testBinary();
  const work = fs.mkdtempSync(path.join(dir, 'w-'));
  fs.mkdirSync(path.join(work, 'cli'));
  fs.mkdirSync(path.join(work, 'docs'));
  fs.writeFileSync(path.join(work, 'docs', 'troubleshooting.md'), doc);
  const r = spawnSync(bin, ['-test.run', '^TestProjectAnswersDocumentIsCurrent$', '-test.v'], { cwd: path.join(work, 'cli'), encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function without(doc, token) {
  return doc.split('\n').filter((l) => !l.includes(token)).join('\n');
}

Then(P + 'the document test passes on the guide and fails naming each refusal line when it is removed', { timeout: 115000 }, function () {
  const doc = guide();
  const ok = runDocumentTest(doc);
  assert.equal(ok.status, 0, `TestProjectAnswersDocumentIsCurrent must pass on the current guide:\n${ok.out}`);
  assert.match(ok.out, /--- PASS: TestProjectAnswersDocumentIsCurrent/, `the test must have run:\n${ok.out}`);
  for (const token of ['intent/not_approved', 'intent/changed_since_approval']) {
    const r = runDocumentTest(without(doc, token));
    assert.notEqual(r.status, 0, `TestProjectAnswersDocumentIsCurrent must fail when every line with ${token} is removed from the guide:\n${r.out}`);
    assert.match(r.out, /--- FAIL: TestProjectAnswersDocumentIsCurrent/, `the failure must come from TestProjectAnswersDocumentIsCurrent:\n${r.out}`);
    assert.ok(r.out.includes(`missing ${token}`), `the failure must name the missing ${token} text:\n${r.out}`);
  }
});
