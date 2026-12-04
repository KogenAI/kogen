'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const slug = 'first-prompt-size-contract';
const root = path.resolve(__dirname, '../..');
const cli = path.join(root, 'cli');
const pkg = './internal/claudecode';
const pkgDir = path.join(cli, pkg);
const testPath = 'cli/internal/claudecode/session_test.go';

// Temporary wrong implementations of FirstPromptBytes and firstPrompt, applied only in scratch overlays of session.go.
const sizeLine = 'return len(constraintsFor(role)) + len(promptSep) + len(brief.Stable) + len(promptSep) + len(brief.Dynamic)';
const mutations = {
  equality: {
    'estimating the size without the role framing and separators': [sizeLine, 'return len(brief.Stable) + len(brief.Dynamic)'],
    'sizing every role with the build framing': ['len(constraintsFor(role))', 'len(constraintsFor("build"))'],
    'omitting the separator before the dynamic text': ['len(promptSep) + len(brief.Stable) + len(promptSep)', 'len(promptSep) + len(brief.Stable)'],
    'rendering the first prompt with a different separator than the size assumes': ['brief.Stable + promptSep + brief.Dynamic', 'brief.Stable + promptSep + promptSep + brief.Dynamic'],
  },
  multibyte: {
    'counting the brief in runes': ['len(brief.Stable) + len(promptSep) + len(brief.Dynamic)', 'len([]rune(brief.Stable)) + len(promptSep) + len([]rune(brief.Dynamic))'],
    'counting the whole prompt in runes': [sizeLine, 'return len([]rune(firstPrompt(role, brief)))'],
  },
};

function runPackage({ testBody, mutation } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'claudecode-prompt-'));
  try {
    const binary = path.join(tmp, 'claudecode.test');
    const args = ['test', '-trimpath', '-c', '-o', binary];
    const replacements = {};
    function overlay(file, target, body) {
      const scratch = path.join(tmp, file);
      fs.writeFileSync(scratch, body);
      replacements[path.join(pkgDir, target)] = scratch;
    }
    if (testBody !== undefined) overlay('t.go', 'session_test.go', testBody);
    if (mutation) {
      const [find, replace] = mutation;
      const source = fs.readFileSync(path.join(pkgDir, 'session.go'), 'utf8');
      assert.equal(source.split(find).length - 1, 1, `Expected session.go to contain ${JSON.stringify(find)} exactly once`);
      overlay('m.go', 'session.go', source.replace(find, () => replace));
    }
    if (Object.keys(replacements).length) {
      const overlayFile = path.join(tmp, 'overlay.json');
      fs.writeFileSync(overlayFile, JSON.stringify({ Replace: replacements }));
      args.push('-overlay', overlayFile);
    }
    args.push(pkg);
    const build = spawnSync('go', args, { cwd: cli, encoding: 'utf8', timeout: mutation ? 12000 : 85000 });
    if (build.error) throw build.error;
    assert.equal(build.status, 0, `Could not build ${pkg} tests:\n${build.stdout}${build.stderr}`);
    const run = spawnSync(binary, [], { cwd: pkgDir, encoding: 'utf8', timeout: 5000 });
    if (run.error) throw run.error;
    return { status: run.status, out: run.stdout + run.stderr };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function passed({ status, out }) {
  return status === 0 && /^PASS$/m.test(out);
}

function requirePass(run) {
  assert.ok(passed(run), `Expected ${pkg} tests to pass under the real FirstPromptBytes (exit ${run.status}):\n${run.out}`);
}

function survivors(category, testBody) {
  return Object.entries(mutations[category]).filter(([label, mutation]) => {
    const run = runPackage({ testBody, mutation });
    if (passed(run)) return true;
    assert.ok(run.status === 1 && /^FAIL$/m.test(run.out) && /^\s*--- FAIL: /m.test(run.out) &&
      /^\s+session_test\.go:\d+: /m.test(run.out) && !/^panic:/m.test(run.out),
    `Expected ${pkg} to reject ${label} by an assertion in session_test.go (exit ${run.status}):\n${run.out}`);
    return false;
  }).map(([label]) => label);
}

if (require.main === module) {
  const mode = process.argv[2];
  assert.ok(mode === 'good' || mode === 'bad', 'Expected observer control good or bad');
  const controls = require(path.join(root, '.kogen/intents', slug, 'controls.json'));
  for (const [i, category] of Object.keys(mutations).entries()) {
    const testBody = mode === 'good' ? controls.correct.files[testPath] : controls.wrong[i].files[testPath];
    assert.equal(typeof testBody, 'string');
    requirePass(runPackage({ testBody }));
    const missed = survivors(category, testBody);
    assert.deepEqual(missed, mode === 'good' ? [] : Object.keys(mutations[category]), category);
  }
  console.log(mode === 'good' ? 'First prompt size tests caught every mutation.' : 'Incomplete first prompt size tests let the corresponding mutations survive.');
  process.exitCode = mode === 'good' ? 0 : 1;
} else {
  const { Given, Then } = require('@cucumber/cucumber');
  let cleanPass = false;
  Given(`${slug}: the Claude Code package tests pass with the real FirstPromptBytes`, { timeout: 95000 }, function () {
    if (!cleanPass) requirePass(runPackage());
    cleanPass = true;
  });
  for (const [category, sentence] of Object.entries({
    equality: 'the tests require FirstPromptBytes to equal the byte length of firstPrompt for every role',
    multibyte: 'the tests require FirstPromptBytes to count a multibyte brief in UTF-8 bytes',
  })) {
    Then(`${slug}: ${sentence}`, { timeout: 110000 }, function () {
      const missed = survivors(category);
      assert.deepEqual(missed, [], `${pkg} tests passed despite ${missed.join(', ')}; add direct FirstPromptBytes coverage in session_test.go`);
    });
  }
}
