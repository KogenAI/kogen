'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const fx = require('../../features/steps/publish-exact-qualified-release-archives__driver/fixture.cjs');
const entry = path.resolve('packaging/publish-release.cjs');
(async () => {
  const world = fx.makeWorld();
  try {
    for (const kind of ['bad-zip', 'stale-draft', 'wrong-candidate', 'extra-proof-key']) {
      const c = fx.buildCase(world);
      let server;
      try {
        if (kind === 'bad-zip') c.state.zip = Buffer.from('broken');
        if (kind === 'wrong-candidate' || kind === 'extra-proof-key') {
          const file = path.join(c.dir, 'manifest.json');
          const manifest = JSON.parse(fs.readFileSync(file));
          if (kind === 'wrong-candidate') { manifest.candidate.tag = 'candidate-v9'; c.state.run.head_branch = 'candidate-v9'; }
          else manifest.proofs['linux-x86_64'].extra = true;
          fs.writeFileSync(file, JSON.stringify(manifest));
          execFileSync('git', ['-C', c.repo, '-c', 'gpg.program=gpg', '-c', `user.signingkey=${world.signer.fpr}`, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'tag', '-f', '-s', '-F', file, fx.VERSION], { env: { ...process.env, GNUPGHOME: world.home }, stdio: 'ignore' });
        }
        server = await fx.startServer(c.state);
        if (kind === 'stale-draft') server.preload([fx.NAMES[0], 'extra'], { [fx.NAMES[0]]: Buffer.from('stale'), extra: Buffer.from('extra') });
        const result = await fx.run(process.execPath, [entry, 'publish', '--tag', fx.VERSION], { cwd: c.repo, env: { ...process.env, GITHUB_TOKEN: fx.TOKEN, GITHUB_REPOSITORY: fx.REPO, GITHUB_API_URL: server.base, GITHUB_SHA: c.source } });
        if (kind === 'stale-draft') {
          assert.equal(result.code, 0, result.output);
          assert.deepEqual(server.assets(), c.hashes);
        } else {
          assert.equal(result.code, 1, result.output);
          assert.match(result.output, new RegExp(`refused: ${{'bad-zip':'asset','wrong-candidate':'manifest','extra-proof-key':'proof'}[kind]}:`));
          assert.equal(c.state.events.filter(e => e.path.includes('/releases')).length, 0);
        }
      } finally { if (server) await server.close(); fs.rmSync(c.dir, { recursive: true, force: true }); }
    }
  } finally { fx.dropWorld(world); }
})().catch(err => { console.error(err); process.exitCode = 1; });
