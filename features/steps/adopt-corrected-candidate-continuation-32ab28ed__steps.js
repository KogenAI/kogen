'use strict';
// ADOPT-CORRECTED-CANDIDATE-CONTINUATION acceptance: an independent installed-CLI harness. The packaged `kogen`
// (go_driver_support.js installs the release archive) runs in a disposable Git repository against the scripted local
// provider; no real provider, account or credential is used.
//
// Fixture: an approved Intent whose one scenario needs app.txt to read "candidate". A scripted builder edits app.txt to
// "started" and then answers without a tool call, so the Build stops as no_progress with the edit left in place.
// The caller then edits app.txt to "candidate" (the corrected tree), finds the correction command on the `kogen intent`
// help page (the one command listed with `<build-id> [<...sha256>]`) and runs it twice:
//   kogen intent <command> <build-id>                (observe: structured plan + full SHA-256 digest)
//   kogen intent <command> <build-id> <plan-sha256>  (execute that exact plan)
// (the existing CLI has no `kogen help intent`: the group page is `kogen intent`, a command page is `kogen intent <command> --help`).
//
// Cleanup: every flow allocates its suite and case through withStopped, whose finally closes the case and the suite on
// every path from allocation onward; an AfterAll drains anything left so no localhost listener keeps Node alive.
//
// Run directly, `node features/steps/adopt-corrected-candidate-continuation-32ab28ed__steps.js --control good|bad`
// qualifies the observers below: known-good observations are accepted (exit 0), known-bad ones rejected (exit 1).

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SLUG = 'candidate-app';
const DIR = `.kogen/intents/${SLUG}`;
const STEPS = 'features/steps/candidate_app_steps.js';
const REVIEW_OK = { verdict: 'approve', findings: [] };
const HEX64 = /(?<![0-9A-Za-z])[0-9a-f]{64}(?![0-9A-Za-z])/g;
const COMMAND_LINE = /^\s+([a-z][a-z0-9-]*)\s+<build-id>\s+\[<[^>\]]*sha256[^>\]]*>\]/gm;

// ------------------------------------------------------------------ observers (pure; qualified by the controls)

// The correction command is the one command the `kogen intent` page lists with `<build-id> [<...sha256>]`.
function commandOf(helpOut) {
  const names = [...new Set([...helpOut.matchAll(COMMAND_LINE)].map(m => m[1]))];
  assert.equal(names.length, 1, `kogen intent must list exactly one command taking <build-id> [<...sha256>], found ${names.length}:\n${helpOut}`);
  return names[0];
}
function bounds(out) {
  const start = out.indexOf('{'), end = out.lastIndexOf('}');
  assert.ok(start >= 0 && end > start, `no JSON plan on the output:\n${out}`);
  return [start, end];
}
function planOf(out) { const [start, end] = bounds(out); return JSON.parse(out.slice(start, end + 1)); }
// The digest is the one full lowercase 64-hex token printed outside the plan object (the plan may carry other hashes).
function digestOf(out) {
  const [start, end] = bounds(out);
  const found = [...new Set(`${out.slice(0, start)}\n${out.slice(end + 1)}`.match(HEX64) || [])];
  assert.equal(found.length, 1, `expected exactly one full lowercase SHA-256 digest outside the plan object, found ${found.length}:\n${out}`);
  return found[0];
}
function checkPrepared(o) {
  const p0 = o.prepare;
  assert.ok(o.command, 'no correction command was resolved');
  assert.equal(p0.code, 0, `kogen intent ${o.command} ${o.id} exited ${p0.code}:\n${p0.out}`);
  assert.doesNotMatch(p0.out, /unknown command/, `the command is not implemented:\n${p0.out}`);
  const p = planOf(p0.out);
  assert.ok(JSON.stringify(p).includes(o.id), `the plan does not name Build ${o.id}: ${JSON.stringify(p)}`);
  assert.ok(JSON.stringify(p).includes(SLUG), `the plan does not name Intent ${SLUG}: ${JSON.stringify(p)}`);
  assert.ok(JSON.stringify(p).includes('app.txt'), `the plan does not name the changed path app.txt: ${JSON.stringify(p)}`);
  const digest = digestOf(p0.out);
  assert.equal(p0.again.code, 0, `kogen intent ${o.command} ${o.id} --project exited ${p0.again.code}:\n${p0.again.out}`);
  assert.equal(digestOf(p0.again.out), digest, 'repeating the prepare did not print the same digest');
  assert.equal(p0.help.intent.code, 0, `kogen intent exited ${p0.help.intent.code}:\n${p0.help.intent.out}`);
  assert.ok(p0.help.intent.out.includes(o.command), `kogen intent does not list ${o.command}:\n${p0.help.intent.out}`);
  assert.equal(p0.help.leaf.code, 0, `kogen intent ${o.command} --help exited ${p0.help.leaf.code}:\n${p0.help.leaf.out}`);
  assert.ok(p0.help.leaf.out.includes(o.command), `kogen intent ${o.command} --help does not name the command:\n${p0.help.leaf.out}`);
  assert.equal(p0.requests, 0, `preparing sent ${p0.requests} provider requests`);
  assert.deepEqual(p0.runsAfter, p0.runsBefore, `preparing changed the Build runs: ${p0.runsBefore} -> ${p0.runsAfter}`);
  assert.equal(p0.headAfter, o.start, 'preparing moved HEAD');
  assert.equal(p0.appAfter, 'candidate\n', `preparing changed app.txt to ${JSON.stringify(p0.appAfter)}`);
  assert.equal(p0.statusAfter, p0.statusBefore, 'preparing changed the checkout status');
}
// The commit holds the whole final diff against the start HEAD: app.txt plus the fixture Intent package and its Acceptance files.
const allowedPath = p => p === 'app.txt' || p === STEPS || p.startsWith(`${DIR}/`);
function checkExecuted(o) {
  const e = o.execute;
  assert.equal(e.code, 0, `kogen intent ${o.command} ${o.id} <digest> exited ${e.code}:\n${e.out}`);
  assert.ok(e.out.includes(`landed ${SLUG} ${e.head.slice(0, 8)} (Build ${e.childId})`), `the output does not report the landed commit and new Build:\n${e.out}`);
  assert.ok(e.childId && e.childId !== o.id, `the correction ran as ${e.childId}, not as a new run`);
  assert.equal(e.commits, 1, `the correction added ${e.commits} commits`);
  assert.equal(e.parentOfHead, o.start, 'the new commit is not on the start HEAD');
  assert.ok(e.commitPaths.includes('app.txt'), `the new commit does not change app.txt: ${JSON.stringify(e.commitPaths)}`);
  assert.deepEqual(e.commitPaths.filter(p => !allowedPath(p)), [], `the new commit changed paths beyond app.txt and the fixture Intent: ${JSON.stringify(e.commitPaths)}`);
  assert.equal(e.appInCommit, 'candidate\n', `app.txt in the new commit is ${JSON.stringify(e.appInCommit)}`);
  assert.equal(e.builderRequests, 0, `the correction asked the builder ${e.builderRequests} times`);
  assert.ok(e.reviewRequests >= 1, 'no fresh independent review request was sent');
  assert.equal(e.child.outcome, 'landed', `the new run's outcome is ${e.child.outcome}`);
  assert.ok(e.checkRuns >= 1, 'the original acceptance did not run again on the corrected tree');
  assert.ok(e.childText.includes(o.id), `the new run's records do not name the original Build ${o.id}`);
  assert.equal(e.parentCheckpointSame, true, 'the original checkpoint changed');
  assert.equal(e.parentResultSame, true, 'the original result changed');
  assert.equal(o.parentOutcome, 'no_progress', `the original outcome is ${o.parentOutcome}`);
}
function checkRefused(o, kind, exit) {
  if (exit === 'nonzero') assert.ok(Number.isInteger(o.code) && o.code !== 0, `the ${o.mode} attempt exited ${o.code}, expected a nonzero exit:\n${o.out}`);
  else assert.equal(o.code, Number(exit), `the ${o.mode} attempt exited ${o.code}, expected ${exit}:\n${o.out}`);
  assert.doesNotMatch(o.out, /unknown command/, `the ${o.mode} attempt hit the baseline unknown-command error, not the correction command:\n${o.out}`);
  if (kind === 'usage') assert.match(o.out, /sha-?256|digest/i, `the ${o.mode} usage refusal does not name the digest:\n${o.out}`);
  else assert.match(o.out, /^kogen: /m, `the ${o.mode} output is not a structured kogen refusal:\n${o.out}`);
  assert.equal(o.requests, 0, `the ${o.mode} attempt sent ${o.requests} provider requests`);
  assert.deepEqual(o.runsAfter, o.runsBefore, `the ${o.mode} attempt changed the Build runs`);
  assert.equal(o.headAfter, o.start, `the ${o.mode} attempt moved HEAD`);
  assert.equal(o.appAfter, o.appBefore, `the ${o.mode} attempt changed app.txt`);
  assert.equal(o.parentSame, true, `the ${o.mode} attempt changed the original run`);
}
function checkResumed(o) {
  assert.equal(o.code, 0, `kogen intent resume ${o.id} exited ${o.code}:\n${o.out}`);
  assert.ok(o.out.includes(`resuming Build ${o.id} as ${o.childId} (root ${o.id})`), `the output does not name the resumed Build:\n${o.out}`);
  assert.ok(o.out.includes(`landed ${SLUG} ${o.head.slice(0, 8)} (Build ${o.childId})`), `the output does not report the landed commit:\n${o.out}`);
  assert.equal(o.commits, 1, `the resume added ${o.commits} commits`);
  assert.equal(o.appInCommit, 'candidate\n', `app.txt in the resumed commit is ${JSON.stringify(o.appInCommit)}`);
  assert.ok(o.builderRequests >= 1, 'the resume did not ask the builder again');
}
function checkResumeRefused(o) {
  assert.equal(o.code, 1, `kogen intent resume ${o.id} on a changed tree exited ${o.code}:\n${o.out}`);
  assert.match(o.out, /candidate\/resume_/, `the refusal is not a resume refusal:\n${o.out}`);
  assert.equal(o.requests, 0, `the refused resume sent ${o.requests} provider requests`);
  assert.equal(o.headAfter, o.start, 'the refused resume moved HEAD');
  assert.deepEqual(o.runsAfter, o.runsBefore, 'the refused resume started a run');
  assert.equal(o.appAfter, 'changed\n', `the refused resume changed app.txt to ${JSON.stringify(o.appAfter)}`);
}
// Cleanup observers: a failing setup must still close the case (when allocated) and the suite, and rethrow.
function checkCleanup(o) {
  assert.ok(o.error && /^boom/.test(o.error), `the helper did not rethrow the setup failure: ${o.error}`);
  assert.ok(o.log.includes('suite-'), `the suite was not cleaned: ${o.log}`);
  if (o.log.includes('case+')) assert.ok(o.log.includes('case-'), `the allocated case was not cleaned: ${o.log}`);
  assert.ok(o.log.lastIndexOf('suite-') > o.log.indexOf('case-'), `the suite was cleaned before the case was attempted: ${o.log}`);
}
function checkDrained(o) {
  assert.deepEqual(o.log, ['case-', 'suite-'], `the leftover was not drained: ${o.log}`);
  assert.equal(o.left, 0, `${o.left} leftovers remain registered`);
}

// ------------------------------------------------------------------ the installed flows

const cache = new Map();
const live = new Set();
const read = file => (fs.existsSync(file) ? fs.readFileSync(file) : null);
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const support = () => require('./go_driver_support.js');

async function drainLeftovers(H) {
  for (const r of [...live]) {
    live.delete(r);
    try { await H.cleanupCase(r.c); } catch {}
    try { H.cleanupSuite(r.suite); } catch {}
  }
}

// Allocates the suite and the case, runs the body and always closes both, also when the setup or the body throws.
async function withStopped(body, H = support()) {
  const suite = await H.setupSuite();
  const res = { suite, c: undefined };
  live.add(res);
  try {
    res.c = await H.project(suite, [], { stagedIntent: false });
    return await body(await prepareStopped(H, res.c));
  } finally {
    try { await H.cleanupCase(res.c); } finally { H.cleanupSuite(suite); live.delete(res); }
  }
}

async function prepareStopped(H, c) {
  const f = H.fn;
  const put = (p, text) => { const file = path.join(c.repo, p); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  await H.git(c, ['add', '-A']); await H.git(c, ['commit', '-qm', 'Commit the fixture project']);
  put(`${DIR}/intent.md`, `# Change the fixture app\n\nSlug: ${SLUG}\nModel: not applicable — the fixture has no state\nAcceptance:\n- ${DIR}/acceptance.feature\n- ${STEPS}\n\nChange app.txt to candidate.\n\n## Decisions\n- Use candidate. (source: request)\n\n## Source comparison\n- addressed: app.txt is candidate; source request; contract Tests and acceptance.feature.\n\n## Tests\n- app.txt is candidate: the acceptance scenario (scenario)\n\n## Feasibility\n- none\n`);
  put(`${DIR}/acceptance.feature`, 'Feature: Fixture app\n  Scenario: The candidate app\n    Then the fixture app is "candidate"\n');
  const trace = path.join(c.root, 'trace'); fs.writeFileSync(trace, '');
  put(STEPS, "const { Then } = require('@cucumber/cucumber'); const fs = require('node:fs'); const assert = require('node:assert/strict');\nThen('the fixture app is {string}', expected => { const app = fs.readFileSync('app.txt', 'utf8').trim(); if (process.env.ACCC_TRACE) fs.appendFileSync(process.env.ACCC_TRACE, 'acceptance|' + app + '\\n'); assert.equal(app, expected); });\n");
  await H.approve(c, SLUG);
  const start = await H.git(c, ['rev-parse', 'HEAD']);
  const opts = { env: { ACCC_TRACE: trace }, timeout: 8 * H.MIN };
  c.server.setScript([f('write_file', { path: 'app.txt', content: 'started\n' }), f('finish', { summary: 'first round' }),
    { text: 'The round is complete.' }, { text: 'I made no correction.' }, { text: 'Still nothing to add.' }, { text: 'Nothing more.' }, { text: 'Done.' }]);
  const stop = await H.runKogen(c, ['intent', 'build', SLUG], opts);
  const dirs = H.runDirs(c);
  assert.equal(dirs.length, 1, `the ${SLUG} Build made ${dirs.length} runs:\n${stop.out}`);
  const id = path.basename(dirs[0]);
  const result = JSON.parse(read(path.join(dirs[0], 'result.json')).toString());
  assert.equal(result.outcome, 'no_progress', `the fixture Build ended as ${result.outcome}, not no_progress:\n${stop.out}`);
  const parentFiles = () => ({ checkpoint: read(path.join(dirs[0], 'checkpoint.json')), result: read(path.join(dirs[0], 'result.json')) });
  const parent = parentFiles();
  const parentSame = () => { const now = parentFiles(); return Buffer.compare(now.checkpoint, parent.checkpoint) === 0 && Buffer.compare(now.result, parent.result) === 0; };
  const runs = () => H.runDirs(c).map(d => path.basename(d));
  const app = () => (read(path.join(c.repo, 'app.txt')) || '').toString();
  const status = () => H.git(c, ['status', '--porcelain', '--untracked-files=all']);
  const requestsSince = n => c.server.providerRequests().slice(n);
  return { H, f, c, start, id, opts, parentOutcome: result.outcome, parentSame, runs, app, status, requestsSince, trace };
}

// Runs only inside a correction flow, after the stopped-Build setup succeeded and inside withStopped's try/finally.
async function resolveCommand(S) {
  const r = await S.H.runKogen(S.c, ['intent'], S.opts);
  assert.equal(r.code, 0, `kogen intent exited ${r.code}:\n${r.out}`);
  return { help: r, command: commandOf(r.out) };
}

async function executeFlow() {
  return withStopped(async S => {
    const { H, c } = S;
    fs.writeFileSync(path.join(c.repo, 'app.txt'), 'candidate\n');
    const runsBefore = S.runs(), statusBefore = await S.status(), n0 = c.server.providerRequests().length;
    const { help: helpIntent, command } = await resolveCommand(S);
    const prep = await H.runKogen(c, ['intent', command, S.id], S.opts);
    const again = await H.runKogen(c, ['intent', command, S.id, '--project', c.repo], { ...S.opts, cd: c.root });
    const help = { intent: helpIntent, leaf: await H.runKogen(c, ['intent', command, '--help'], S.opts) };
    const prepare = { code: prep.code, out: prep.out, again, help, requests: S.requestsSince(n0).length, runsBefore, runsAfter: S.runs(), headAfter: await H.git(c, ['rev-parse', 'HEAD']), appAfter: S.app(), statusBefore, statusAfter: await S.status() };
    let digest = '';
    try { if (prep.code === 0) digest = digestOf(prep.out); } catch {}
    const traceBefore = fs.readFileSync(S.trace, 'utf8').split('\n').filter(Boolean).length;
    const n1 = c.server.providerRequests().length;
    c.server.setScript([S.f('submit_review', REVIEW_OK)]);
    const r = digest ? await H.runKogen(c, ['intent', command, S.id, digest], S.opts) : { code: -1, out: `no digest to execute with; prepare exited ${prep.code}:\n${prep.out}` };
    const reqs = S.requestsSince(n1);
    const reviewRequests = reqs.filter(q => JSON.stringify([q.json.instructions || '', ...(q.json.input || [])]).includes('You review code')).length;
    const childId = S.runs().find(x => x !== S.id) || '';
    const childDir = childId ? path.join(c.repo, '.kogen/local/runs', childId) : '';
    const child = childId ? JSON.parse((read(path.join(childDir, 'result.json')) || '{}').toString()) : {};
    const head = await H.git(c, ['rev-parse', 'HEAD']);
    const names = (await H.git(c, ['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'])).split('\n').filter(Boolean);
    return {
      id: S.id, start: S.start, parentOutcome: S.parentOutcome, command, prepare,
      execute: {
        code: r.code, out: r.out, childId, head, child,
        commits: Number(await H.git(c, ['rev-list', '--count', `${S.start}..HEAD`])),
        parentOfHead: await H.git(c, ['rev-parse', 'HEAD^']), commitPaths: names,
        appInCommit: await H.gitBang(c, ['show', 'HEAD:app.txt']),
        builderRequests: reqs.length - reviewRequests, reviewRequests,
        checkRuns: fs.readFileSync(S.trace, 'utf8').split('\n').filter(Boolean).length - traceBefore,
        childText: childId ? fs.readdirSync(childDir).filter(n => fs.statSync(path.join(childDir, n)).isFile()).map(n => read(path.join(childDir, n)).toString()).join('\n') : '',
        parentCheckpointSame: S.parentSame(), parentResultSame: S.parentSame(),
      },
    };
  });
}

async function refuseFlow(mode) {
  return withStopped(async S => {
    const { H, c } = S;
    fs.writeFileSync(path.join(c.repo, 'app.txt'), 'candidate\n');
    const { command } = await resolveCommand(S);
    const prep = await H.runKogen(c, ['intent', command, S.id], S.opts);
    assert.equal(prep.code, 0, `kogen intent ${command} ${S.id} exited ${prep.code}:\n${prep.out}`);
    const digest = digestOf(prep.out);
    let given = digest;
    if (mode === 'malformed-digest') given = digest.slice(0, 63);
    else if (mode === 'wrong-digest') given = sha('not the prepared plan');
    else if (mode === 'substituted-tree') fs.writeFileSync(path.join(c.repo, 'app.txt'), 'substituted\n');
    else if (mode === 'changed-protected') fs.appendFileSync(path.join(c.repo, `${DIR}/acceptance.feature`), '\n# changed after the plan\n');
    else throw new Error(`unknown case ${mode}`);
    if (['malformed-digest', 'wrong-digest'].includes(mode)) assert.notEqual(given, digest, 'the fixture did not alter the digest');
    const runsBefore = S.runs(), appBefore = S.app(), n0 = c.server.providerRequests().length;
    c.server.setScript([S.f('submit_review', REVIEW_OK)]);
    const r = await H.runKogen(c, ['intent', command, S.id, given], S.opts);
    return { mode, code: r.code, out: r.out, requests: S.requestsSince(n0).length, runsBefore, runsAfter: S.runs(), start: S.start, headAfter: await H.git(c, ['rev-parse', 'HEAD']), appBefore, appAfter: S.app(), parentSame: S.parentSame() };
  });
}

async function resumeFlow(mode) {
  return withStopped(async S => {
    const { H, c } = S;
    if (mode === 'changed-tree') fs.writeFileSync(path.join(c.repo, 'app.txt'), 'changed\n');
    const runsBefore = S.runs(), n0 = c.server.providerRequests().length;
    c.server.setScript([S.f('write_file', { path: 'app.txt', content: 'candidate\n' }), S.f('finish', { summary: 'candidate ready' }), S.f('submit_review', REVIEW_OK)]);
    const r = await H.runKogen(c, ['intent', 'resume', S.id], S.opts);
    const reqs = S.requestsSince(n0);
    const reviews = reqs.filter(q => JSON.stringify([q.json.instructions || '', ...(q.json.input || [])]).includes('You review code')).length;
    const o = { mode, id: S.id, start: S.start, code: r.code, out: r.out, requests: reqs.length, runsBefore, runsAfter: S.runs(), headAfter: await H.git(c, ['rev-parse', 'HEAD']), appAfter: S.app(), builderRequests: reqs.length - reviews };
    o.childId = S.runs().find(x => x !== S.id) || '';
    o.head = o.headAfter;
    o.commits = Number(await H.git(c, ['rev-list', '--count', `${S.start}..HEAD`]));
    o.appInCommit = o.commits ? await H.gitBang(c, ['show', 'HEAD:app.txt']) : '';
    return o;
  });
}

const once = (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); };

// ------------------------------------------------------------------ controls

async function observeStopped(opts) {
  const log = [];
  const H = {
    async setupSuite() { log.push('suite+'); return { root: 'S' }; },
    async project() { if (opts.projectFails) throw new Error('boom: project'); log.push('case+'); return { root: 'C', repo: 'C' }; },
    async git() { throw new Error('boom: git add'); },
    async cleanupCase(c) { log.push('case-'); if (opts.cleanupFails) throw new Error('boom: cleanup'); },
    cleanupSuite() { log.push('suite-'); },
    fn: () => ({}),
  };
  let error = null;
  try { await withStopped(async () => { throw new Error('the body must not run'); }, H); } catch (e) { error = e.message; }
  return { log, error };
}
async function observeDrain() {
  const log = [];
  const H = { async cleanupCase() { log.push('case-'); }, cleanupSuite() { log.push('suite-'); } };
  live.add({ suite: { root: 'S' }, c: { root: 'C' } });
  await drainLeftovers(H);
  return { log, left: live.size };
}

function controlObservations() {
  const digest = 'a1'.repeat(32);
  const command = 'apply-correction';
  const plan = { build_id: 'b1', slug: SLUG, root: '/r', start: 's', contract_hash: 'c'.repeat(64), saved_candidate_tree: 'd'.repeat(40), corrected_tree: 'e'.repeat(40), changed_paths: ['app.txt'] };
  const printed = `${JSON.stringify(plan, null, 2)}\nplan sha256: ${digest}\n`;
  const head = 'f'.repeat(40);
  const helpOut = `Usage: kogen intent <command> <slug> [arguments] [options]\n\nCommands:\n  build <slug>              Build the Intent\n  recover <build-id> --output <directory>  Preserve a blocker\n  resume <build-id>         Continue a stopped Build\n  ${command} <build-id> [<plan-sha256>]  Observe or execute a correction\n  refine <slug> <sha256> <file|->  Correct existing files\n`;
  const help = { intent: { code: 0, out: helpOut }, leaf: { code: 0, out: `Usage: kogen intent ${command} <build-id> [<plan-sha256>] [--project DIR]\n` } };
  const execute = {
    id: 'b1', start: 's', parentOutcome: 'no_progress', command,
    prepare: { code: 0, out: printed, again: { code: 0, out: printed }, help, requests: 0, runsBefore: ['b1'], runsAfter: ['b1'], headAfter: 's', appAfter: 'candidate\n', statusBefore: ' M app.txt', statusAfter: ' M app.txt' },
    execute: { code: 0, out: `landed ${SLUG} ${head.slice(0, 8)} (Build b2)\n`, childId: 'b2', head, child: { outcome: 'landed' }, commits: 1, parentOfHead: 's', commitPaths: ['app.txt', `${DIR}/intent.md`, `${DIR}/acceptance.feature`, STEPS], appInCommit: 'candidate\n', builderRequests: 0, reviewRequests: 1, checkRuns: 1, childText: 'resumed_from b1', parentCheckpointSame: true, parentResultSame: true },
  };
  const base = { requests: 0, runsBefore: ['b1'], runsAfter: ['b1'], start: 's', headAfter: 's', appBefore: 'candidate\n', appAfter: 'candidate\n', parentSame: true };
  const refused = { ...base, mode: 'substituted-tree', code: 1, out: 'kogen: candidate/resume_refused: Build b1: correction plan changed\n' };
  const usage = { ...base, mode: 'malformed-digest', code: 2, out: `kogen intent: ${command}: <plan-sha256> must be 64 lowercase hex characters\n` };
  const resumed = { id: 'b1', code: 0, out: `resuming Build b1 as b2 (root b1)\nlanded ${SLUG} ${head.slice(0, 8)} (Build b2)\n`, childId: 'b2', head, commits: 1, appInCommit: 'candidate\n', builderRequests: 2 };
  const resumeRefused = { id: 'b1', start: 's', code: 1, out: 'kogen: candidate/resume_refused: changed tree\n', requests: 0, headAfter: 's', runsBefore: ['b1'], runsAfter: ['b1'], appAfter: 'changed\n' };
  return { execute, refused, usage, resumed, resumeRefused, printed, digest, command, helpOut };
}
async function control(kind) {
  const { execute, refused, usage, resumed, resumeRefused, printed, digest, command, helpOut } = controlObservations();
  assert.equal(digestOf(printed), digest);
  assert.equal(commandOf(helpOut), command);
  const cleanups = [await observeStopped({}), await observeStopped({ projectFails: true }), await observeStopped({ cleanupFails: true })];
  const drained = await observeDrain();
  checkPrepared(execute); checkExecuted(execute); checkRefused(refused, 'refusal', 'nonzero'); checkRefused(refused, 'refusal', '1'); checkRefused(usage, 'usage', '2');
  checkResumed(resumed); checkResumeRefused(resumeRefused); cleanups.forEach(checkCleanup); checkDrained(drained);
  if (kind === 'good') return 'accepted';
  const bad = (check, base, change, ...rest) => { const o = structuredClone(base); change(o); assert.throws(() => check(o, ...rest), `accepted a known-bad observation: ${change}`); };
  const baselineHelp = 'Usage: kogen intent <command> <slug> [arguments] [options]\n\nCommands:\n  build <slug>              Build\n  recover <build-id> --output <directory>  Preserve\n  resume <build-id>         Continue\n  refine <slug> <sha256> <file|->  Correct\n';
  assert.throws(() => commandOf(baselineHelp), 'accepted the baseline help without the correction command');
  assert.throws(() => commandOf(`${helpOut}  another <build-id> [<sha256>]  Duplicate\n`), 'accepted two correction commands');
  assert.throws(() => commandOf(''), 'accepted empty help');
  bad(checkPrepared, execute, o => { o.command = ''; });
  bad(checkPrepared, execute, o => { o.prepare.requests = 1; });
  bad(checkPrepared, execute, o => { o.prepare.runsAfter = ['b1', 'b2']; });
  bad(checkPrepared, execute, o => { o.prepare.headAfter = 'x'; });
  bad(checkPrepared, execute, o => { o.prepare.appAfter = 'baseline\n'; });
  bad(checkPrepared, execute, o => { o.prepare.statusAfter = ''; });
  bad(checkPrepared, execute, o => { o.prepare.code = 1; });
  bad(checkPrepared, execute, o => { o.prepare.out = `kogen intent: unknown command '${command}'\n`; o.prepare.code = 0; });
  bad(checkPrepared, execute, o => { o.prepare.out = o.prepare.out.replace('"app.txt"', '"other.txt"'); });
  bad(checkPrepared, execute, o => { o.prepare.out = o.prepare.out.replaceAll('b1', 'zz'); });
  bad(checkPrepared, execute, o => { o.prepare.out = o.prepare.out.replace(/plan sha256: .*\n/, ''); });
  bad(checkPrepared, execute, o => { o.prepare.out = o.prepare.out.replace(digest, digest.toUpperCase()); });
  bad(checkPrepared, execute, o => { o.prepare.out = o.prepare.out.replace(digest, digest.slice(1)); });
  bad(checkPrepared, execute, o => { o.prepare.out += `again ${'b2'.repeat(32)}\n`; });
  bad(checkPrepared, execute, o => { o.prepare.again.out = o.prepare.out.replace(digest, 'b2'.repeat(32)); });
  bad(checkPrepared, execute, o => { o.prepare.again.code = 1; });
  bad(checkPrepared, execute, o => { o.prepare.help.intent.out = '  resume <build-id>\n'; });
  bad(checkPrepared, execute, o => { o.prepare.help.leaf.code = 2; });
  bad(checkPrepared, execute, o => { o.prepare.help.leaf.out = 'unknown help topic\n'; });
  bad(checkExecuted, execute, o => { o.execute.code = 1; });
  bad(checkExecuted, execute, o => { o.execute.code = -1; o.execute.out = 'no digest\n'; });
  bad(checkExecuted, execute, o => { o.execute.commits = 2; });
  bad(checkExecuted, execute, o => { o.execute.commits = 0; });
  bad(checkExecuted, execute, o => { o.execute.reviewRequests = 0; });
  bad(checkExecuted, execute, o => { o.execute.builderRequests = 1; });
  bad(checkExecuted, execute, o => { o.execute.checkRuns = 0; });
  bad(checkExecuted, execute, o => { o.execute.commitPaths = ['app.txt', 'x']; });
  bad(checkExecuted, execute, o => { o.execute.commitPaths = ['app.txt', '.kogen/local/runs/b2/result.json']; });
  bad(checkExecuted, execute, o => { o.execute.commitPaths = [`${DIR}/intent.md`, STEPS]; });
  bad(checkExecuted, execute, o => { o.execute.appInCommit = 'started\n'; });
  bad(checkExecuted, execute, o => { o.execute.childText = 'nothing'; });
  bad(checkExecuted, execute, o => { o.execute.parentCheckpointSame = false; });
  bad(checkExecuted, execute, o => { o.execute.parentResultSame = false; });
  bad(checkExecuted, execute, o => { o.execute.childId = 'b1'; });
  bad(checkExecuted, execute, o => { o.execute.parentOfHead = 'other'; });
  bad(checkExecuted, execute, o => { o.parentOutcome = 'landed'; });
  const unknown = `kogen intent: unknown command '${command}'\n`;
  bad(checkRefused, refused, o => { o.code = 0; }, 'refusal', 'nonzero');
  bad(checkRefused, refused, o => { o.code = 2; }, 'refusal', '1');
  bad(checkRefused, refused, o => { o.code = 2; o.out = unknown; }, 'refusal', 'nonzero');
  bad(checkRefused, refused, o => { o.requests = 1; }, 'refusal', 'nonzero');
  bad(checkRefused, refused, o => { o.runsAfter = ['b1', 'b2']; }, 'refusal', 'nonzero');
  bad(checkRefused, refused, o => { o.headAfter = 'x'; }, 'refusal', 'nonzero');
  bad(checkRefused, refused, o => { o.appAfter = 'x'; }, 'refusal', 'nonzero');
  bad(checkRefused, refused, o => { o.parentSame = false; }, 'refusal', 'nonzero');
  bad(checkRefused, refused, o => { o.out = 'something failed\n'; }, 'refusal', 'nonzero');
  bad(checkRefused, usage, o => { o.code = 0; }, 'usage', '2');
  bad(checkRefused, usage, o => { o.code = 1; }, 'usage', '2');
  bad(checkRefused, usage, o => { o.out = unknown; }, 'usage', '2');
  bad(checkRefused, usage, o => { o.out = 'kogen intent: bad arguments\n'; }, 'usage', '2');
  bad(checkRefused, usage, o => { o.requests = 1; }, 'usage', '2');
  bad(checkResumed, resumed, o => { o.code = 1; });
  bad(checkResumed, resumed, o => { o.commits = 0; });
  bad(checkResumed, resumed, o => { o.builderRequests = 0; });
  bad(checkResumed, resumed, o => { o.out = 'landed'; });
  bad(checkResumeRefused, resumeRefused, o => { o.code = 0; });
  bad(checkResumeRefused, resumeRefused, o => { o.requests = 2; });
  bad(checkResumeRefused, resumeRefused, o => { o.headAfter = 'x'; });
  bad(checkResumeRefused, resumeRefused, o => { o.runsAfter = ['b1', 'b2']; });
  bad(checkResumeRefused, resumeRefused, o => { o.out = 'ok\n'; });
  for (const base of cleanups) {
    bad(checkCleanup, base, o => { o.log = o.log.filter(x => x !== 'suite-'); });
    bad(checkCleanup, base, o => { o.error = null; });
    bad(checkCleanup, base, o => { o.error = 'the body must not run'; });
  }
  bad(checkCleanup, cleanups[0], o => { o.log = o.log.filter(x => x !== 'case-'); });
  bad(checkCleanup, cleanups[0], o => { o.log = ['suite+', 'case+', 'suite-', 'case-']; });
  bad(checkDrained, drained, o => { o.log = ['suite-']; });
  bad(checkDrained, drained, o => { o.left = 1; });
  return 'rejected';
}

if (require.main === module) {
  (async () => {
    try {
      if (process.argv[2] !== '--control' || !['good', 'bad'].includes(process.argv[3])) throw new Error('usage: --control good|bad');
      const verdict = await control(process.argv[3]);
      process.stdout.write(`${verdict}\n`);
      process.exitCode = verdict === 'accepted' ? 0 : 1;
    } catch (e) { process.stderr.write(`${e.message}\n`); process.exitCode = 2; }
  })();
} else {
  const { When, Then, AfterAll } = require('@cucumber/cucumber');
  const P = 'adopt-corrected-candidate-continuation-32ab28ed: ';
  const STEP = { timeout: 1200000 };
  const got = (w, key) => { assert.ok(w[key], `the ${key} flow did not run`); return w[key]; };

  AfterAll({ timeout: 300000 }, async function () { await drainLeftovers(support()); });

  When(`${P}a native Build stops as no_progress and the caller corrects app.txt and prepares the correction`, STEP, async function () { this.accExec = await once('execute', executeFlow); });
  Then(`${P}the prepare command printed the plan and its digest, was repeatable, is documented in help and had no effect`, function () { checkPrepared(got(this, 'accExec')); });
  When(`${P}the caller executes the correction with the digest of its prepared plan`, STEP, async function () { this.accExec = await once('execute', executeFlow); });
  Then(`${P}one new commit landed with fresh checks and review, no builder round, and the original Build is unchanged`, function () { checkExecuted(got(this, 'accExec')); });

  When(`${P}the caller attempts the correction in the case {string}`, STEP, async function (mode) { this.accRefused = await once(`refuse:${mode}`, () => refuseFlow(mode)); });
  Then(`${P}the attempt is a {string} refusal with exit {string} before any effect`, function (kind, exit) { checkRefused(got(this, 'accRefused'), kind, exit); });

  When(`${P}the caller resumes the stopped Build in the case {string}`, STEP, async function (mode) { this.accResume = await once(`resume:${mode}`, () => resumeFlow(mode)); });
  Then(`${P}the ordinary resume continued the Build and landed one commit`, function () { checkResumed(got(this, 'accResume')); });
  Then(`${P}the ordinary resume refused the changed tree before any effect`, function () { checkResumeRefused(got(this, 'accResume')); });
}
