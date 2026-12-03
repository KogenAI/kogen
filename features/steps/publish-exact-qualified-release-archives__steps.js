'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Given, When, Then, AfterAll } = require('@cucumber/cucumber');
const fx = require('./publish-exact-qualified-release-archives__driver/fixture.cjs');
const { judge } = require('./publish-exact-qualified-release-archives__driver/observe.cjs');

const P = 'publish-exact-qualified-release-archives: ';
const root = path.resolve(__dirname, '../..');
const entry = path.join(root, 'packaging/publish-release.cjs');
const EU2_FINGERPRINT = '8037246759DA5C84FC1F9502CC835218E2C6F2E5';
let world = null;
const cleanup = [];
const closers = [];

// All per-scenario state lives under one property so the repository's global After hooks never see it.
function w(ctx) { return ctx.pxq || (ctx.pxq = {}); }
function getWorld() { return world || (world = fx.makeWorld()); }
function scratch(label) { const d = fx.tmp(label); cleanup.push(d); return d; }
function baseEnv(extra) {
  const dir = path.dirname(process.execPath);
  return { PATH: `${dir}${path.delimiter}${process.env.PATH || ''}`, HOME: scratch('home'), LANG: 'C', ...extra };
}
function rootTags() { return execFileSync('git', ['-C', root, 'tag', '--list'], { encoding: 'utf8' }); }
const writes = c => c.state.events.filter(e => e.method !== 'GET');

AfterAll(async function () {
  for (const c of closers) await c();
  if (world) fx.dropWorld(world);
  for (const d of cleanup) fs.rmSync(d, { recursive: true, force: true });
});

async function prepare(self, defect) {
  const c = fx.buildCase(getWorld(), defect);
  cleanup.push(c.dir);
  c.server = await fx.startServer(c.state);
  closers.push(c.server.close);
  w(self).c = c;
}

Given(P + 'the recorded tags of this checkout', function () { w(this).tagsBefore = rootTags(); });
Given(P + 'a signed candidate set for the exact source', async function () { await prepare(this); });
Given(P + 'a candidate set with the defect {string}', async function (defect) { await prepare(this, defect); });
Given(P + 'a draft release for the final tag that already holds the first {int} required assets', async function (n) {
  w(this).c.server.preload(fx.NAMES.slice(0, n), w(this).c.files);
  w(this).preloaded = n;
});

When(P + 'the uploader publishes the final tag', { timeout: 60000 }, async function () {
  const c = w(this).c;
  const env = baseEnv({ GITHUB_TOKEN: fx.TOKEN, GITHUB_REPOSITORY: fx.REPO, GITHUB_API_URL: c.server.base, GITHUB_SHA: c.source, GITHUB_REF_NAME: fx.VERSION });
  w(this).result = await fx.run(process.execPath, [entry, 'publish', '--tag', fx.VERSION], { cwd: c.repo, env });
});

function ghStub(token) {
  const dir = scratch('gh');
  const log = path.join(dir, 'calls.log');
  fs.writeFileSync(path.join(dir, 'gh'), '#!/bin/sh\necho "$*" >> "$GH_STUB_LOG"\nif [ "$1 $2" = "auth token" ] && [ -n "$GH_STUB_TOKEN" ]; then printf \'%s\\n\' "$GH_STUB_TOKEN"; exit 0; fi\nexit 1\n', { mode: 0o755 });
  return { dir, log, env: { GH_STUB_LOG: log, GH_STUB_TOKEN: token || '' } };
}
async function download(self, { token, source }) {
  const c = w(self).c;
  const stub = ghStub(token);
  const env = baseEnv({ ...stub.env, GITHUB_REPOSITORY: fx.REPO, GITHUB_API_URL: c.server.base });
  env.PATH = `${stub.dir}${path.delimiter}${env.PATH}`;
  w(self).out = path.join(scratch('dl'), 'artifact');
  w(self).stub = stub;
  w(self).result = await fx.run(process.execPath, [entry, 'download', String(fx.RUN_ID), String(fx.ARTIFACT_ID), source || c.source, w(self).out], { cwd: scratch('cwd'), env });
}
When(P + 'the exact candidate artifact is downloaded using an existing gh login', { timeout: 60000 }, async function () { await download(this, { token: fx.TOKEN }); });
When(P + 'the candidate artifact is downloaded with no read credential available', { timeout: 60000 }, async function () { await download(this, { token: '' }); });
When(P + 'the candidate artifact is downloaded for a different source commit', { timeout: 60000 }, async function () {
  const other = execFileSync('git', ['-C', w(this).c.repo, 'rev-parse', 'HEAD~1'], { encoding: 'utf8' }).trim();
  await download(this, { token: fx.TOKEN, source: other });
});

Then(P + 'the uploader exits 0 and prints {string}', function (line) {
  assert.equal(w(this).result.code, 0, w(this).result.output);
  assert.ok(w(this).result.output.split('\n').includes(line.replace('<tag>', fx.VERSION)), `missing line ${line}: ${w(this).result.output}`);
});
Then(P + 'the release holds exactly the six candidate files with their candidate hashes, was created as a draft and was published once as the last change', function () {
  const problems = judge({ expected: w(this).c.hashes, finalAssets: w(this).c.server.assets(), events: w(this).c.state.events });
  assert.deepEqual(problems, [], problems.join('; '));
  assert.equal(w(this).c.state.releases.length, 1);
  assert.equal(w(this).c.state.releases[0].draft, false);
});
Then(P + 'no release was created and only the missing files were uploaded', function () {
  const creates = w(this).c.state.events.filter(e => e.method === 'POST' && /\/releases$/.test(e.path));
  const uploads = w(this).c.state.events.filter(e => e.method === 'POST' && e.path.includes('/assets'));
  assert.equal(creates.length, 0, JSON.stringify(creates));
  assert.equal(uploads.length, fx.NAMES.length - w(this).preloaded);
});
Then(P + 'the uploader refuses with {string} and exit 1', function (kind) {
  assert.equal(w(this).result.code, 1, w(this).result.output);
  assert.match(w(this).result.output, new RegExp(`refused: ${kind}\\b`), w(this).result.output);
});
Then(P + 'no release was created, changed or published', function () {
  assert.deepEqual(writes(w(this).c).map(e => `${e.method} ${e.path}`), []);
  assert.ok(w(this).c.state.releases.every(r => r.draft));
  assert.deepEqual(w(this).c.server.assets(), {});
});
Then(P + 'every request carried only the job token', function () {
  assert.ok(w(this).c.state.events.length > 0);
  assert.deepEqual(w(this).c.state.events.filter(e => !e.authorized), []);
});

Then(P + 'the output folder holds exactly the six candidate files with their candidate bytes', function () {
  assert.equal(w(this).result.code, 0, w(this).result.output);
  assert.deepEqual(fs.readdirSync(w(this).out).sort(), [...fx.NAMES].sort());
  for (const n of fx.NAMES) assert.ok(fs.readFileSync(path.join(w(this).out, n)).equals(w(this).c.files[n]), n);
});
Then(P + 'the download printed the sha256 of all six files', function () {
  for (const n of fx.NAMES) assert.ok(w(this).result.output.split('\n').includes(`${w(this).c.hashes[n]}  ${n}`), `no hash line for ${n}: ${w(this).result.output}`);
});
Then(P + 'the token appears in no output and no downloaded file', function () {
  assert.ok(!w(this).result.output.includes(fx.TOKEN));
  for (const n of fs.existsSync(w(this).out) ? fs.readdirSync(w(this).out) : []) assert.ok(!fs.readFileSync(path.join(w(this).out, n)).includes(fx.TOKEN));
});
Then(P + 'gh was asked only for its stored token and never to log in', function () {
  const calls = fs.existsSync(w(this).stub.log) ? fs.readFileSync(w(this).stub.log, 'utf8').trim().split('\n').filter(Boolean) : [];
  assert.ok(calls.length > 0, 'gh was never asked for its token');
  assert.deepEqual(calls.filter(l => l !== 'auth token'), []);
});
Then(P + 'gh was never asked to log in', function () {
  const calls = fs.existsSync(w(this).stub.log) ? fs.readFileSync(w(this).stub.log, 'utf8').trim().split('\n').filter(Boolean) : [];
  assert.deepEqual(calls.filter(l => l !== 'auth token'), []);
});
Then(P + 'the download refuses with no GitHub read credential and exit 1', function () {
  assert.equal(w(this).result.code, 1, w(this).result.output);
  assert.match(w(this).result.output, /no GitHub read credential/);
});
Then(P + 'the GitHub API saw no request', function () { assert.deepEqual(w(this).c.state.events, []); });
Then(P + 'nothing was written to the output folder', function () {
  assert.ok(!fs.existsSync(w(this).out) || fs.readdirSync(w(this).out).length === 0);
});

Then(P + 'the tags of this checkout are unchanged', function () { assert.equal(rootTags(), w(this).tagsBefore); });

// Repository facts: the pinned signer, the workflow and the documented entrypoint.
const ENTRYPOINT = 'node packaging/publish-release.cjs publish --tag "$GITHUB_REF_NAME"';
function workflow(self) {
  if (w(self).workflow) return w(self).workflow;
  let YAML;
  try { YAML = require('yaml'); } catch { YAML = require(path.join(root, 'test/acceptance/node_modules/yaml')); }
  w(self).workflowText = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
  return (w(self).workflow = YAML.parse(w(self).workflowText));
}
const text = job => JSON.stringify(job);
function candidatePattern(wf) {
  const on = wf.on ?? wf[true];
  const extra = on.push.tags.filter(t => t !== 'v*');
  assert.equal(extra.length, 1, `expected one candidate tag pattern besides v*, got ${on.push.tags}`);
  assert.ok(extra[0].endsWith('v*') && !extra[0].startsWith('v'), extra[0]);
  return extra[0].replace(/v\*$/, '');
}

Given(P + 'the release workflow of this checkout', function () { workflow(this); });
Then(P + 'the workflow triggers on final v* tags, on a distinct candidate tag pattern and on pull requests only', function () {
  const on = w(this).workflow.on ?? w(this).workflow[true];
  assert.deepEqual(Object.keys(on).sort(), ['pull_request', 'push']);
  assert.ok(on.push.tags.includes('v*'));
  candidatePattern(w(this).workflow);
});
Then(P + 'the workflow keeps exactly the jobs build, draft-release, install-check and pr-check', function () {
  assert.deepEqual(Object.keys(w(this).workflow.jobs).sort(), ['build', 'draft-release', 'install-check', 'pr-check']);
});
Then(P + 'build and install-check run only for candidate tags and package once with the final version string', function () {
  const prefix = candidatePattern(w(this).workflow);
  const { build, 'install-check': check } = w(this).workflow.jobs;
  for (const job of [build, check]) {
    assert.ok(job.if.includes('push') && job.if.includes(prefix), job.if);
    assert.ok(!job.if.includes('!'), job.if);
    assert.ok(!text(job).includes('"$GITHUB_REF_NAME"'), 'a candidate job still uses the raw tag name as version');
  }
  const releaseRuns = build.steps.filter(s => (s.run || '').includes('packaging/release.sh'));
  assert.equal(releaseRuns.length, 1);
  assert.ok(releaseRuns[0].run.includes('${GITHUB_REF_NAME#' + prefix + '}'), releaseRuns[0].run);
  assert.ok(text(check).includes('${GITHUB_REF_NAME#' + prefix + '}'));
});
Then(P + 'the install check still covers the four native runners and the same install, version and help checks', function () {
  const job = w(this).workflow.jobs['install-check'];
  const pairs = job.strategy.matrix.include.map(e => `${e.target}=${e.runner}`).sort();
  assert.deepEqual(pairs, ['darwin-arm64=macos-14', 'darwin-x86_64=macos-13', 'linux-arm64=ubuntu-24.04-arm', 'linux-x86_64=ubuntu-24.04']);
  for (const needle of ['install-kogen.sh', '--from', 'kogen --version', 'kogen help']) assert.ok(text(job).includes(needle), needle);
  assert.ok([].concat(job.needs).includes('build'));
});
Then(P + 'the candidate run records its run ID and its immutable artifact ID', function () {
  const build = w(this).workflow.jobs.build;
  const upload = build.steps.find(s => (s.uses || '').startsWith('actions/upload-artifact'));
  assert.ok(upload && upload.id, 'the upload step needs an id');
  assert.ok(text(build).includes(`steps.${upload.id}.outputs.artifact-id`));
  assert.ok(text(build).includes('GITHUB_RUN_ID'));
});
Then(P + 'draft-release runs only for final tags, does not rebuild and publishes only through the uploader entrypoint', function () {
  const prefix = candidatePattern(w(this).workflow);
  const job = w(this).workflow.jobs['draft-release'];
  assert.ok(job.if.includes('push') && job.if.includes('!') && job.if.includes(prefix), job.if);
  assert.ok(![].concat(job.needs || []).some(n => ['build', 'install-check'].includes(n)));
  const s = text(job);
  for (const banned of ['release.sh', 'package.sh', 'upload-artifact', 'gh release', 'gh api']) assert.ok(!s.includes(banned), banned);
  assert.equal(job.permissions.contents, 'write');
  const runs = job.steps.filter(st => (st.run || '').includes('packaging/publish-release.cjs'));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].run.trim(), ENTRYPOINT);
});
Then(P + 'the only secret any job uses is the job GITHUB_TOKEN and no other job can write or publish', function () {
  const secrets = [...w(this).workflowText.matchAll(/secrets\.(\w+)/g)].map(m => m[1]);
  assert.ok(secrets.length > 0 && secrets.every(n => n === 'GITHUB_TOKEN'), secrets.join(','));
  for (const name of ['build', 'install-check', 'pr-check']) {
    const s = text(w(this).workflow.jobs[name]);
    assert.ok(!s.includes('contents":"write') && !s.includes('secrets.') && !s.includes('gh release') && !s.includes('publish-release'), name);
  }
});
Then(P + 'pr-check still builds and installs on ubuntu-24.04 only', function () {
  const job = w(this).workflow.jobs['pr-check'];
  assert.equal(job['runs-on'], 'ubuntu-24.04');
  assert.equal(job.if, "github.event_name == 'pull_request'");
  for (const needle of ['packaging/release.sh', 'v0.0.0-pr', 'install-kogen.sh', 'kogen help']) assert.ok(text(job).includes(needle), needle);
});
Then(P + 'docs\\/release-process.md documents the draft-release entrypoint and the download command', function () {
  const doc = fs.readFileSync(path.join(root, 'docs/release-process.md'), 'utf8');
  assert.ok(doc.includes(ENTRYPOINT), 'entrypoint not documented');
  assert.ok(doc.includes('node packaging/publish-release.cjs download'), 'download command not documented');
});
Then(P + 'the only signer key file under packaging has the fingerprint {string}', function (fpr) {
  const keys = fs.readdirSync(path.join(root, 'packaging')).filter(n => n.endsWith('.asc'));
  assert.equal(keys.length, 1, `signer key files under packaging: ${keys.join(',') || 'none'}`);
  const out = execFileSync('gpg', ['--homedir', scratch('pin'), '--batch', '--no-tty', '--show-keys', '--with-colons', path.join(root, 'packaging', keys[0])], { encoding: 'utf8' });
  const rows = out.split('\n');
  assert.equal(rows.filter(l => l.startsWith('pub:')).length, 1, out);
  assert.equal(rows.find(l => l.startsWith('fpr:')).split(':')[9], fpr);
  assert.equal(fpr, EU2_FINGERPRINT);
});
