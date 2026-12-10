'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const ROOT = path.resolve(__dirname, '../../..');
const PREFIX = 'attribute-claude-code-receipts-to-their-builder';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function command(bin, args, options = {}) {
  const r = cp.spawnSync(bin, args, {cwd: ROOT, encoding:'utf8', timeout:100000, ...options});
  assert.equal(r.error, undefined, `${bin} ${args.join(' ')}: ${r.error}`);
  assert.equal(r.status, 0, `${bin} ${args.join(' ')} exit ${r.status}: ${r.stdout}${r.stderr}`);
  return r.stdout;
}
function write(p, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(p), {recursive:true, mode:0o700});
  fs.writeFileSync(p, data, {mode});
}
function json(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
function env(home) {
  const result = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'HOME'));
  return {...result, HOME:home, GIT_CONFIG_GLOBAL:'/dev/null', GIT_CONFIG_NOSYSTEM:'1', GIT_TERMINAL_PROMPT:'0'};
}
async function waitFor(test, label, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (test()) return; await sleep(20); }
  throw new Error(`timed out waiting for ${label}`);
}
let binary, buildDir;
function compile() {
  if (binary) return binary;
  buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-compile-'));
  process.on('exit', () => fs.rmSync(buildDir, {recursive:true, force:true}));
  const overlay = path.join(buildDir, 'overlay.json');
  write(overlay, JSON.stringify({Replace:{[path.join(ROOT, 'cli', 'zz_attribute_receipt_test.go')]:path.join(__dirname, 'main_test.go')}}));
  binary = path.join(buildDir, 'receipt.test');
  command('go', ['test', '-c', '-overlay', overlay, '-o', binary, '.'], {cwd:path.join(ROOT, 'cli')});
  return binary;
}
function fixture(base, name, version, runs, pin) {
  const project = path.join(base, name, 'project');
  const home = path.join(base, name, 'home');
  const state = path.join(base, name, 'state');
  fs.mkdirSync(state, {recursive:true});
  write(path.join(project, 'README.md'), '# Receipt fixture\n');
  write(path.join(project, '.gitignore'), '.kogen/local/\n');
  write(path.join(project, 'app.txt'), 'baseline\n');
  write(path.join(project, '.kogen/project.yaml'), `version: 1\ncommands:\n  checks:\n    - name: fixture\n      run: 'true'\n  acceptance:\n    run: 'true'\n    steps_dir: 'features/steps'\n`);
  write(path.join(project, '.kogen/models.yaml'), `models:\n  build:\n    executor: claude-code\n    model: claude-sonnet-5-5\n    effort: high\n  review:\n    executor: claude-code\n    model: claude-sonnet-5-5\n    effort: high\n`);
  write(path.join(project, '.kogen/intents/fixture/intent.md'), '# Preserve the fixture\n\nSlug: fixture\nModel: not applicable — fixture\nAcceptance:\n- .kogen/intents/fixture/acceptance.feature\n- features/steps/fixture.js\n\n## Tests\n- fixture: acceptance (existing)\n\n## Source comparison\n- addressed: fixture preservation; source request; contract acceptance.\n\n## Feasibility\n- none\n');
  write(path.join(project, '.kogen/intents/fixture/acceptance.feature'), 'Feature: Fixture\n  Scenario: Fixture\n    Then fixture passes\n');
  write(path.join(project, 'features/steps/fixture.js'), '// fixture\n');
  const e = env(home);
  for (const args of [['init','-q'], ['config','user.name','Receipt Fixture'], ['config','user.email','receipt@example.invalid'], ['add','.'], ['commit','-qm','fixture']]) command('git', args, {cwd:project, env:e});
  fs.mkdirSync(path.join(project, '.kogen/local'), {recursive:true});
  fs.symlinkSync(runs, path.join(project, '.kogen/local/runs'), 'dir');
  const fake = path.join(ROOT, 'test/acceptance/fixtures/claude/fake-claude.js');
  const node = process.env.KOGEN_NODE || process.execPath;
  const script = path.join(state, 'script.json');
  write(script, JSON.stringify({version:version+' (Claude Code)', rounds:[{end:'synthetic_usage_limit', actions:[]}]}));
  const runtime = v => path.join(home, '.kogen/claude-code', v, 'claude');
  const quote = x => "'"+x.replaceAll("'", "'\\''")+"'";
  for (const v of new Set([pin, version])) {
    const launcher = `#!/bin/sh\nif [ "$1" = "-p" ]; then\n  touch ${quote(path.join(state,'started'))}\n  n=0\n  while [ ! -f ${quote(path.join(state,'release'))} ]; do\n    n=$((n+1)); [ "$n" -lt 600 ] || exit 91\n    sleep 0.05\n  done\nfi\nKOGEN_FAKE_CLAUDE_SCRIPT=${quote(script)} KOGEN_FAKE_CLAUDE_STATE=${quote(state)} exec ${quote(node)} ${quote(fake)} "$@"\n`;
    write(runtime(v), launcher, 0o700);
  }
  // The documented local seam permits small fixture runtimes; no download occurs.
  e.KOGEN_CLAUDE_CODE_URL = 'http://127.0.0.1:1';
  write(path.join(home,'.kogen/claude-code/harness.json'), JSON.stringify({checked_at:new Date().toISOString()}));
  if (version !== pin) write(path.join(home,'.kogen/claude-code/active'), version+'\n');
  Object.assign(e, {ATTRIBUTE_RECEIPT_PROJECT:project, ATTRIBUTE_RECEIPT_STATE:state});
  command(compile(), ['-test.run=^TestAttributeReceiptDriver$', '-test.count=1'], {cwd:project, env:{...e, ATTRIBUTE_RECEIPT_MODE:'approve'}});
  return {project, home, state, env:e};
}
function launch(f) {
  const child = cp.spawn(compile(), ['-test.run=^TestAttributeReceiptDriver$', '-test.count=1'], {cwd:f.project, env:f.env, detached:true, stdio:['ignore','pipe','pipe']});
  let output = '';
  child.stdout.on('data', b => output += b); child.stderr.on('data', b => output += b);
  const done = new Promise((resolve,reject) => {child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(new Error(`receipt engine driver exit ${code}: ${output}`)));});
  // Attach immediately so a fixture-start failure is not an unhandled rejection.
  done.catch(() => {});
  return {child, done, output:() => output};
}
async function exercise(expected) {
  compile();
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-lifetimes-'));
  const runs = path.join(base, 'runs'); fs.mkdirSync(runs);
  const children = [];
  try {
    const a = fixture(base,'a',expected.A.version,runs,expected.A.version);
    const b = fixture(base,'b',expected.B.version,runs,expected.A.version);
    const ca = launch(a); children.push(ca);
    await waitFor(() => fs.existsSync(path.join(a.state,'started')), 'builder A start');
    const cb = launch(b); children.push(cb);
    await waitFor(() => fs.existsSync(path.join(b.state,'started')), 'builder B start');
    // Change runtime selection after both starts: a finish-time lookup is not custody.
    write(path.join(a.home,'.kogen/claude-code/active'), expected.B.version+'\n');
    fs.rmSync(path.join(b.home,'.kogen/claude-code/active'));
    write(path.join(b.state,'release'), ''); await cb.done;
    const paths = fs.readdirSync(runs).map(id => path.join(runs,id,'result.json')).filter(p => fs.existsSync(p));
    assert.equal(paths.length, 1, `builder B must produce exactly one result: ${paths}`);
    const bPath = paths[0]; const bBefore = json(bPath);
    assert.equal(json(path.join(b.state,'engine.json')).code, 1, cb.output());
    // A foreign builder's already-written result changes during A's invocation.
    bBefore.fixture_update = 'written by B while A runs';
    write(bPath, JSON.stringify(bBefore)+'\n');
    const changed = new Date(Date.now()+2000); fs.utimesSync(bPath,changed,changed);
    write(path.join(a.state,'release'), ''); await ca.done;
    assert.equal(json(path.join(a.state,'engine.json')).code, 1, ca.output());
    const all = fs.readdirSync(runs).map(id => path.join(runs,id,'result.json')).filter(p => fs.existsSync(p));
    assert.equal(all.length, 2, `both builders must produce results: ${all}`);
    const aPath = all.find(p => p !== bPath);
    return {A:json(aPath), B:json(bPath), foreignBefore:bBefore, foreignAfter:json(bPath)};
  } finally {
    for (const c of children) { try {process.kill(-c.child.pid, 'SIGKILL');} catch(e) {if(e.code !== 'ESRCH') throw e;} }
    fs.rmSync(base,{recursive:true,force:true});
  }
}
function observeOwn(actual, expected) {
  for (const key of ['A','B']) {
    assert.equal(actual[key].claude_code_version, expected[key].version, `builder ${key} version must be captured at start`);
    assert.equal(actual[key].claude_code_source, expected[key].source, `builder ${key} source must be captured at start`);
  }
}
function observeForeign(actual) { assert.deepEqual(actual.foreignAfter, actual.foreignBefore, 'a changed result belonging to another builder must keep its own identity'); }
module.exports = {exercise, observeOwn, observeForeign, command};
if (require.main === module) {
  const expected = {A:{version:'2.1.318',source:'pinned'}, B:{version:'2.1.319',source:'updated'}};
  exercise(expected).then(actual => {
    const failures = [];
    for (const observe of [() => observeOwn(actual, expected), () => observeForeign(actual)]) {
      try { observe(); } catch (e) { failures.push(e); }
    }
    console.log(failures.length ? 'receipt ownership rejected' : 'receipt ownership accepted');
    if (failures.length) process.exitCode = 1;
  }).catch(e => { console.error(e.stack); process.exitCode = 2; });
}
