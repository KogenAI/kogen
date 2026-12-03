'use strict';
// Offline world for the release uploader: throwaway GPG keys, a signed-tag git repository, and a fake GitHub API.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync, spawn } = require('node:child_process');

const VERSION = 'v7.7.7';
const CANDIDATE = 'candidate-v7.7.7';
const REPO = 'acme/kogen-fixture';
const TOKEN = 'fixture-job-token';
const RUN_ID = 424242;
const ARTIFACT_ID = 777001;
const TARGETS = ['darwin-arm64', 'darwin-x86_64', 'linux-x86_64', 'linux-arm64'];
const NAMES = [...TARGETS.map(t => `kogen-${VERSION}-${t}.tar.gz`), 'SHA256SUMS', 'install-kogen.sh'];
const PROOF_PLATFORMS = ['linux-x86_64', 'darwin-arm64'];

const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const tmp = label => fs.mkdtempSync(`/tmp/pxq-${label}-`);

function gpg(home, args, input) {
  return execFileSync('gpg', ['--homedir', home, '--batch', '--no-tty', '--pinentry-mode', 'loopback', '--passphrase', '', ...args], { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });
}
function makeKey(home, uid) {
  gpg(home, ['--quick-gen-key', uid, 'ed25519', 'sign', 'never']);
  const out = gpg(home, ['--with-colons', '--list-keys', uid]);
  const fpr = out.split('\n').find(l => l.startsWith('fpr:')).split(':')[9];
  return { fpr, pub: gpg(home, ['--armor', '--export', fpr]) };
}
function makeWorld() {
  const home = tmp('gpg');
  fs.chmodSync(home, 0o700);
  return { home, signer: makeKey(home, 'Release Owner <owner@example.invalid>'), other: makeKey(home, 'Someone Else <else@example.invalid>') };
}
function dropWorld(world) {
  try { execFileSync('gpgconf', ['--homedir', world.home, '--kill', 'gpg-agent'], { stdio: 'ignore' }); } catch { /* agent already gone */ }
  fs.rmSync(world.home, { recursive: true, force: true });
}

function zipOf(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name);
    const packed = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt16LE(0x21, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(packed.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, packed);
    centrals.push(ch, n);
    offset += 30 + n.length + packed.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

// defect: undefined (a valid set) or one of the names handled below.
function buildCase(world, defect) {
  const dir = tmp('case');
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, 'packaging'), { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...a], { encoding: 'utf8', env: { ...process.env, GNUPGHOME: world.home } });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'README.md'), 'first\n');
  git('add', '-A'); git('commit', '-q', '-m', 'first');
  const first = git('rev-parse', 'HEAD').trim();
  fs.writeFileSync(path.join(repo, 'packaging/release-signer.asc'), world.signer.pub);
  git('add', '-A'); git('commit', '-q', '-m', 'second');
  const source = git('rev-parse', 'HEAD').trim();

  const files = {};
  for (const n of NAMES) files[n] = Buffer.from(`fixture bytes of ${n}\n`);
  const hashes = Object.fromEntries(NAMES.map(n => [n, sha(files[n])]));
  const proofs = {};
  for (const platform of PROOF_PLATFORMS) {
    const archive = `kogen-${VERSION}-${platform}.tar.gz`;
    const body = JSON.stringify({ platform, version: VERSION, source, archive, archive_sha256: hashes[archive], result: platform === 'linux-x86_64' && defect === 'linux-proof-not-pass' ? 'fail' : 'pass' }, null, 2) + '\n';
    proofs[platform] = { digest: sha(Buffer.from(body)), proof: Buffer.from(body).toString('base64') };
  }
  if (defect === 'missing-darwin-proof') delete proofs['darwin-arm64'];
  const manifest = {
    version: VERSION,
    source: defect === 'wrong-source' ? first : source,
    candidate: { tag: CANDIDATE, run_id: RUN_ID, artifact_id: ARTIFACT_ID },
    files: hashes,
    proofs,
  };
  if (defect === 'unexpected-manifest-field') manifest.note = 'extra';
  const msg = path.join(dir, 'manifest.json');
  fs.writeFileSync(msg, JSON.stringify(manifest, null, 2) + '\n');
  if (defect === 'unsigned-tag') git('tag', '-a', '-F', msg, '--cleanup=verbatim', VERSION);
  else git('-c', `user.signingkey=${defect === 'wrong-signer' ? world.other.fpr : world.signer.fpr}`, '-c', 'gpg.program=gpg', 'tag', '-s', '-F', msg, '--cleanup=verbatim', VERSION);

  const served = { ...files };
  if (defect === 'tampered-asset') served[`kogen-${VERSION}-linux-x86_64.tar.gz`] = Buffer.from('tampered bytes\n');
  const state = {
    run: {
      id: RUN_ID, path: defect === 'wrong-workflow' ? '.github/workflows/other.yml' : '.github/workflows/release.yml', event: 'push', status: 'completed', conclusion: 'success',
      head_branch: CANDIDATE, head_sha: defect === 'wrong-run' ? first : source,
      repository: { full_name: REPO }, head_repository: { full_name: defect === 'foreign-repository' ? 'mallory/fork' : REPO },
    },
    artifact: { id: ARTIFACT_ID, name: 'release', expired: false, workflow_run: { id: defect === 'wrong-artifact' ? RUN_ID + 1 : RUN_ID, head_sha: source, head_branch: CANDIDATE } },
    zip: zipOf(NAMES.map(name => ({ name, data: served[name] }))),
    releases: [],
    events: [],
    nextId: 100,
  };
  return { dir, repo, source, hashes, files, state, defect };
}

// Fake GitHub REST API for REPO; every request must carry the job token. Records one event per request.
function startServer(state) {
  const assetBytes = new Map();
  const find = id => state.releases.find(r => r.id === Number(id));
  const view = r => ({ id: r.id, tag_name: r.tag_name, draft: r.draft, upload_url: r.upload_url, assets: r.assets.map(a => ({ id: a.id, name: a.name, size: a.size, digest: `sha256:${a.sha}` })) });
  let base = '';
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      const p = url.pathname;
      const auth = req.headers.authorization;
      const authorized = auth === `Bearer ${TOKEN}` || auth === `token ${TOKEN}`;
      const event = { method: req.method, path: req.url, authorized: p.startsWith('/blob/') ? true : authorized };
      if (req.method !== 'GET' && !p.includes('/assets') && body.length) { try { event.body = JSON.parse(body.toString()); } catch { /* not JSON */ } }
      state.events.push(event);
      const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (p.startsWith('/blob/')) { res.writeHead(200, { 'content-type': 'application/zip' }); return res.end(state.zip); }
      if (!authorized) return json(401, { message: 'Bad credentials' });
      const r = `/repos/${REPO}`;
      let m;
      if (req.method === 'GET' && p === `${r}/actions/runs/${RUN_ID}`) return json(200, state.run);
      if (req.method === 'GET' && p === `${r}/actions/artifacts/${ARTIFACT_ID}`) return json(200, state.artifact);
      if (req.method === 'GET' && p === `${r}/actions/artifacts/${ARTIFACT_ID}/zip`) { res.writeHead(302, { location: `${base}/blob/artifact.zip` }); return res.end(); }
      if (req.method === 'GET' && p === `${r}/releases`) return json(200, state.releases.map(view));
      if (req.method === 'POST' && p === `${r}/releases`) {
        const input = JSON.parse(body.toString());
        const id = state.nextId++;
        const rel = { id, tag_name: input.tag_name, draft: input.draft === true, assets: [], upload_url: `${base}/uploads${r}/releases/${id}/assets{?name,label}` };
        state.releases.push(rel);
        return json(201, view(rel));
      }
      if ((m = p.match(new RegExp(`^/uploads${r}/releases/(\\d+)/assets$`))) && req.method === 'POST') {
        const rel = find(m[1]);
        const name = url.searchParams.get('name');
        if (rel.assets.some(a => a.name === name)) return json(422, { message: 'already_exists' });
        const asset = { id: state.nextId++, name, size: body.length, sha: sha(body) };
        assetBytes.set(asset.id, body);
        rel.assets.push(asset);
        return json(201, { id: asset.id, name, size: body.length, digest: `sha256:${asset.sha}` });
      }
      if ((m = p.match(new RegExp(`^${r}/releases/assets/(\\d+)$`)))) {
        const id = Number(m[1]);
        if (req.method === 'DELETE') { for (const rel of state.releases) rel.assets = rel.assets.filter(a => a.id !== id); assetBytes.delete(id); res.writeHead(204); return res.end(); }
        if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(assetBytes.get(id)); }
      }
      if ((m = p.match(new RegExp(`^${r}/releases/(\\d+)$`)))) {
        const rel = find(m[1]);
        if (!rel) return json(404, { message: 'Not Found' });
        if (req.method === 'GET') return json(200, view(rel));
        if (req.method === 'PATCH') { const input = JSON.parse(body.toString()); if (typeof input.draft === 'boolean') rel.draft = input.draft; return json(200, view(rel)); }
      }
      return json(404, { message: `no route ${req.method} ${p}` });
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    base = `http://127.0.0.1:${server.address().port}`;
    resolve({
      base,
      close: () => new Promise(r => server.close(r)),
      preload: (names, files) => {
        const id = state.nextId++;
        const rel = { id, tag_name: VERSION, draft: true, assets: [], upload_url: `${base}/uploads/repos/${REPO}/releases/${id}/assets{?name,label}` };
        for (const n of names) { const asset = { id: state.nextId++, name: n, size: files[n].length, sha: sha(files[n]) }; assetBytes.set(asset.id, files[n]); rel.assets.push(asset); }
        state.releases.push(rel);
      },
      assets: () => Object.fromEntries(state.releases.flatMap(r => r.assets.map(a => [a.name, a.sha]))),
    });
  }));
}

function run(cmd, args, { cwd, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', b => { output += b; });
    child.stderr.on('data', b => { output += b; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, output }));
  });
}

module.exports = { VERSION, CANDIDATE, REPO, TOKEN, RUN_ID, ARTIFACT_ID, NAMES, sha, tmp, makeWorld, dropWorld, buildCase, startServer, run };
