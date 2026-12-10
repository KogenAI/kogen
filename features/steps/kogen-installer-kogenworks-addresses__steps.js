const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Given, When, Then } = require('@cucumber/cucumber');

const root = path.resolve(__dirname, '../..');
const installer = 'packaging/install-kogen.sh';
const syncScript = 'packaging/sync-kogen-loop.sh';

const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const run = (cmd, args, env) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 100000 });

Given('kogen-installer-kogenworks-addresses: the installer packaging\\/install-kogen.sh in the project checkout', function () {
  assert.ok(fs.existsSync(path.join(root, installer)), `${installer} is missing`);
});

When('kogen-installer-kogenworks-addresses: I run grep -n KogenAI on the installer', function () {
  this.grep = run('grep', ['-n', 'KogenAI', installer]);
});

Then('kogen-installer-kogenworks-addresses: grep prints nothing', function () {
  assert.equal(this.grep.stdout, '', `grep -n KogenAI ${installer} printed:\n${this.grep.stdout}`);
  assert.equal(this.grep.status, 1, `grep should find no match (exit 1), got ${this.grep.status}`);
});

Then('kogen-installer-kogenworks-addresses: the installer names KogenWorks\\/kogen in its latest-release page, API address, help text and download base', function () {
  const text = read(installer);
  for (const want of [
    'latest=https://github.com/KogenWorks/kogen/releases/latest\n',
    'api=https://api.github.com/repos/KogenWorks/kogen/releases/latest\n',
    'pass its tag from https://github.com/KogenWorks/kogen/releases with --version, for example: curl -fsSL https://github.com/KogenWorks/kogen/releases/latest/download/install-kogen.sh | sh -s -- --version <tag>',
    'base="https://github.com/KogenWorks/kogen/releases/download/$version"\n',
  ]) assert.ok(text.includes(want), `${installer} lacks: ${want}`);
});

When('kogen-installer-kogenworks-addresses: I compare packaging\\/sync-kogen-loop.sh and every go.mod with the committed tree', function () {
  const mods = run('git', ['ls-files', '--', '*go.mod']);
  assert.equal(mods.status, 0, `git ls-files failed: ${mods.stderr}`);
  const files = [syncScript, ...mods.stdout.split('\n').filter(Boolean)];
  this.moduleDiff = run('git', ['diff', '--stat', 'HEAD', '--', ...files]);
  this.moduleFiles = files;
});

Then('kogen-installer-kogenworks-addresses: those files are unchanged', function () {
  assert.equal(this.moduleDiff.status, 0, `git diff failed: ${this.moduleDiff.stderr}`);
  assert.equal(this.moduleDiff.stdout, '', `changed module files:\n${this.moduleDiff.stdout}`);
});

Then('kogen-installer-kogenworks-addresses: the sync script still names the github.com\\/KogenAI\\/kogen-loop module while the installer no longer names KogenAI', function () {
  assert.ok(read(syncScript).includes('github.com/KogenAI/kogen-loop'), `${syncScript} no longer names github.com/KogenAI/kogen-loop`);
  assert.ok(!read(installer).includes('KogenAI'), `${installer} still names KogenAI`);
});

// A recording curl stands in for the network: it logs the address it is asked for and never reaches anything.
// mode 'release': the latest-release page redirects to tag v9.9.9 and every download is empty.
// mode 'down': the latest-release page and the API both answer HTTP 503.
function pipeInstaller(mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kogenworks-installer-'));
  try {
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.mkdirSync(path.join(dir, 'home'));
    fs.mkdirSync(path.join(dir, 'tmp'));
    const log = path.join(dir, 'curl.log');
    fs.writeFileSync(path.join(dir, 'bin/curl'), [
      '#!/bin/sh', 'out=""; fmt=""',
      'while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; -w) fmt=$2; shift ;; esac; url=$1; shift; done',
      'echo "$url" >> "$KW_LOG"',
      '[ -z "$out" ] || [ "$out" = /dev/null ] || : > "$out"',
      'case "$KW_MODE:$fmt" in',
      '  release:*url_effective*) printf "200 https://github.com/KogenWorks/kogen/releases/tag/v9.9.9" ;;',
      '  down:*url_effective*) printf "503 %s" "$url" ;;',
      '  down:*) printf 503 ;;',
      'esac', 'exit 0', '',
    ].join('\n'), { mode: 0o755 });
    const r = spawnSync('sh', [path.join(root, installer)], {
      cwd: dir, encoding: 'utf8', timeout: 60000,
      env: { ...process.env, HOME: path.join(dir, 'home'), TMPDIR: path.join(dir, 'tmp'), PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH || ''}`, KW_LOG: log, KW_MODE: mode },
    });
    const asked = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    return { code: r.status, output: `${r.stdout}${r.stderr}`, asked };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const show = r => `\ninstaller exit ${r.code}; curl was asked for ${JSON.stringify(r.asked)}; output:\n${r.output}`;

When('kogen-installer-kogenworks-addresses: I run the installer with no options and a recording curl that reports release v9.9.9', function () {
  this.released = pipeInstaller('release');
});

Then('kogen-installer-kogenworks-addresses: curl was asked only for the KogenWorks latest-release page and that release\'s archive and SHA256SUMS', function () {
  const r = this.released;
  const [first, ...downloads] = r.asked;
  assert.equal(first, 'https://github.com/KogenWorks/kogen/releases/latest', `first address${show(r)}`);
  assert.equal(downloads.length, 2, `expected two downloads${show(r)}`);
  const base = 'https://github.com/KogenWorks/kogen/releases/download/v9.9.9/';
  assert.ok(downloads.some(u => u.startsWith(`${base}kogen-v9.9.9-`) && u.endsWith('.tar.gz')), `no KogenWorks archive download${show(r)}`);
  assert.ok(downloads.includes(`${base}SHA256SUMS`), `no KogenWorks SHA256SUMS download${show(r)}`);
});

When('kogen-installer-kogenworks-addresses: I run the installer with no options and a recording curl whose latest-release page and API answer HTTP 503', function () {
  this.down = pipeInstaller('down');
});

Then('kogen-installer-kogenworks-addresses: the failure output and the API request name KogenWorks\\/kogen and the installer exits 1', function () {
  const r = this.down;
  assert.equal(r.code, 1, `exit code${show(r)}`);
  assert.deepEqual(r.asked, ['https://github.com/KogenWorks/kogen/releases/latest', 'https://api.github.com/repos/KogenWorks/kogen/releases/latest'], `addresses asked${show(r)}`);
  const lines = r.output.split('\n');
  for (const want of [
    'install-kogen: https://github.com/KogenWorks/kogen/releases/latest answered HTTP 503',
    'install-kogen: https://api.github.com/repos/KogenWorks/kogen/releases/latest answered HTTP 503',
    'install-kogen: to install a chosen release instead, pass its tag from https://github.com/KogenWorks/kogen/releases with --version, for example: curl -fsSL https://github.com/KogenWorks/kogen/releases/latest/download/install-kogen.sh | sh -s -- --version <tag>',
  ]) assert.ok(lines.includes(want), `missing output line ${want}${show(r)}`);
});
