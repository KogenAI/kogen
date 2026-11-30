const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, When, Then } = require('@cucumber/cucumber');

const P = 'test-build-context-canonical-paths: ';
const root = process.cwd();
const cliDir = path.join(root, 'cli');
const TESTS = [
  'TestRunRefusesBeforeAnythingStarts',
  'TestBuildContextRefusalNamesAbsolutePathWhenMissing',
  'TestBuildContextRefusalSaysNotARegularFile',
  'TestBuildContextRefusalStatesTheByteLimit',
  'TestBuildContextRefusalSeparatesBlankFromInvalidUtf8',
  'TestBuildContextAcceptsFileOfExactlyTheByteLimit',
];

// Each mutation changes one production behavior in a scratch copy of cli/main.go that is passed to
// go test through -overlay, so the checkout is never touched.
const MUTATIONS = {
  'a different cause text': ['return refuse("not found")', 'return refuse("missing")'],
  'exit code 3': ['sys.Fail("intent", "context_unavailable", err.Error(), 2)', 'sys.Fail("intent", "context_unavailable", err.Error(), 3)'],
  'a limit one byte short': ['len(data) <= 262144 && utf8.Valid(data)', 'len(data) < 262144 && utf8.Valid(data)'],
  'a path in a different directory': ['path := absFrom(cwd, file)', 'path := filepath.Join("/elsewhere", filepath.Base(file))'],
  'the aliased spelling of the working directory': [
    'job := engineJob{inv: inv, root: root}',
    'cwd = strings.Replace(cwd, os.Getenv("KOGEN_ACC_REAL"), os.Getenv("KOGEN_ACC_LINK"), 1)\n\tjob := engineJob{inv: inv, root: root}',
  ],
};

function scratch() {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ctx-canon-'));
}

// Runs the six existing focused tests of cli/run_test.go with TMPDIR set to tmpdir (or inherited
// when null), optionally with a mutated production main.go.
function goTest(tmpdir, mutation, extraEnv) {
  const env = { ...process.env, ...(extraEnv || {}) };
  if (tmpdir !== null) env.TMPDIR = tmpdir;
  const args = ['test', '-count=1', '-vet=off', '-v', '-run', '^(' + TESTS.join('|') + ')$'];
  if (mutation) {
    const [from, to] = MUTATIONS[mutation];
    const src = fs.readFileSync(path.join(cliDir, 'main.go'), 'utf8');
    assert.equal(src.split(from).length - 1, 1, `cli/main.go does not contain exactly one ${JSON.stringify(from)}`);
    const dir = scratch();
    const mutated = path.join(dir, 'main.go');
    fs.writeFileSync(mutated, src.replace(from, () => to));
    const overlay = path.join(dir, 'overlay.json');
    fs.writeFileSync(overlay, JSON.stringify({ Replace: { [path.join(cliDir, 'main.go')]: mutated } }));
    args.splice(1, 0, `-overlay=${overlay}`);
  }
  args.push('.');
  const r = spawnSync('go', args, { cwd: cliDir, encoding: 'utf8', timeout: 110000, env });
  return { status: r.status, output: `${r.stdout}${r.stderr}`, command: `go ${args.join(' ')}` };
}

function symlinkedParent() {
  const base = scratch();
  const real = path.join(base, 'real');
  const link = path.join(base, 'link');
  fs.mkdirSync(real);
  fs.symlinkSync(real, link);
  return { real: fs.realpathSync(real), link };
}

Given(P + 'the kogen command line package and its tests are present', function () {
  assert.ok(fs.existsSync(path.join(cliDir, 'main.go')), 'cli/main.go is missing');
  assert.ok(fs.existsSync(path.join(cliDir, 'run_test.go')), 'cli/run_test.go is missing');
});

When(P + 'the focused tests run with a real temporary directory', function () {
  const { real } = symlinkedParent();
  this.result = goTest(real);
});

When(P + 'the focused tests run with a temporary directory reached through a symlinked parent', function () {
  const { link } = symlinkedParent();
  this.result = goTest(link);
});

When(P + 'the focused tests run with the ordinary temporary root of this platform', function () {
  this.result = goTest(null);
});

When(P + 'the focused tests run through a symlinked parent while production has {string}', function (what) {
  assert.ok(MUTATIONS[what], `unknown production change ${what}`);
  const { real, link } = symlinkedParent();
  this.result = goTest(link, what, { KOGEN_ACC_REAL: real, KOGEN_ACC_LINK: link });
});

function summary(r) {
  return `${r.command}\nexit ${r.status}\n${r.output}`;
}

function assertAllPassed(r, where) {
  assert.equal(r.status, 0, `${where}: go test failed:\n${summary(r)}`);
  for (const name of TESTS) {
    assert.match(r.output, new RegExp(`--- PASS: ${name} \\(`), `${where}: ${name} did not run and pass:\n${summary(r)}`);
  }
  assert.ok(!/--- FAIL|--- SKIP/.test(r.output), `${where}: a test failed or was skipped:\n${summary(r)}`);
}

Then(P + 'all six focused tests passed', function () {
  assertAllPassed(this.result, 'focused tests');
});

Then(P + 'the test {string} fails', function (name) {
  assert.notEqual(this.result.status, 0, `go test passed although production changed:\n${summary(this.result)}`);
  assert.match(this.result.output, new RegExp(`--- FAIL: ${name} \\(`), `${name} did not fail:\n${summary(this.result)}`);
});

Then(P + 'the platform and the go test result are reported', function () {
  const where = `platform ${process.platform}/${process.arch}, temporary root ${os.tmpdir()}`;
  assertAllPassed(this.result, where);
  this.attach(`${where}: all six focused tests passed, go test exit ${this.result.status}`);
});

function testSource() {
  return fs.readFileSync(path.join(cliDir, 'run_test.go'), 'utf8');
}

Then(P + 'the test file neither hard-codes a platform path nor skips a platform', function () {
  const src = testSource();
  for (const bad of ['/private', 'runtime.GOOS', 'darwin', 'Darwin', 't.Skip']) {
    assert.ok(!src.includes(bad), `cli/run_test.go contains ${JSON.stringify(bad)}`);
  }
});

Then(P + 'the test file keeps every control case', function () {
  const src = testSource();
  const kept = [
    '"absent.txt"', '"notes"', '"big.txt"', '"blank.txt"', '"empty.txt"', '"binary.bin"', '"limit.txt"',
    '[]byte{0xff, 0xfe}', 'strings.Repeat("x", 262144)', 'strings.Repeat("x", 262145)',
    ': not found\\n', ': not a regular file\\n', ': larger than 262144 bytes\\n', '"blank"', '"not valid UTF-8"',
    'code != 2',
  ];
  for (const s of kept) assert.ok(src.includes(s), `cli/run_test.go lost ${JSON.stringify(s)}`);
});

Then(P + 'no cli file other than the run test file differs from the base commit', function () {
  const git = (args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.split('\n').filter(Boolean);
  };
  const changed = [...git(['diff', '--name-only', 'HEAD', '--', 'cli']), ...git(['ls-files', '--others', '--exclude-standard', 'cli'])];
  assert.deepEqual(changed.filter((f) => f !== 'cli/run_test.go'), []);
});
