const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

test('make check decodes YAML scalars and prints only failed output before the ordered summary', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-runner-'));
  try {
    fs.copyFileSync('Makefile', path.join(dir, 'Makefile'));
    fs.cpSync('scripts', path.join(dir, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.kogen'));
    fs.writeFileSync(path.join(dir, '.kogen/project.yaml'), String.raw`version: 1
commands:
  setup:
    - run: exit 99
  checks:
    - name: plain
      run: printf hidden # YAML comment
    - name: single
      run: 'printf ''out\nerr''; printf ''stderr'' >&2; exit 2'
    - name: double
      run: "printf \"\u0068idden\"; touch later"
  acceptance:
    run: exit 99
`);
    const result = spawnSync('make', ['check'], { cwd: dir, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    const failed = "printf 'out\\nerr'; printf 'stderr' >&2; exit 2";
    assert.equal(result.stdout, [
      `== FAIL ${failed}`,
      'out',
      'errstderr',
      'check summary:',
      'PASS printf hidden',
      `FAIL ${failed}`,
      'PASS printf "hidden"; touch later',
      '',
    ].join('\n'));
    assert.ok(fs.existsSync(path.join(dir, 'later')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
