const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');

const merged = process.argv[2] === 'merged';
const selected = merged ? ['node', 'go'] : ['node'];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kogen-path-'));
const usrBin = path.join(root, 'usr/bin');
const bin = path.join(root, 'bin');
function install(name, body) {
  fs.writeFileSync(path.join(usrBin, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
}
function observe(env) {
  const lines = selected.map(name => `if command -v ${name} >/dev/null; then echo '${name} found'; else echo '${name} missing'; fi`);
  lines.push(merged ? `printf 'payload\\n' | sh -c 'cat'` : 'git --version');
  return spawnSync('/bin/sh', ['-c', lines.join('\n')], { cwd: root, env, encoding: 'utf8', timeout: 5000 });
}
try {
  fs.mkdirSync(usrBin, { recursive: true });
  if (merged) {
    fs.symlinkSync('usr/bin', bin);
    install('sh', 'echo "fixture sh"; exec /bin/sh "$@"');
    install('cat', 'echo "fixture cat"; exec /bin/cat "$@"');
  } else {
    install('git', 'echo "fixture git"');
  }
  for (const name of selected) install(name, 'exit 0');
  const control = process.argv[3];
  let env;
  if (control) {
    if (control === 'good') for (const name of selected) fs.unlinkSync(path.join(usrBin, name));
    env = { PATH: usrBin };
  } else {
    // Load the suite World in an isolated Node, without registering its hooks in the Intent runner.
    const load = createRequire(path.resolve('test/acceptance/support/world.js'));
    const id = load.resolve('@cucumber/cucumber');
    require.cache[id] = { id, loaded: true, exports: { World: class {}, setWorldConstructor() {}, setDefaultTimeout() {} } };
    const { AcceptanceWorld } = load('./world.js');
    const world = new AcceptanceWorld({});
    Object.assign(world, { workspace: root, tempDir: root, home: root, toolPath: usrBin, prefix: root });
    const before = observe(world.env());
    const found = selected.map(name => name + ' found\n').join('');
    const peers = merged ? 'fixture sh\nfixture cat\npayload\n' : 'fixture git\n';
    assert.equal(before.status, 0, before.stderr);
    assert.equal(before.stdout, found + peers);
    for (const name of selected) world.hiddenPrograms.add(name);
    env = world.env();
  }
  const result = observe(env);
  if (result.error) throw result.error;
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(root, { force: true, recursive: true });
}
