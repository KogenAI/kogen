const { spawnSync } = require('node:child_process');
const path = require('node:path');
const assert = require('node:assert/strict');
const driver = path.join(__dirname, 'acceptance-path-hide-binaries-preserve-shell__driver', 'path.cjs');

function run(layout, control) {
  const args = [driver, layout];
  if (control) args.push(control);
  return spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 30000 });
}
function verify(r, expected) {
  assert.ifError(r.error);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(r.stdout, expected + '\n');
}

if (require.main === module) {
  try {
    verify(run(process.argv[2], process.argv[3]), process.argv[4]);
  } catch (error) {
    if (error.code !== 'ERR_ASSERTION') throw error;
    console.log('observation rejected');
    process.exitCode = 1;
  }
} else {
  const { Given, When, Then } = require('@cucumber/cucumber');
  Given('acceptance-path-hide-binaries-preserve-shell: a {string} tool layout', function (layout) {
    this.pathFixtureLayout = layout;
  });
  When('acceptance-path-hide-binaries-preserve-shell: the world hides the selected names', function () {
    this.pathFixtureResult = run(this.pathFixtureLayout);
  });
  Then('acceptance-path-hide-binaries-preserve-shell: a fresh command reports', function (expected) {
    verify(this.pathFixtureResult, expected);
  });
}
