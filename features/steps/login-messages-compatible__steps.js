'use strict';
// Steps of the login-messages-compatible Intent. The program is the real `kogen` binary built from cli/ and driven
// through its command line; a role is run by features/steps/login-messages-compatible__driver, which sends the
// request the provider layer sends for that role to a local HTTPS fixture. No model and no external network are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Given, When, Then, After, setDefaultTimeout } = require('@cucumber/cucumber');

setDefaultTimeout(110000);

const ROOT = path.resolve(__dirname, '../..');
const DRIVER = path.join(__dirname, 'login-messages-compatible__driver');
const MODEL = 'fixture-model';
const FINAL_TEXT = 'Fixture final answer';
const TOOL_ID = 'toolu_fixture_01';

// A self-signed certificate for 127.0.0.1 and localhost, used only by these local fixtures.
const CERT = `-----BEGIN CERTIFICATE-----
MIIBmzCCAUGgAwIBAgIUT+rWMXDDJjA656BCViTSCS+4xhkwCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIwNTA1MDk1OVoYDzIxMjYxMTEx
MDUwOTU5WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAATjWzymSaJj1NFvmTQOxPpthC2pffuA9A3lNMj5NfWO3nO3GQPbudsi
vYYsOITj0FMgSWJSauJNOxZvdTDXPO4Bo28wbTAdBgNVHQ4EFgQUYzrHOb73CRe8
CX1RNW+LgVijHBowHwYDVR0jBBgwFoAUYzrHOb73CRe8CX1RNW+LgVijHBowDwYD
VR0TAQH/BAUwAwEB/zAaBgNVHREEEzARhwR/AAABgglsb2NhbGhvc3QwCgYIKoZI
zj0EAwIDSAAwRQIhAISReDOvLnI/x+RjvK/KvXTIF8SrPq8ZNk1Em46KUC0VAiBN
a6nzy/ClL5KJGxJ3dy6mN3cbERmyEWud8vZXGyMP6A==
-----END CERTIFICATE-----
`;
const KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQghqEaLO8FrsGocS5P
f/mkaEoNXRlXexfE1Tj4jIgWjG6hRANCAATjWzymSaJj1NFvmTQOxPpthC2pffuA
9A3lNMj5NfWO3nO3GQPbudsivYYsOITj0FMgSWJSauJNOxZvdTDXPO4B
-----END PRIVATE KEY-----
`;

// ------------------------------------------------------------------ processes and builds

function run(file, args, { cwd, env, input, timeout = 100000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
    if (input !== undefined) { child.stdin.on('error', () => {}); child.stdin.end(input); }
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, timeout);
    child.once('error', e => { clearTimeout(timer); reject(new Error(`cannot start ${file}: ${e.message}`)); });
    child.once('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, out }); });
  });
}

const goEnv = { ...process.env, GOFLAGS: '-buildvcs=false', GOPROXY: 'off', GOTOOLCHAIN: 'local', GOWORK: 'off' };
let work;
const workDir = () => { if (!work) { work = fs.mkdtempSync(path.join(os.tmpdir(), 'login-messages-compatible-')); process.on('exit', () => fs.rmSync(work, { recursive: true, force: true })); } return work; };
const builds = new Map();
function build(name, dir, out) {
  if (!builds.has(name)) {
    builds.set(name, run('go', ['build', '-trimpath', '-o', path.join(workDir(), out), '.'], { cwd: dir, env: goEnv }).then(r => {
      assert.equal(r.code, 0, `go build of ${name} in ${dir} failed (${r.code}): ${r.out}`);
      return path.join(workDir(), out);
    }));
  }
  return builds.get(name);
}

// ------------------------------------------------------------------ fixtures

const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`;
function messagesAnswer(kind) {
  let out = sse('message_start', { message: { id: 'msg_fixture', type: 'message', role: 'assistant', model: MODEL, content: [], stop_reason: null, usage: { input_tokens: 12, output_tokens: 1 } } });
  if (kind === 'tool') {
    out += sse('content_block_start', { index: 0, content_block: { type: 'tool_use', id: TOOL_ID, name: 'read_file', input: {} } });
    out += sse('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ path: 'README.md' }) } });
  } else {
    out += sse('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    out += sse('content_block_delta', { index: 0, delta: { type: 'text_delta', text: FINAL_TEXT } });
  }
  out += sse('content_block_stop', { index: 0 });
  out += sse('message_delta', { delta: { stop_reason: kind === 'tool' ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 8 } });
  return out + sse('message_stop', {});
}
function chatAnswer() {
  const chunk = (delta, finish, extra = {}) => `data: ${JSON.stringify({ id: 'chatcmpl-fixture', object: 'chat.completion.chunk', model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`;
  return chunk({ role: 'assistant', content: 'Chat ' }, null) + chunk({ content: 'answer' }, null) + chunk({}, 'stop', { usage: { prompt_tokens: 10, completion_tokens: 2 } }) + 'data: [DONE]\n\n';
}

// kind: messages answers a tool_use first and the final text after a tool_result; chat answers a text.
async function fixtureServer(kind) {
  const records = [];
  const server = https.createServer({ key: KEY, cert: CERT }, async (req, res) => {
    const chunks = []; for await (const b of req) chunks.push(b);
    let body = null; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
    records.push({ path: req.url, headers: req.headers, body });
    const hasResult = JSON.stringify(body && body.messages || []).includes('tool_result');
    const text = kind === 'messages' ? messagesAnswer(hasResult ? 'text' : 'tool') : chatAnswer();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(text);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `https://127.0.0.1:${server.address().port}`;
  return { kind, records, url, close: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}

function state(world) {
  if (!world.lmc) world.lmc = { servers: {}, logins: {}, runs: {}, list: null };
  return world.lmc;
}
const server = (world, name) => { const s = state(world).servers[name]; assert.ok(s, `no ${name} fixture was started`); return s; };

// ------------------------------------------------------------------ steps

Given('login-messages-compatible: the kogen program is built and the machine has an empty home', async function () {
  const st = state(this);
  st.kogen = await build('kogen', path.join(ROOT, 'cli'), 'kogen');
  st.dir = fs.mkdtempSync(path.join(workDir(), 'machine-'));
  st.home = path.join(st.dir, 'home'); fs.mkdirSync(st.home);
  st.cwd = path.join(st.dir, 'cwd'); fs.mkdirSync(st.cwd);
});

Given('login-messages-compatible: a {word} fixture server is listening on a local HTTPS port', async function (kind) {
  const st = state(this);
  st.servers[kind] = await fixtureServer(kind);
  if (!st.closers) { st.closers = []; }
  st.closers.push(st.servers[kind].close);
});

When('login-messages-compatible: kogen provider login {word} is run with the {word} fixture base URL and the fake key {string}', async function (name, fixture, key) {
  const st = state(this);
  const env = { PATH: process.env.PATH, HOME: st.home };
  st.logins[name] = { key, ...(await run(st.kogen, ['provider', 'login', name], { cwd: st.cwd, env, input: `${server(this, fixture).url}\n${key}\n` })) };
});

When('login-messages-compatible: a role with provider {word} for the {word} fixture is run', async function (name, fixture) {
  const st = state(this);
  const driver = await build('driver', DRIVER, 'driver');
  const req = path.join(st.dir, `${name}-request.json`), receipt = path.join(st.dir, `${name}-receipt.json`);
  fs.rmSync(receipt, { force: true });
  fs.writeFileSync(req, JSON.stringify({ home: st.home, provider: name, model: MODEL, effort: 'default', base_url: server(this, fixture).url, cert_pem: CERT }));
  const r = await run(driver, [req, receipt], { cwd: st.cwd, env: { PATH: process.env.PATH } });
  assert.equal(r.code, 0, `the role driver failed (${r.code}): ${r.out}`);
  st.runs[name] = JSON.parse(fs.readFileSync(receipt, 'utf8')).results;
});

When('login-messages-compatible: kogen provider list is run', async function () {
  const st = state(this);
  st.list = await run(st.kogen, ['provider', 'list'], { cwd: st.cwd, env: { PATH: process.env.PATH, HOME: st.home } });
});

const loginOf = (world, name) => { const l = state(world).logins[name]; assert.ok(l, `kogen provider login ${name} was not run`); return l; };

Then('login-messages-compatible: the {word} login exits 0 and prints neither key nor credential contents', function (name) {
  const l = loginOf(this, name);
  assert.equal(l.code, 0, `kogen provider login ${name} exited ${l.code}: ${l.out}`);
  assert.ok(!l.out.includes(l.key), `kogen provider login ${name} printed its key`);
});

Then('login-messages-compatible: the {word} fixture received {int} streamed requests, all at {string} with the header {string} equal to {string}', function (fixture, count, wirePath, header, value) {
  const s = server(this, fixture);
  assert.deepEqual(s.records.map(r => r.path), Array(count).fill(wirePath), `requests received by the ${fixture} fixture`);
  for (const r of s.records) {
    assert.equal(r.body && r.body.stream, true, `a request to ${wirePath} was not streamed`);
    assert.equal(r.headers[header], value, `header ${header} of a request to ${wirePath}`);
  }
});

Then('login-messages-compatible: the {word} fixture received requests with the header {string} equal to {string} and no request with the other key', function (fixture, header, value) {
  const s = server(this, fixture);
  assert.ok(s.records.length > 0, `the ${fixture} fixture received no request`);
  for (const r of s.records) {
    assert.equal(r.headers[header], value, `header ${header} of a request to ${r.path}`);
    assert.ok(!JSON.stringify(r.headers).replace(value, '').includes('FAKE-'), `a request to ${r.path} carried another fake key`);
  }
});

Then('login-messages-compatible: the first answer was a streamed tool_use and the second request carried its tool_result', function () {
  const s = server(this, 'messages');
  assert.equal(s.records.length, 2, 'the messages fixture should have received two requests');
  const run1 = state(this).runs['messages-compatible'];
  const call = run1[0].items.find(i => i.type === 'function_call');
  assert.ok(call, `the first answer had no tool call: ${JSON.stringify(run1[0])}`);
  assert.equal(call.call_id, TOOL_ID);
  const second = JSON.stringify(s.records[1].body.messages);
  assert.ok(second.includes('"tool_result"') && second.includes(TOOL_ID), `the second request did not carry the tool_result for ${TOOL_ID}: ${second}`);
});

Then('login-messages-compatible: the role finished with the final text {string}', function (text) {
  const results = state(this).runs['messages-compatible'];
  assert.ok(results && results.length === 2, `the role made ${results && results.length} calls`);
  const last = results[1];
  assert.equal(last.outcome, 'completed', last.detail);
  const got = last.items.flatMap(i => i.content || []).filter(c => c.type === 'output_text').map(c => c.text).join('');
  assert.equal(got, text);
});

Then('login-messages-compatible: the {word} role finished with a final text', function (name) {
  const results = state(this).runs[name];
  assert.ok(results && results.length >= 1, `no ${name} role run`);
  const last = results[results.length - 1];
  assert.equal(last.outcome, 'completed', last.detail);
  const got = last.items.flatMap(i => i.content || []).filter(c => c.type === 'output_text').map(c => c.text).join('');
  assert.ok(got.length > 0, `the ${name} role returned no text`);
});

Then('login-messages-compatible: the {word} role run failed with a message containing {string}', function (name, text) {
  const results = state(this).runs[name];
  assert.ok(results && results.length === 1, `the ${name} role made ${results && results.length} calls`);
  assert.notEqual(results[0].outcome, 'completed', 'the role completed without a saved login');
  assert.ok(results[0].detail.includes(text), `the failure is ${results[0].outcome}: ${results[0].detail}`);
});

Then('login-messages-compatible: the {word} fixture received no request', function (fixture) {
  assert.deepEqual(server(this, fixture).records.map(r => r.path), [], `the ${fixture} fixture received requests`);
});

Then('login-messages-compatible: the kogen provider list output has a messages-compatible line with the login state and the word experimental', function () {
  const l = state(this).list;
  assert.equal(l.code, 0, l.out);
  const line = l.out.split('\n').find(x => x.startsWith('messages-compatible: '));
  assert.ok(line, `no messages-compatible line in:\n${l.out}`);
  assert.ok(line.includes('key saved') && line.includes('experimental'), line);
});

Then('login-messages-compatible: the kogen provider list output has an openai-compatible line saying key saved without experimental and no messages-compatible line', function () {
  const l = state(this).list;
  assert.equal(l.code, 0, l.out);
  const lines = l.out.split('\n');
  const line = lines.find(x => x.startsWith('openai-compatible: '));
  assert.ok(line, `no openai-compatible line in:\n${l.out}`);
  assert.ok(line.includes('key saved') && !line.includes('experimental'), line);
  assert.deepEqual(lines.filter(x => x.startsWith('messages-compatible: ') || x.startsWith('states messages-compatible')), [], 'a messages-compatible state line appeared without a login');
});

Then('login-messages-compatible: the fake key {string} appears in no output of the login or the list', function (key) {
  const st = state(this);
  assert.ok(st.list, 'kogen provider list was not run');
  assert.ok(!st.list.out.includes(key), 'kogen provider list printed the key');
  for (const [name, l] of Object.entries(st.logins)) assert.ok(!l.out.includes(key), `kogen provider login ${name} printed the key`);
});

After(async function () {
  const st = this.lmc;
  if (st && st.closers) for (const close of st.closers) await close();
});
