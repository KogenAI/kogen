'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const keys = ['NPM_CONFIG_PROGRESS', 'npm_config_progress', 'FORCE_COLOR', 'NO_COLOR'];
// Shell '-' expansion (not ':-') leaves a present empty value distinct from absence.
const sample = `sh -c 'printf "%s\\t%s\\t%s\\t%s\\n" ${keys.map(k => '"${' + k + '--}"').join(' ')}'`;
function compare(root, expected) {
  const observed = expected.map(([file]) => [file, ...fs.readFileSync(path.join(root, file), 'utf8').replace(/\n$/, '').split('\t')]);
  assert.deepEqual(observed, expected);
}
module.exports = { sample, compare };
// Exercise the same shell observer and file comparison without a Build or provider.
if (require.main === module) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'progress-control-'));
  try {
    const run = require('node:child_process').execFileSync;
    for (const [file, env] of [['clean', {}], ['resume', { NPM_CONFIG_PROGRESS: 'U', npm_config_progress: 'L' }]]) {
      fs.writeFileSync(path.join(dir, file), run('/bin/sh', ['-c', sample], { env: { PATH: process.env.PATH, NO_COLOR: '1', ...env } }));
    }
    fs.writeFileSync(path.join(dir, 'command'), run('/bin/sh', ['-c', `NPM_CONFIG_PROGRESS=C npm_config_progress=D ${sample}`], { env: { PATH: process.env.PATH, NO_COLOR: '1', NPM_CONFIG_PROGRESS: 'U', npm_config_progress: 'L' } }));
    if (process.argv[2] === 'bad') fs.writeFileSync(path.join(dir, 'command'), 'U\tL\t-\t1\n');
    try { compare(dir, [['clean', '-', '-', '-', '1'], ['resume', 'U', 'L', '-', '1'], ['command', 'C', 'D', '-', '1']]); console.log('matched child environments'); }
    catch (e) { if (e.code !== 'ERR_ASSERTION') throw e; console.error('child environment mismatch'); process.exitCode = 1; }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
