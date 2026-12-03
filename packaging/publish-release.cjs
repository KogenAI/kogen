'use strict';
// Publish the exact qualified candidate archives for a signed final tag, or download a candidate artifact.
//   node packaging/publish-release.cjs publish --tag "$GITHUB_REF_NAME"
//   node packaging/publish-release.cjs download <run-id> <artifact-id> <source> <output-dir>
// Plain Node 24: built-in fetch, zlib, crypto and child_process only.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');

const TARGETS = ['darwin-arm64', 'darwin-x86_64', 'linux-x86_64', 'linux-arm64'];
const PROOF_PLATFORMS = ['linux-x86_64', 'darwin-arm64'];
const WORKFLOW_PATH = '.github/workflows/release.yml';
const namesFor = version => [...TARGETS.map(t => `kogen-${version}-${t}.tar.gz`), 'SHA256SUMS', 'install-kogen.sh'];
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const isSha256 = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameKeys = (obj, keys) => isObject(obj) && Object.keys(obj).length === keys.length && keys.every(k => k in obj);

class Refused extends Error {
  constructor(check, detail) { super(`${check}: ${detail}`); this.check = check; this.detail = detail; }
}
const refuse = (check, detail) => { throw new Refused(check, detail); };
function usage(detail) {
  process.stderr.write(`publish-release: ${detail}\nusage: publish-release.cjs publish --tag <tag>\n       publish-release.cjs download <run-id> <artifact-id> <source> <output-dir>\n`);
  process.exit(2);
}

const API = () => (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const repoPath = () => `/repos/${process.env.GITHUB_REPOSITORY}`;

async function api(token, check, method, p, { body, accept, contentType } = {}) {
  const headers = { Authorization: `Bearer ${token}`, Accept: accept || 'application/vnd.github+json' };
  if (contentType) headers['Content-Type'] = contentType;
  const res = await fetch(`${API()}${p}`, { method, headers, body });
  if (!res.ok) refuse(check, `${method} ${p} returned ${res.status}`);
  return res;
}
const getJSON = async (token, check, p) => (await api(token, check, 'GET', p)).json();

// The artifact zip endpoint redirects to blob storage; the credential goes only to the API itself.
async function fetchZip(token, p) {
  let res = await fetch(`${API()}${p}`, { headers: { Authorization: `Bearer ${token}` }, redirect: 'manual' });
  if ([301, 302, 303, 307, 308].includes(res.status)) {
    const location = res.headers.get('location');
    if (!location) refuse('asset', 'artifact zip redirect without a location');
    res = await fetch(new URL(location, `${API()}${p}`));
  }
  if (!res.ok) refuse('asset', `GET ${p} returned ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Minimal zip reader: stored or deflated entries, read through the central directory.
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65535; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('no end-of-central-directory record');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('bad central directory entry');
    const method = buf.readUInt16LE(off + 10);
    const packedSize = buf.readUInt32LE(off + 20);
    const size = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const packed = buf.subarray(start, start + packedSize);
    let data;
    if (method === 0) data = packed;
    else if (method === 8) data = zlib.inflateRawSync(packed);
    else throw new Error(`unsupported compression method ${method} for ${name}`);
    if (data.length !== size) throw new Error(`size mismatch for ${name}`);
    if (entries.has(name)) throw new Error(`duplicate entry ${name}`);
    entries.set(name, Buffer.from(data));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function checkZip(entries, version, hashes) {
  const names = namesFor(version);
  for (const name of entries.keys()) {
    if (name.includes('/') || name.includes('\\')) refuse('asset', `path separator in zip entry ${name}`);
  }
  if (entries.size !== names.length || names.some(n => !entries.has(n))) {
    refuse('asset', `zip must hold exactly ${names.join(', ')}; got ${[...entries.keys()].join(', ')}`);
  }
  if (hashes) {
    for (const n of names) {
      if (sha256(entries.get(n)) !== hashes[n]) refuse('asset', `sha256 mismatch for ${n}`);
    }
  }
}

function checkRun(run, source, candidateTag) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (run.repository?.full_name !== repo || run.head_repository?.full_name !== repo) {
    refuse('repository', `candidate run belongs to ${run.repository?.full_name} / ${run.head_repository?.full_name}, not ${repo}`);
  }
  if (String(run.path).split('@')[0] !== WORKFLOW_PATH || run.event !== 'push') {
    refuse('workflow', `candidate run path ${run.path} event ${run.event} is not a push of ${WORKFLOW_PATH}`);
  }
  if (run.status !== 'completed' || run.conclusion !== 'success') {
    refuse('run', `candidate run is ${run.status}/${run.conclusion}, not completed/success`);
  }
  if (candidateTag !== undefined && run.head_branch !== candidateTag) {
    refuse('run', `candidate run head_branch ${run.head_branch} is not ${candidateTag}`);
  }
  if (run.head_sha !== source) refuse('run', `candidate run head_sha ${run.head_sha} is not ${source}`);
}

async function fetchArtifact(token, runId, artifactId) {
  const artifact = await getJSON(token, 'artifact', `${repoPath()}/actions/artifacts/${artifactId}`);
  if (artifact.expired) refuse('artifact', `artifact ${artifactId} is expired`);
  if (artifact.name !== 'release') refuse('artifact', `artifact ${artifactId} is named ${artifact.name}, not release`);
  if (artifact.workflow_run?.id !== Number(runId)) {
    refuse('artifact', `artifact ${artifactId} belongs to run ${artifact.workflow_run?.id}, not ${runId}`);
  }
  return artifact;
}

// Checks 1-4: the signed tag in this checkout and its strict manifest.
function readSignedManifest(tag) {
  const ref = `refs/tags/${tag}`;
  let type;
  try { type = execFileSync('git', ['cat-file', '-t', ref], { encoding: 'utf8' }).trim(); }
  catch { refuse('signature', `${ref} does not exist in this checkout`); }
  if (type !== 'tag') refuse('signature', `${ref} is not an annotated tag object`);
  const object = execFileSync('git', ['cat-file', 'tag', ref], { encoding: 'utf8' });
  const body = object.slice(object.indexOf('\n\n') + 2);
  const sig = body.indexOf('-----BEGIN PGP SIGNATURE-----');
  if (sig < 0) refuse('signature', `${ref} carries no GPG signature`);

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-release-gpg-'));
  fs.chmodSync(home, 0o700);
  try {
    const signer = path.resolve('packaging/release-signer.asc');
    execFileSync('gpg', ['--homedir', home, '--batch', '--no-tty', '--import', signer], { stdio: 'pipe' });
    execFileSync('git', ['verify-tag', ref], { env: { ...process.env, GNUPGHOME: home }, stdio: 'pipe' });
  } catch {
    refuse('signer', `signature on ${ref} is not valid for packaging/release-signer.asc`);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }

  let manifest;
  try { manifest = JSON.parse(body.slice(0, sig)); }
  catch { refuse('manifest', 'tag message is not one JSON object'); }
  if (!isObject(manifest) || !sameKeys(manifest, ['version', 'source', 'candidate', 'files', 'proofs'])) {
    refuse('manifest', 'tag message must have exactly the keys version, source, candidate, files, proofs');
  }
  if (manifest.version !== tag) refuse('manifest', `version ${manifest.version} is not the tag ${tag}`);
  if (!sameKeys(manifest.candidate, ['tag', 'run_id', 'artifact_id'])) {
    refuse('manifest', 'candidate must have exactly the keys tag, run_id, artifact_id');
  }
  if (manifest.candidate.tag !== `candidate-${tag}`) refuse('manifest', 'candidate.tag must be candidate- plus the final tag');
  const names = namesFor(tag);
  if (!sameKeys(manifest.files, names)) refuse('manifest', `files must be exactly ${names.join(', ')}`);
  for (const n of names) if (!isSha256(manifest.files[n])) refuse('manifest', `files.${n} is not lowercase sha256 hex`);

  const tagCommit = execFileSync('git', ['rev-parse', `${ref}^{commit}`], { encoding: 'utf8' }).trim();
  if (manifest.source !== tagCommit) refuse('source', `manifest.source ${manifest.source} is not the tagged commit ${tagCommit}`);
  if (manifest.source !== process.env.GITHUB_SHA) refuse('source', `manifest.source ${manifest.source} is not GITHUB_SHA ${process.env.GITHUB_SHA}`);
  return manifest;
}

function checkProofs(manifest) {
  if (!sameKeys(manifest.proofs, PROOF_PLATFORMS)) {
    refuse('proof', `proofs must have exactly the keys ${PROOF_PLATFORMS.join(', ')}`);
  }
  for (const platform of PROOF_PLATFORMS) {
    const entry = manifest.proofs[platform];
    if (!sameKeys(entry, ['digest', 'proof']) || !isSha256(entry.digest) || typeof entry.proof !== 'string') {
      refuse('proof', `${platform} proof must carry digest and proof`);
    }
    const bytes = Buffer.from(entry.proof, 'base64');
    if (sha256(bytes) !== entry.digest) refuse('proof', `${platform} proof digest does not match its bytes`);
    let proof;
    try { proof = JSON.parse(bytes.toString('utf8')); }
    catch { refuse('proof', `${platform} proof is not JSON`); }
    const archive = `kogen-${manifest.version}-${platform}.tar.gz`;
    if (!isObject(proof) || proof.platform !== platform || proof.version !== manifest.version || proof.source !== manifest.source) {
      refuse('proof', `${platform} proof does not match the manifest platform, version and source`);
    }
    if (proof.archive !== archive || proof.archive_sha256 !== manifest.files[archive]) {
      refuse('proof', `${platform} proof does not bind ${archive} to its manifest hash`);
    }
    if (proof.result !== 'pass') refuse('proof', `${platform} proof result is ${proof.result}, not pass`);
  }
}

async function publish(tag) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) usage('GITHUB_TOKEN is not set');
  const manifest = readSignedManifest(tag);
  const { candidate } = manifest;
  const run = await getJSON(token, 'run', `${repoPath()}/actions/runs/${candidate.run_id}`);
  checkRun(run, manifest.source, candidate.tag);
  await fetchArtifact(token, candidate.run_id, candidate.artifact_id);
  let entries;
  try { entries = readZip(await fetchZip(token, `${repoPath()}/actions/artifacts/${candidate.artifact_id}/zip`)); }
  catch (err) { if (err instanceof Refused) throw err; refuse('asset', `invalid artifact zip: ${err.message}`); }
  checkZip(entries, manifest.version, manifest.files);
  checkProofs(manifest);

  // Every check passed; only now is a release read or written.
  const releases = await getJSON(token, 'release', `${repoPath()}/releases?per_page=100`);
  let release = releases.find(r => r.tag_name === tag);
  if (release && !release.draft) refuse('release', `a published release already exists for ${tag}`);
  if (!release) {
    release = await (await api(token, 'release', 'POST', `${repoPath()}/releases`, {
      body: JSON.stringify({ tag_name: tag, name: tag, draft: true }), contentType: 'application/json',
    })).json();
  }
  const names = namesFor(manifest.version);
  const kept = new Map();
  for (const asset of release.assets) {
    let matches = false;
    if (names.includes(asset.name) && !kept.has(asset.name)) {
      const existing = await api(token, 'asset', 'GET', `${repoPath()}/releases/assets/${asset.id}`, { accept: 'application/octet-stream' });
      matches = sha256(Buffer.from(await existing.arrayBuffer())) === manifest.files[asset.name];
    }
    if (matches) kept.set(asset.name, asset.id);
    else await api(token, 'release', 'DELETE', `${repoPath()}/releases/assets/${asset.id}`);
  }
  const uploadBase = String(release.upload_url).replace(/\{.*$/, '');
  for (const n of names) {
    if (kept.has(n)) continue;
    const res = await fetch(`${uploadBase}?name=${encodeURIComponent(n)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
      body: entries.get(n),
    });
    if (!res.ok) refuse('release', `upload of ${n} returned ${res.status}`);
    kept.set(n, (await res.json()).id);
  }
  for (const n of names) {
    const res = await api(token, 'asset', 'GET', `${repoPath()}/releases/assets/${kept.get(n)}`, { accept: 'application/octet-stream' });
    if (sha256(Buffer.from(await res.arrayBuffer())) !== manifest.files[n]) {
      refuse('asset', `uploaded asset ${n} does not match the manifest hash`);
    }
  }
  await api(token, 'release', 'PATCH', `${repoPath()}/releases/${release.id}`, {
    body: JSON.stringify({ draft: false }), contentType: 'application/json',
  });
  process.stdout.write(`published ${tag}\n`);
}

function readCredential() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    const out = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    if (out) return out;
  } catch { /* no stored gh login */ }
  process.stderr.write('publish-release: no GitHub read credential: set GH_TOKEN or sign in with gh yourself\n');
  process.exit(1);
}

async function download(runId, artifactId, source, outDir) {
  const token = readCredential();
  const run = await getJSON(token, 'run', `${repoPath()}/actions/runs/${runId}`);
  if (typeof run.head_branch !== 'string' || !run.head_branch.startsWith('candidate-')) {
    refuse('run', `candidate run head_branch ${run.head_branch} is not a candidate tag`);
  }
  checkRun(run, source, run.head_branch);
  await fetchArtifact(token, runId, artifactId);
  let entries;
  try { entries = readZip(await fetchZip(token, `${repoPath()}/actions/artifacts/${artifactId}/zip`)); }
  catch (err) { if (err instanceof Refused) throw err; refuse('asset', `invalid artifact zip: ${err.message}`); }
  const version = run.head_branch.slice('candidate-'.length);
  checkZip(entries, version);
  fs.mkdirSync(outDir, { recursive: true });
  for (const n of namesFor(version)) {
    fs.writeFileSync(path.join(outDir, n), entries.get(n));
    process.stdout.write(`${sha256(entries.get(n))}  ${n}\n`);
  }
}

async function main(argv) {
  if (!process.env.GITHUB_REPOSITORY) usage('GITHUB_REPOSITORY is not set');
  const [cmd, ...rest] = argv;
  if (cmd === 'publish') {
    if (rest.length !== 2 || rest[0] !== '--tag' || !rest[1]) usage('publish takes --tag <tag>');
    await publish(rest[1]);
  } else if (cmd === 'download') {
    if (rest.length !== 4 || rest.some(a => !a)) usage('download takes <run-id> <artifact-id> <source> <output-dir>');
    await download(...rest);
  } else {
    usage(`unknown command ${cmd ?? ''}`.trim());
  }
}

main(process.argv.slice(2)).catch(err => {
  if (err instanceof Refused) process.stderr.write(`publish-release: refused: ${err.check}: ${err.detail}\n`);
  else process.stderr.write(`publish-release: ${err.message}\n`);
  process.exit(1);
});