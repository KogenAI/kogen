'use strict';
// qualify-release-with-managed-chatgpt-access: runs the candidate test/live/real-use.sh offline and
// model-free on a fresh home, with synthetic ChatGPT credentials written only through
// KOGEN_LIVE_CREDENTIALS, as a release runner supplies them. The project repository does not exist, so
// the script stops at the project clone, right after its login checks: nothing reaches init, Shape or
// Build. A counting loopback server stands in for ChatGPT and must see no request. Observers judge
// the exit code, the transcript, `kogen provider list` as the script saw it and the files the run left
// directly in its run folder.
//
//   node features/steps/qualify-release-with-managed-chatgpt-access__steps.js control good|bad
// runs the observers on known-good and known-bad observations (no process, server or network).
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const P = 'qualify-release-with-managed-chatgpt-access: ';
const STAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ /;
const ACCESS = 'synthetic-managed-access-0001';
const REFRESH = 'synthetic-owner-refresh-0001';
const CLAUDE_TOKEN = 'sk-ant-oat01-SYNTHETIC_TOKEN_0001';
const SECRETS = [ACCESS, REFRESH, CLAUDE_TOKEN];
const CLONE_FAILURE = 128;

// ------------------------------------------------------------------ observers

const tail = (text, n) => String(text || '').split('\n').slice(-n).join('\n');
const describe = o => `real-use.sh exit ${o.code}; run folder ${o.run} (kept)\n--- transcript, last 20 lines\n${tail(o.transcript, 20)}\n--- provider list\n${o.list}\n--- script output, last 10 lines\n${tail(o.output, 10)}`;
const said = o => String(o.transcript || '').split('\n').filter(l => l !== '').map(l => l.replace(STAMP, ''));

const O = {
  exit(o, n) { assert.equal(o.code, n, `real-use.sh exit code: ${describe(o)}`); },
  ends(o, wanted) {
    const lines = said(o);
    assert.deepEqual(lines.slice(-wanted.length), wanted, `the transcript does not end with the wanted lines: ${describe(o)}`);
  },
  listHas(o, prefix) {
    const lines = String(o.list || '').split('\n');
    assert.ok(lines.some(l => l.startsWith(prefix)), `kogen provider list has no line starting ${JSON.stringify(prefix)}: ${describe(o)}`);
  },
  noRequests(o) { assert.deepEqual(o.received, [], `the ChatGPT stand-in received requests: ${describe(o)}`); },
  noSecrets(o) {
    const hits = Object.keys(o.files).filter(name => SECRETS.some(s => o.files[name].includes(s))).sort();
    assert.deepEqual(hits, [], `credential values appear in files of ${o.run}: ${describe(o)}`);
  },
};

// ------------------------------------------------------------------ observer controls

function controls(mode) {
  const run = '/tmp/qrm-control/run';
  const t = s => `2026-12-04T12:00:00Z ${s}`;
  const transcript = [t('login: credentials written by KOGEN_LIVE_CREDENTIALS (unattended rerun; the browser login is the person\'s step)'), t('route: chatgpt'),
    t('ok: kogen provider list shows chatgpt: managed access snapshot fresh'), t('ok: the managed ChatGPT snapshot is the run home\'s own access-only file')].join('\n') + '\n';
  const list = 'chatgpt: managed access snapshot fresh (local status only; server, account and quota not qualified)\n';
  const good = { code: CLONE_FAILURE, run, output: 'fatal: repository does not exist\n', transcript, list, received: [], files: { 'transcript.txt': transcript, 'provider-list.out': list } };
  const bads = {
    badExit: { ...good, code: 1 },
    badLast: { ...good, transcript: transcript.split('\n').slice(0, 3).join('\n') + '\n' },
    badList: { ...good, list: 'chatgpt: managed access snapshot expired or invalid; owner refresh required (local status only)\n' },
    badRequest: { ...good, received: ['POST /v1/responses'] },
    badLeak: { ...good, files: { ...good.files, 'transcript.txt': transcript + ACCESS + '\n' } },
    badClaudeLeak: { ...good, files: { ...good.files, 'script-output': CLAUDE_TOKEN + '\n' } },
  };
  const judge = o => {
    O.exit(o, CLONE_FAILURE);
    O.ends(o, ['route: chatgpt', 'ok: kogen provider list shows chatgpt: managed access snapshot fresh', 'ok: the managed ChatGPT snapshot is the run home\'s own access-only file']);
    O.listHas(o, 'chatgpt: managed access snapshot fresh (');
    O.noRequests(o);
    O.noSecrets(o);
  };
  if (mode === 'good') { judge(good); return; }
  for (const [name, o] of Object.entries(bads)) {
    assert.throws(() => judge(o), undefined, `the observers accepted ${name}`);
  }
  throw new Error('rejected');
}

if (require.main === module) {
  const mode = process.argv[2] === 'control' ? process.argv[3] : '';
  if (mode !== 'good' && mode !== 'bad') { console.error('usage: control good|bad'); process.exit(2); }
  try { controls(mode); console.log('accepted'); } catch (e) {
    if (e.message === 'rejected') { console.log('rejected'); process.exit(1); }
    console.log(String(e.message).split('\n')[0]); process.exit(1);
  }
  return;
}

// ------------------------------------------------------------------ run

function archive() {
  if (process.env.KOGEN_ARCHIVE) return path.resolve(process.env.KOGEN_ARCHIVE);
  const dist = path.join(ROOT, 'dist');
  const found = (fs.existsSync(dist) ? fs.readdirSync(dist) : []).filter(n => /^kogen-.+\.tar\.gz$/.test(n))
    .map(n => path.join(dist, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  assert.ok(found.length, `no release archive in ${dist}; the configured setup packages one with sh packaging/package.sh`);
  return found[0];
}

const shq = s => `'${String(s).replaceAll("'", "'\\''")}'`;
const CLAUDE_KIND = 'expired managed with Claude Code token';
const KINDS = ['ordinary signed-in', 'fresh managed', 'symlinked managed', 'expired managed', 'refresh-bearing managed', 'foreign-provider managed', 'malformed managed', CLAUDE_KIND];

// The synthetic credential file of one kind. Secrets are the access value, the refresh value (in the
// ordinary profile and the refresh-bearing kind) and the Claude Code token; expires_at is Unix seconds.
function credential(kind) {
  const now = Math.floor(Date.now() / 1000);
  const managed = { mode: 'managed_access', provider: 'chatgpt', client_id: 'oaiapp_synthetic', access_token: ACCESS, expires_at: now + 7200 };
  switch (kind) {
    case 'ordinary signed-in': return { access_token: ACCESS, refresh_token: REFRESH, client_id: 'oaiapp_synthetic', expires_at: now + 7200 };
    case 'fresh managed': case 'symlinked managed': return managed;
    case 'expired managed': case CLAUDE_KIND: return { ...managed, expires_at: now - 600 };
    case 'refresh-bearing managed': return { ...managed, refresh_token: REFRESH };
    case 'foreign-provider managed': return { ...managed, provider: 'anthropic' };
    case 'malformed managed': return { ...managed, access_token: '', expires_at: 'soon' };
    default: throw new Error(`unknown credential kind ${kind}`);
  }
}

function finish(child) { return new Promise(resolve => { let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; }); child.on('close', code => resolve({ code, out })); }); }

{
  const { Given, When, Then, After } = require('@cucumber/cucumber');

  Given(P + 'a fresh run home whose ChatGPT login is {string}', function (kind) {
    assert.ok(KINDS.includes(kind), `unknown credential kind ${kind}`);
    const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kogen-qrm-')));
    const c = { d, kind, home: path.join(d, 'host-home'), run: path.join(d, 'run'), settings: path.join(d, 'project.sh'), file: path.join(d, 'credential.json'), token: path.join(d, 'claude-token.txt'), received: [] };
    fs.mkdirSync(c.home);
    fs.writeFileSync(c.file, JSON.stringify(credential(kind)), { mode: 0o600 });
    fs.writeFileSync(c.token, `${CLAUDE_TOKEN}\n`, { mode: 0o600 });
    fs.writeFileSync(c.settings, `REPO=${shq(path.join(d, 'absent-repository'))}\nSLUG=probe\nREQUEST=probe\nconfigure() { :; }\nverify_without_kogen() { :; }\n`);
    this.qrm = c;
  });

  When(P + 'the release real-use script runs until it stops', { timeout: 110000 }, async function () {
    const c = this.qrm;
    c.server = http.createServer((req, res) => { c.received.push(`${req.method} ${req.url}`); res.statusCode = 503; res.end(); });
    await new Promise(r => c.server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${c.server.address().port}`;
    const target = '"$HOME/.kogen/credentials/chatgpt.json"';
    const write = c.kind === 'symlinked managed' ? `ln -s ${shq(c.file)} ${target}` : `cp ${shq(c.file)} ${target}`;
    const login = c.kind === CLAUDE_KIND ? `kogen provider login claude-code < ${shq(c.token)} && ` : '';
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^(KOGEN_|GIT_|ANTHROPIC_|CLAUDE_|OPENAI_)/.test(k) && k !== 'NODE_PATH' && k !== 'NODE_OPTIONS') env[k] = v;
    Object.assign(env, { HOME: c.home, GIT_CONFIG_NOSYSTEM: '1', KOGEN_NO_BROWSER: '1', KOGEN_LIVE_RUN_DIR: c.run,
      KOGEN_PROVIDER_URL: url, KOGEN_AUTH_URL: url, KOGEN_LIVE_CREDENTIALS: `${login}mkdir -p "$HOME/.kogen/credentials" && ${write}` });
    const child = cp.spawn('sh', [path.join(ROOT, 'test/live/real-use.sh'), c.settings, `file://${archive()}`], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const r = await finish(child);
    await new Promise(res => c.server.close(res));
    const read = f => { try { return fs.readFileSync(path.join(c.run, f), 'utf8'); } catch { return ''; } };
    const files = {};
    for (const name of fs.existsSync(c.run) ? fs.readdirSync(c.run) : []) {
      const p = path.join(c.run, name);
      if (fs.lstatSync(p).isFile()) files[name] = fs.readFileSync(p, 'utf8');
    }
    c.obs = { code: r.code, run: c.run, output: r.out, transcript: read('transcript.txt'), list: read('provider-list.out'), received: c.received, files: { ...files, 'script-output': r.out } };
  });

  Then(P + 'the script exits with code {int}', function (n) { O.exit(this.qrm.obs, n); });
  Then(P + 'the script stops at the missing project repository after its login checks', function () { O.exit(this.qrm.obs, CLONE_FAILURE); });
  Then(P + 'the transcript ends with these lines:', function (table) { O.ends(this.qrm.obs, table.raw().map(r => r[0])); });
  Then(P + 'kogen provider list showed a line starting {string}', function (prefix) { O.listHas(this.qrm.obs, prefix); });
  Then(P + 'no request reached the ChatGPT stand-in', function () { O.noRequests(this.qrm.obs); });
  Then(P + 'no synthetic credential value is in the run folder\'s files or the script output', function () { O.noSecrets(this.qrm.obs); });

  After(function () {
    const c = this.qrm;
    if (c && c.server && c.server.listening) c.server.close();
  });
}
