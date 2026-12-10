'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../../..');
let installation;
function run(file, args, cwd, env, timeout = 45000) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', b => { out += b; }); child.stderr.on('data', b => { out += b; });
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, timeout);
    child.on('error', reject);
    child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
  });
}
function write(root, name, body) { const p = path.join(root, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); }
async function install() {
  if (installation) return installation;
  installation = fs.mkdtempSync(path.join(os.tmpdir(), 'slug-install-'));
  write(installation, 'node-path', process.env.KOGEN_NODE || process.execPath);
  fs.mkdirSync(path.join(installation, 'bin'), { recursive: true });
  const built = await run('go', ['build', '-o', path.join(installation, 'bin/kogen'), '.'], path.join(ROOT, 'cli'), process.env, 90000);
  assert.equal(built.code, 0, `compile CLI: ${built.out}`);
  for (const [name, target] of [['cucumber', process.env.KOGEN_CUCUMBER], ['quint', path.resolve(process.env.KOGEN_QUINT, '../../../..')]]) {
    assert.ok(target && fs.existsSync(target), `missing ${name} runtime`);
    fs.mkdirSync(path.join(installation, 'lib', name), { recursive: true });
    fs.symlinkSync(target, path.join(installation, 'lib', name, 'node_modules'));
  }
  return installation;
}
function flatten(v) { return typeof v === 'string' ? v : Array.isArray(v) ? v.map(flatten).join('\n') : v && typeof v === 'object' ? Object.values(v).map(flatten).join('\n') : ''; }
function pack(slug) {
  const base = `.kogen/intents/${slug}`, step = `features/steps/${slug}__fixture.js`;
  const feature = `Feature: Ready fixture\n  Scenario: Ready text\n    Then ${slug}: app text is ready\n`;
  const steps = `const {Then}=require('@cucumber/cucumber');const assert=require('node:assert/strict');const fs=require('node:fs');Then('${slug}: app text is ready',()=>assert.equal(fs.readFileSync('app.txt','utf8'),'ready\\n'));\n`;
  const intent = `# Write ready text\n\nSlug: ${slug}\nModel: not applicable — fixed file content\nAcceptance:\n- ${base}/acceptance.feature\n- ${step}\n\nChange app.txt to ready followed by a newline.\n\n## Decisions\n- Write ready text. (source: request)\n\n## Source comparison\n- addressed: requested app.txt contents in the scenario.\n\n## Tests\n- ready text: read app.txt (scenario)\n\n## Feasibility\n- none\n`;
  return [{ path: `${base}/intent.md`, content: intent }, { path: `${base}/acceptance.feature`, content: feature }, { path: step, content: steps }, { path: `${base}/controls.json`, content: JSON.stringify({ correct: { files: { 'app.txt': 'ready\n' } }, wrong: [{ name: 'wrong text', scenario: 'Ready text', step: `Then ${slug}: app text is ready`, files: { 'app.txt': 'wrong\n' } }] }) }];
}
async function create() {
  const bin = path.join(await install(), 'bin/kogen');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'slug-case-')));
  const repo = path.join(root, 'repo'), home = path.join(root, 'home');
  fs.mkdirSync(repo); fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', KOGEN_PROVIDER_URL: '', KOGEN_AUTH_URL: '' };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '');
  const c = { root, repo, home, bin, env, mode: 'shape', calls: 0, before: [], slug: null, buildCalls: 0 };
  c.git = args => { const r = spawnSync('git', ['-C', repo, ...args], { env, encoding: 'utf8' }); assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
  c.cli = args => run(bin, args, repo, env);
  c.server = http.createServer(async (req, res) => {
    try {
      const chunks = []; for await (const b of req) chunks.push(b);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      c.calls++;
      if (c.calls > 80) throw new Error('fixture request bound exceeded');
      const tools = (body.tools || []).map(t => t.name);
      let items;
      const call = (name, args) => ({ type: 'function_call', id: `i-${c.calls}-${name}`, call_id: `c-${c.calls}-${name}`, name, arguments: JSON.stringify(args) });
      if (tools.includes('submit_decision_check')) items = [call('submit_decision_check', { items: [] })];
      else if (tools.includes('submit_literal_check')) items = [call('submit_literal_check', { items: [] })];
      else if (tools.includes('submit_contract_review')) items = [call('submit_contract_review', { findings: [], environment: [], properties: [] })];
      else if (tools.includes('submit_contract_confirmation')) items = [call('submit_contract_confirmation', { verdicts: [] })];
      else if (tools.includes('submit_review')) items = [call('submit_review', { verdict: 'approve', findings: [] })];
      else if (tools.includes('submit')) {
        const dirs = fs.readdirSync(path.join(repo, '.kogen/local/shaping'));
        c.slug = dirs.find(s => !c.before.includes(s)) || c.slug;
        if (!c.slug) throw new Error('no runtime-selected Shape slug');
        items = [call('read_file', { path: 'README.md' }), call('submit', { files: pack(c.slug) })];
      } else if (c.mode === 'blocked') {
        c.buildCalls++;
        items = c.buildCalls === 1 ? [call('finish', { summary: 'Observe failing acceptance' })] : [call('report_blocker', { paths: [`features/steps/${c.slug}__fixture.js`], reason: 'Fixture blocker for recovery', evidence: 'The latest acceptance run failed on baseline app.txt in the protected step.' })];
      } else items = [call('write_file', { path: 'app.txt', content: 'ready\n' }), call('finish', { summary: 'Ready text' })];
      res.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' });
      for (const [i, item] of items.entries()) res.write(`data: ${JSON.stringify({ type: 'response.output_item.done', output_index: i, item })}\n\n`);
      res.end(`data: ${JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 } } } })}\n\n`);
    } catch (e) { c.serverError = e.message; res.writeHead(500); res.end(e.message); }
  });
  await new Promise(resolve => c.server.listen(0, '127.0.0.1', resolve));
  env.KOGEN_PROVIDER_URL = env.KOGEN_AUTH_URL = `http://127.0.0.1:${c.server.address().port}`;
  write(home, '.kogen/credentials/chatgpt.json', JSON.stringify({ client_id: 'oaiapp_fixture', access_token: 'fake-access', refresh_token: 'fake-refresh', expires_at: Math.floor(Date.now() / 1000) + 86400 }));
  fs.chmodSync(path.join(home, '.kogen/credentials/chatgpt.json'), 0o600);
  write(repo, 'README.md', '# Slug fixture\n'); write(repo, 'app.txt', 'baseline\n'); write(repo, '.gitignore', '.kogen/local/\n');
  write(repo, '.kogen/models.yaml', 'models:\n  shape: {model: gpt-6.1-sol, effort: high}\n  build: {model: gpt-6.1-sol, effort: medium}\n  review: {model: gpt-6.1-terra, effort: medium}\n');
  write(repo, '.kogen/project.yaml', `version: 1\ncommands:\n  setup: []\n  fix: []\n  checks: []\n  acceptance:\n    run: 'NODE_PATH="$KOGEN_CUCUMBER" "$KOGEN_NODE" "$KOGEN_CUCUMBER/@cucumber/cucumber/bin/cucumber.js" --strict --require "features/steps/*.js" --format "message:$KOGEN_ACCEPTANCE_REPORT" "$KOGEN_ACCEPTANCE_FEATURES"'\n    steps_dir: features/steps\nprotect: []\n`);
  c.git(['init', '-q']); c.git(['config', 'user.name', 'Fixture Owner']); c.git(['config', 'user.email', 'fixture@example.invalid']); c.git(['config', 'commit.gpgsign', 'false']); c.git(['add', '.']); c.git(['commit', '-qm', 'Fixture baseline']);
  c.close = async () => { await new Promise(resolve => { c.server.closeAllConnections(); c.server.close(resolve); }); fs.rmSync(root, { recursive: true, force: true }); };
  return c;
}
async function shape(c, raw) {
  c.before = fs.existsSync(path.join(c.repo, '.kogen/local/shaping')) ? fs.readdirSync(path.join(c.repo, '.kogen/local/shaping')) : [];
  c.slug = null;
  write(c.root, 'request.md', 'Change app.txt to ready followed by a newline.\n');
  const result = await c.cli(['intent', 'shape', raw, path.join(c.root, 'request.md')]);
  const dir = path.join(c.repo, '.kogen/intents');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => fs.existsSync(path.join(dir, n, 'intent.md'))) : [];
  return { ...result, raw, slug: c.slug, names, serverError: c.serverError };
}
async function lifecycle(c, shaped, mode = 'land') {
  const raw = shaped.raw, slug = shaped.slug;
  c.slug = slug;
  const card = await c.cli(['intent', 'approve', raw]);
  const hash = card.out.match(/^SHA-256: ([0-9a-f]{64})$/m)?.[1];
  if (!hash) return { card, error: 'no approval hash' };
  const approved = await c.cli(['intent', 'approve', raw, hash]);
  if (approved.code !== 0) return { card, approved, error: 'approval failed' };
  const recheckOriginal = await c.cli(['intent', 'recheck', raw]);
  const recheckSettled = await c.cli(['intent', 'recheck', slug]);
  c.mode = mode === 'recover' ? 'blocked' : 'land'; c.buildCalls = 0;
  const build = await c.cli(['intent', 'build', raw]);
  const id = build.out.match(/\(Build ([0-9a-f]{8})\)/)?.[1];
  let continued;
  if (id) continued = mode === 'recover' ? await c.cli(['intent', 'recover', id, '--output', path.join(c.root, 'archive')]) : await c.cli(['intent', 'resume', id]);
  return { card, approved, recheckOriginal, recheckSettled, build, id, continued, trailer: c.git(['log', '-1', '--format=%B']), app: fs.readFileSync(path.join(c.repo, 'app.txt'), 'utf8'), archived: fs.existsSync(path.join(c.root, 'archive/manifest.json')) };
}
function observeShape(d, shortened = true) {
  assert.equal(d.code, 0, `shape ${d.raw}: ${d.out}; server: ${d.serverError}`);
  assert.ok(d.slug && d.names.includes(d.slug), `missing published Intent: ${JSON.stringify(d)}`);
  assert.match(d.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  if (shortened) { assert.ok(d.slug.length <= 48 && d.slug !== d.raw, 'expected valid short settled slug'); assert.ok(d.out.includes(d.raw) && d.out.includes(d.slug), `caller cannot discover settled identity: ${d.out}`); }
}
function observeLifecycle(d, slug, mode = 'land') {
  assert.ok(!d.error, JSON.stringify(d));
  assert.equal(d.approved.code, 0, d.approved.out);
  assert.equal(d.recheckOriginal.code, d.recheckSettled.code, 'original and settled recheck disagree');
  const strip = s => s.split('\n').filter(l => !l.includes('slug') && !l.includes('using')).join('\n');
  assert.ok(!d.recheckOriginal.out.includes('invalid_slug'), d.recheckOriginal.out);
  assert.ok(d.id, `no Build reached: ${d.build.out}`);
  assert.equal(d.continued?.code, 0, d.continued?.out || d.build.out);
  if (mode === 'recover') { assert.equal(d.build.code, 1, d.build.out); assert.equal(d.archived, true); assert.equal(d.app, 'baseline\n'); }
  else { assert.equal(d.build.code, 0, d.build.out); assert.equal(d.app, 'ready\n'); assert.ok(d.trailer.split('\n').includes(`Kogen-Intent: ${slug}`), `wrong trailer: ${d.trailer}`); assert.ok(d.continued.out.includes('already landed'), d.continued.out); }
}
module.exports = { create, shape, lifecycle, observeShape, observeLifecycle, cleanupInstall() { if (installation) fs.rmSync(installation, { recursive: true, force: true }); installation = null; } };
if (require.main === module) (async () => {
  let c;
  try {
    c = await create();
    const s = await shape(c, 'fixture'); observeShape(s, false);
    const d = await lifecycle(c, s); observeLifecycle(d, s.slug);
    await c.close(); c = await create();
    const recovery = await shape(c, 'fixture'); observeShape(recovery, false);
    const recovered = await lifecycle(c, recovery, 'recover');
    if (process.argv[2] === 'bad') recovered.archived = false;
    observeLifecycle(recovered, recovery.slug, 'recover');
    console.log('slug observer accepted');
  } catch (e) { console.log('slug observer rejected'); process.exitCode = 1; }
  finally { if (c) await c.close(); module.exports.cleanupInstall(); }
})();
