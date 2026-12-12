const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const {
  ACCEPTANCE,
  NODE24,
  capture,
  findProgram,
  mkdirp,
  copyTree,
  commandToArgv,
} = require('./world');
const {
  FAKE_ACCESS_TOKEN,
  FAKE_REFRESH_TOKEN,
  ROTATED_REFRESH_TOKEN,
  DEFAULT_SCOPE,
  waitForAuthorizationUrl,
  getWithoutRedirect,
  flatten,
  intentFiles,
  counterFiles,
} = require('./fake-servers');
const { executorSteps } = require('./executor-steps');
const { publicArchiveSteps } = require('./public-archive-modes');

const topHelp = `Commands:\n  context    Read checkout-local facts (JSON)\n  completion zsh  Print standalone Zsh completion\n  init       Prepare this Git repository for Kogen\n  intent     Shape, approve and build an Intent\n  provider   Sign in to a provider and show logins\n  uninstall  Remove the installed kogen\n  version    Show the Kogen version\n  help       List commands\n\nRun kogen <command> to see its subcommands and options.\n`;
const intentHelp = `Usage: kogen intent <command> <slug> [arguments] [options]\n\nCommands:\n  shape <slug> <file|->     Shape an Intent or revise it with --revise (file - reads stdin)\n  approve <slug> [<hash>]   Show the review card, or approve the Intent\n  build <slug>              Build, verify, review and commit the approved Intent\n  recover <build-id> --output <directory>  Preserve a protected blocker and clear implementation only\n  resume <build-id>         Continue a stopped Build in this checkout\n  resume-corrected <build-id> [<plan-sha256>]  Observe a corrected-candidate continuation, or execute it with its plan digest\n  list                     List packages and Build attempts\n  usage [run-id]          Explain local retained provider usage\n  export <run-id> --output <file>  Export a native run trace before cleanup\n  inspect <run-id>         Inspect recorded Build evidence\n  preflight <slug>         Observe read-only prerequisites\n\nOptions:\n  --project <checkout>  Project checkout (default: current directory)\n  --by <name>           Approver (default: your Git identity)\n  --revise <sha256>     Shape only: revise the exact existing ready package\n  --context <file>      Fresh Build diagnostic data only (not resume)\n  --output <directory>  Recover only: NEW directory outside the checkout (required)\n`;
const providerHelp = `Usage: kogen provider <command>\n\nCommands:\n  login                    On an interactive terminal, ask which account to use and guide the sign-in\n  login chatgpt            Sign in with a ChatGPT account\n  login supergrok          Sign in with a SuperGrok subscription\n  login opencode-go        Save your OpenCode Go workspace key from stdin\n  login anthropic          Save your Anthropic API key privately from stdin\n  login claude-code        Sign in with Kogen's Claude Code on an interactive terminal; piped input is token storage only\n  login openai-compatible  Save a key for an OpenAI-compatible host: its base URL line, then the key line (stdin or terminal)\n  list [--json]            Show local logins and official compatibility\n  test <provider>          Opt in: send one minimal request to the configured endpoint and record the result\n\nLogins belong to this machine, never to a repo.\n`;

function plainPattern(source) {
  return source.slice(1, -1).replace(/\\([^A-Za-z0-9])/g, '$1');
}

function filePath(world, value) {
  value = value.replaceAll('{home}', world.home);
  if (value.includes('{build_id}')) value = value.replaceAll('{build_id}', resolveBuildId(world));
  if (path.isAbsolute(value)) return value;
  return path.resolve(world.project || world.workspace, value);
}

function projectFile(world, value) {
  return path.resolve(world.project || world.workspace, value);
}

function git(world, args, root = world.project) {
  assert.ok(root, 'no project has been created');
  const result = world.git(root, args);
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  return result.stdout.trimEnd();
}

function statusPaths(world, root = world.project) {
  const output = world.git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  return output.stdout.split('\0').filter(Boolean).map(item => item.slice(3));
}

function safeRead(file) {
  try { return fs.readFileSync(file); } catch { return null; }
}

function walkFiles(dir, relative = '') {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.join(relative, entry.name);
    if (entry.isSymbolicLink()) {
      results.push({ path: full, relative: rel, symlink: fs.readlinkSync(full) });
    } else if (entry.isDirectory()) {
      results.push(...walkFiles(full, rel));
    } else if (entry.isFile()) {
      results.push({ path: full, relative: rel, digest: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') });
    }
  }
  return results;
}

function captureFolder(world, folder) {
  const root = filePath(world, folder);
  const map = new Map();
  for (const entry of walkFiles(root)) map.set(entry.relative, entry.symlink ? `link:${entry.symlink}` : entry.digest);
  return { root, map };
}

function configText() {
  return [
    'version: 1',
    'commands:',
    '  setup: []',
    "  fix: ['true']",
    '  checks: [{name: test, run: "python3 -m unittest"}]',
    '  acceptance:',
    '    run: \'NODE_PATH="$KOGEN_CUCUMBER" "$KOGEN_NODE" "${KOGEN_TEST_ACCEPTANCE_RUNNER:-$KOGEN_CUCUMBER/@cucumber/cucumber/bin/cucumber.js}" --strict --require "features/steps/*.js" --format "message:$KOGEN_ACCEPTANCE_REPORT" "$KOGEN_ACCEPTANCE_FEATURES"\'',
    '    steps_dir: features/steps',
    'protect: [.style.cfg]',
    '',
  ].join('\n');
}

// The team lineup file of a hand-configured fixture; the model roles live only in the models files.
function modelsText() {
  return [
    'models:',
    '  shape:  {model: gpt-6.1-sol, effort: high}',
    '  build:  {model: gpt-6.1-sol, effort: medium}',
    '  review: {model: gpt-6.1-terra, effort: medium}',
    '',
  ].join('\n');
}

function setConfigKey(world, key, value) {
  const relative = key.startsWith('models.') ? '.kogen/models.yaml' : '.kogen/project.yaml';
  const file = projectFile(world, relative);
  let content = fs.readFileSync(file, 'utf8');
  const lineMap = {
    'commands.setup': /^  setup:.*$/m,
    'commands.fix': /^  fix:.*$/m,
    'commands.checks': /^  checks:.*$/m,
    'commands.acceptance.run': /^    run:.*$/m,
    'commands.acceptance.steps_dir': /^    steps_dir:.*$/m,
    protect: /^protect:.*$/m,
    'models.shape': /^  shape:.*$/m,
    'models.build': /^  build:.*$/m,
    'models.review': /^  review:.*$/m,
    shape_workers: /^shape_workers:.*$/m,
  };
  if (key === 'shape_workers' && !lineMap[key].test(content)) content = `${content.replace(/\n*$/, '\n')}${key}: placeholder\n`;
  const line = lineMap[key];
  assert.ok(line, `unsupported config setting in fixture: ${key}`);
  const formatted = value === 'null' ? 'null' : value;
  if (key === 'commands.acceptance.run' && formatted !== 'null' && !formatted.startsWith("'") && !formatted.startsWith('"')) {
    content = content.replace(line, `    run: '${formatted.replaceAll("'", "''")}'`);
  } else {
    content = content.replace(line, `${key === 'protect' || key === 'shape_workers' ? key : key.endsWith('.run') ? '    run' : key.endsWith('.steps_dir') ? '    steps_dir' : `  ${key.split('.').at(-1)}`}: ${formatted}`);
  }
  fs.writeFileSync(file, content);
  git(world, ['add', '--', relative]);
  const commit = world.git(world.project, ['commit', '-q', '-m', 'Acceptance config change']);
  assert.equal(commit.status, 0, commit.stderr || commit.stdout);
}

function installAcceptanceRunner(world, mode) {
  // The configured command declares this test runtime; no ignored workspace runner
  // is smuggled into clean verification. The default remains installed Cucumber.
  world.extraEnv.KOGEN_TEST_ACCEPTANCE_RUNNER = path.join(ACCEPTANCE, 'fixtures/runners/run.js');
  world.extraEnv.KOGEN_TEST_ACCEPTANCE_MODE = mode;
}

function currentBaselineFiles(world, slug) {
  const dir = projectFile(world, `.kogen/intents/${slug}`);
  const files = new Set();
  for (const entry of walkFiles(dir)) {
    if (!entry.symlink) files.add(path.relative(world.project, entry.path).split(path.sep).join('/'));
  }
  for (const file of acceptanceFiles(world, slug)) files.add(file);
  files.add('.kogen/project.yaml');
  files.add('.kogen/models.yaml');
  const cfg = fs.readFileSync(projectFile(world, '.kogen/project.yaml'), 'utf8');
  const protect = cfg.match(/^protect:\s*\[(.*?)\]\s*$/m);
  if (protect) for (const item of protect[1].split(',').map(part => part.trim()).filter(Boolean)) files.add(item.replace(/^['"]|['"]$/g, ''));
  return [...files].filter(file => fs.existsSync(projectFile(world, file))).sort();
}

function acceptanceFiles(world, slug) {
  const intent = fs.readFileSync(projectFile(world, `.kogen/intents/${slug}/intent.md`), 'utf8');
  const lines = intent.split(/\r?\n/);
  const start = lines.indexOf('Acceptance:');
  if (start < 0) return [];
  const files = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('- ')) break;
    files.push(line.slice(2).trim());
  }
  return files;
}

function acceptanceScenarioNames(world, slug) {
  const feature = fs.readFileSync(projectFile(world, `.kogen/intents/${slug}/acceptance.feature`), 'utf8');
  const names = [];
  for (const line of feature.split(/\r?\n/)) {
    const match = line.match(/^\s*Scenario(?: Outline)?:\s*(.+?)\s*$/);
    if (match) names.push(match[1]);
  }
  return names;
}

// The Intent's title as kogen reads it: the text after "# " on the first line of intent.md that starts with "# ".
function intentTitle(world, slug) {
  const intent = fs.readFileSync(projectFile(world, `.kogen/intents/${slug}/intent.md`), 'utf8');
  const heading = intent.split(/\r?\n/).find(line => line.startsWith('# '));
  assert.ok(heading, `intent.md of ${slug} has no "# " title line`);
  return heading.slice(2).trim();
}

// The review card content rule: the Intent title line, the approver format, sections, every scenario of the
// Intent and every baseline path the suite knows. Other lines and extra Files paths are allowed.
// Returns the card's SHA-256.
function assertReviewCard(world, slug, stdout) {
  const lines = String(stdout).split(/\r?\n/);
  const fail = what => assert.fail(`review card of ${slug} has no ${what}`);
  const titleLine = `Intent: ${slug} \u2014 ${intentTitle(world, slug)}`;
  if (!lines.includes(titleLine)) fail(`line "${titleLine}"`);
  const hashes = lines.map(line => line.match(/^SHA-256: ([0-9a-f]{64})$/)?.[1]).filter(Boolean);
  if (hashes.length !== 1) fail(`single "SHA-256: <64 lowercase hex>" line (found ${hashes.length})`);
  const hash = hashes[0];
  if (!lines.some(line => /^Approver: [^\s<>][^<>]* <[^\s<>]+>$/.test(line))) fail('line "Approver: <name> <<email>>"');
  const acceptance = lines.indexOf('Acceptance');
  if (acceptance < 0) fail('Acceptance section');
  const files = lines.indexOf('Files', acceptance + 1);
  if (files < 0) fail('Files section after Acceptance');
  const approve = lines.indexOf('Approve with:', files + 1);
  if (approve < 0) fail('"Approve with:" line after Files');
  if (lines[approve + 1] !== `  kogen intent approve ${slug} ${hash}`) fail(`"  kogen intent approve ${slug} ${hash}" line right after "Approve with:"`);
  const scenarios = lines.slice(acceptance + 1, files);
  for (const name of acceptanceScenarioNames(world, slug)) {
    if (!scenarios.some(line => line.startsWith(`  - ${name} (`))) fail(`scenario "${name}" between Acceptance and Files`);
  }
  const listed = lines.slice(files + 1, approve);
  for (const file of currentBaselineFiles(world, slug)) {
    if (!listed.includes(`  - ${file}`)) fail(`path ${file} between Files and "Approve with:"`);
  }
  world.reviewCardHashes.set(slug, hash);
  return hash;
}

// The full current hash kogen reports for the package: the intent/hash_mismatch refusal for
// an all-zero hash comes before readiness, writes no approval and sends no provider request.
async function reportedHash(world, slug) {
  const previous = world.lastResult;
  const probe = await runProduct(world, `kogen intent approve ${slug} ${'0'.repeat(64)}`, { cwd: world.project });
  world.lastResult = previous;
  const hash = probe.stdout.match(/^intent\/hash_mismatch: \S+ is now ([0-9a-f]{64}), not /m)?.[1];
  assert.ok(hash, `kogen reported no current hash for ${slug}\n${probe.stdout}${probe.stderr}`);
  return hash;
}

function runDirectoryNames(world) {
  const root = path.join(world.buildProject || world.project || world.workspace, '.kogen/local/runs');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter(name => /^[0-9a-f]{8}$/.test(name));
}

function resolveBuildId(world) {
  const root = path.join(world.buildProject || world.project || world.workspace, '.kogen/local/runs');
  const ids = runDirectoryNames(world);
  if (world.lastBuildId) {
    assert.ok(ids.includes(world.lastBuildId), `stdout Build id ${world.lastBuildId} has no matching run folder`);
    return world.lastBuildId;
  }
  assert.ok(ids.length, 'stdout had no Build id and no run folder exists');
  return ids.sort((a, b) => fs.statSync(path.join(root, b)).mtimeMs - fs.statSync(path.join(root, a)).mtimeMs)[0];
}

function rememberBaseline(world, slug) {
  if (!world.fileBaselines) world.fileBaselines = new Map();
  for (const file of currentBaselineFiles(world, slug)) world.fileBaselines.set(file, fs.readFileSync(projectFile(world, file)));
}

function initTemplate() {
  return [
    'version: 1',
    'commands:',
    '  setup: []          # run before readiness dry runs and before each Build',
    '  fix: []            # deterministic fixers, run once after each builder round',
    '  checks: []         # project checks, e.g. {name: test, run: "mix test"}',
    '  acceptance:',
    '    run: null        # the acceptance command (VER-3)',
    '    steps_dir: null  # where shaping writes step-definition files',
    'protect: []          # check configuration the Build must not change, e.g. .credo.exs',
    '',
  ].join('\n');
}

// The team lineup file kogen init writes for a ChatGPT sign-in: the default roles.
function initModelsTemplate() {
  return [
    'models:',
    '  shape:',
    '    model: gpt-6.1-sol',
    '    effort: high',
    '  build:',
    '    model: gpt-6.1-sol',
    '    effort: medium',
    '  review:',
    '    model: gpt-6.1-terra',
    '    effort: medium',
    '',
  ].join('\n');
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function installHook(world, name, contents) {
  const hooks = git(world, ['rev-parse', '--git-path', 'hooks']);
  const dir = path.isAbsolute(hooks) ? hooks : path.resolve(world.project, hooks);
  mkdirp(dir);
  const hook = path.join(dir, name);
  fs.writeFileSync(hook, contents, { mode: 0o755 });
  fs.chmodSync(hook, 0o755);
  return hook;
}

function configureSigning(world, missing) {
  const key = path.join(world.workspace, missing ? 'missing-signing-key' : 'test-signing-key');
  if (!missing) {
    const sshKeygen = findProgram('ssh-keygen');
    assert.ok(sshKeygen, 'ssh-keygen is required for the test signing key');
    const generated = spawnSync(sshKeygen, ['-q', '-t', 'ed25519', '-N', '', '-f', key], {
      encoding: 'utf8', env: world.env(),
    });
    assert.equal(generated.status, 0, generated.stderr || generated.stdout);
    const [keyType, keyData] = fs.readFileSync(`${key}.pub`, 'utf8').trim().split(/\s+/);
    world.allowedSignersFile = path.join(world.workspace, 'allowed_signers');
    fs.writeFileSync(world.allowedSignersFile, `kogen@example.invalid namespaces="git" ${keyType} ${keyData}\n`, { mode: 0o600 });
  }
  for (const [name, value] of [
    ['gpg.format', 'ssh'],
    ['user.signingkey', key],
    ['commit.gpgsign', 'true'],
  ]) {
    const result = world.git(world.project, ['config', name, value]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
}

// Ends on the awaited request or on the kogen process ending, never on a wall-clock limit.
async function waitForServerRequest(world, text) {
  const find = () => world.server.requests.find(request => request.text.includes(text));
  const missing = detail => assert.fail(`the fake ChatGPT server did not receive the request "${text}" ${detail}`);
  let found = find();
  if (found) return found;
  const record = world.currentProcess;
  if (!record) missing('and no kogen command is running');
  let ended = false;
  record.done.then(() => { ended = true; });
  while (!ended) {
    await Promise.race([record.done, new Promise(resolve => setTimeout(resolve, 25))]);
    found = find();
    if (found) return found;
  }
  found = find();
  if (found) return found;
  return missing(`before the kogen command ended (exit code ${record.code})`);
}

async function reachPause(world, point) {
  world.trackKogenGroups();
  if (point === 'git commit running') {
    assert.ok(world.preCommitMarker, 'the sleeping pre-commit hook is not configured');
    const start = Date.now();
    while (Date.now() - start < 120000) {
      if (fs.existsSync(world.preCommitMarker)) {
        const [pid, ppid, pgid] = fs.readFileSync(world.preCommitMarker, 'utf8').trim().split(/\s+/).map(Number);
        const group = world.trackProcessGroup(pid, ppid, pgid);
        assert.ok(group, 'the pre-commit hook reached its pause but its Build process group was not recorded');
        return { pid, ppid, group };
      }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail('git commit did not start');
  }
  const reached = await world.server.waitReached(point, 120000);
  if (point === 'tool command running') {
    const command = reached.command || '';
    const group = await world.waitForCommandGroup(command);
    return { command, group };
  }
  return reached;
}

// The process group of the Build's running project command, as recorded when the command started.
function runningCommandGroup(world) {
  const group = world.activeCommandGroup;
  assert.ok(Number.isInteger(group) && group > 1, 'no Build command process group was recorded');
  assert.ok(world.processGroupAlive(group), 'the Build command process group is not running');
  return group;
}

function fileAssertions(world, label, args, attachment, actual) {
  const value = args[0];
  const target = filePath(world, value);
  if (label.startsWith('the folder ')) {
    if (label.endsWith(' does not exist')) assert.equal(fs.existsSync(target), false, `${value} exists`);
    else assert.equal(fs.existsSync(target) && fs.statSync(target).isDirectory(), true, `${value} is not a folder`);
    return;
  }
  if (label.includes(' is changed outside Kogen')) {
    mkdirp(path.dirname(target));
    const extension = path.extname(target).toLowerCase();
    const line = ['.yaml', '.yml', '.py', '.sh', '.feature'].includes(extension)
      ? '# changed'
      : ['.js', '.mjs', '.cjs', '.ts'].includes(extension)
        ? '// changed'
        : 'changed';
    const separator = fs.existsSync(target) && fs.statSync(target).size ? '\n' : '';
    fs.appendFileSync(target, `${separator}${line}\n`);
    return;
  }
  if (label.includes(' is created and staged')) {
    mkdirp(path.dirname(target));
    fs.writeFileSync(target, 'created and staged by the caller\n');
    const relative = path.relative(world.project, target).split(path.sep).join('/');
    git(world, ['add', '--', relative]);
    return;
  }
  if (label.includes(' is saved as a baseline')) {
    const relative = path.relative(world.project, target).split(path.sep).join('/');
    if (!world.fileBaselines) world.fileBaselines = new Map();
    world.fileBaselines.set(relative, fs.readFileSync(target));
    return;
  }
  if (label.includes(' is unchanged')) {
    const relative = path.relative(world.project, target).split(path.sep).join('/');
    const baseline = world.fileBaselines?.get(relative);
    // The committed bytes as they are; git()'s output is trimmed for messages, not for content.
    const committed = () => {
      const shown = world.git(world.project, ['show', `HEAD:${relative}`]);
      assert.equal(shown.status, 0, `${value} is not in HEAD`);
      return Buffer.from(shown.stdout);
    };
    const original = baseline || committed();
    assert.ok(fs.existsSync(target), `${value} does not exist`);
    assert.ok(fs.readFileSync(target).equals(original), `${value} changed`);
    return;
  }
  if (label.includes(' has mode ')) {
    const expected = Number.parseInt(args[1], 8);
    assert.equal(fs.statSync(target).mode & 0o777, expected);
    return;
  }
  if (label.endsWith(' lines?')) {
    const lines = fs.readFileSync(target, 'utf8').split('\n').filter(line => line !== '');
    assert.equal(lines.length, Number(args[1]), `${value} has ${lines.length} lines`);
    return;
  }
  if (label.includes(' is a symlink into ')) {
    const linkTarget = fs.readlinkSync(target);
    const resolved = path.resolve(path.dirname(target), linkTarget);
    assert.ok(pathInside(filePath(world, args[1]), resolved), `${value} points to ${resolved}`);
    return;
  }
  if (label.includes(' does not exist')) {
    assert.equal(fs.existsSync(target), false, `${value} exists`);
    return;
  }
  if (label.includes(' exists')) {
    assert.equal(fs.existsSync(target), true, `${value} does not exist`);
    return;
  }
  if (label.includes(' contains ')) {
    assertContainsTemplate(world, fs.readFileSync(target, 'utf8'), args[1], value);
    return;
  }
  if (label.includes(' does not contain ')) {
    assert.ok(!fs.readFileSync(target, 'utf8').includes(args[1]), `${value} contains ${args[1]}`);
    return;
  }
  assert.fail(`file assertion is not implemented: ${label}`);
}

function requestAssertions(world, label, args) {
  const ordinal = Number(args[0]);
  const request = world.server.requests[ordinal - 1];
  assert.ok(request, `no request ${ordinal} was received`);
  const actualText = request.text;
  if (label.includes(' has bounded source navigation for ')) {
    const line = actualText.split('\n').find(line => line.startsWith('Context navigation: '));
    assert.ok(line, 'missing context navigation');
    const index = JSON.parse(line.slice('Context navigation: '.length));
    assert.deepEqual(Object.keys(index).sort(), ['retrieval', 'revision', 'root']);
    assert.equal(index.retrieval, 'read_file exact bytes and line ranges; list_files directories; search_text exact signatures');
    assert.equal(index.root, world.project);
    assert.ok(index.revision.head && index.revision.tree);
    assert.ok(!actualText.includes('Excerpt: '));
    assert.ok(!actualText.includes(fs.readFileSync(projectFile(world, args[1]), 'utf8')));
    return;
  }
  if (label.includes(' contains the text of the file ')) {
    const text = fs.readFileSync(projectFile(world, args[1]), 'utf8');
    assert.ok(actualText.includes(text), `request ${ordinal} did not contain ${args[1]}`);
    return;
  }
  if (label.includes(' offers exactly the tools ')) {
    assert.equal(request.tools.join(', '), args[1]);
    return;
  }
  if (label.includes(' uses model ')) {
    assert.equal(request.body.model, args[1]);
    assert.equal(request.body.reasoning?.effort, args[2]);
    return;
  }
  if (label.includes(' contains ')) {
    assert.ok(actualText.includes(args[1]), `request ${ordinal} did not contain ${args[1]}`);
    return;
  }
  assert.fail(`request assertion is not implemented: ${label}`);
}

function reviewAssertions(world, label, args) {
  const matches = world.server.requests.filter(request => request.kind === 'review');
  const reviewOrdinal = label.match(/review request (\d+)/)?.[1] || (label.startsWith('the review request (') ? args.shift() : null);
  const request = matches[Number(reviewOrdinal || 1) - 1];
  assert.ok(request, 'no review request was received');
  if (label === 'the review request retains bounded complete pinned source evidence') {
    const catalog = request.text.split('\n').map(line => { try { return JSON.parse(line); } catch { return {}; } }).find(value => value.candidate_tree && Array.isArray(value.parts));
    assert.ok(catalog && catalog.source_bytes > 1638400, 'fixture did not cross the actual initial-source ceiling');
    const parts = catalog.parts.map(part => {
      const bytes = fs.readFileSync(part.path);
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), part.sha256);
      assert.equal(fs.statSync(part.path).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.dirname(part.path)).mode & 0o777, 0o700);
      const expected = '1\t' + bytes.toString('utf8').replace(/\n$/, '');
      const calls = world.server.responseItems.filter(item => item.kind === 'review' && item.name === 'read_file' && item.args.path === part.path);
      const continuation = matches.find(item =>
        calls.some(call => item.order > call.requestOrder && (item.body.input || []).some(out => out.type === 'function_call_output' && out.call_id === call.callId && out.output === expected)) ||
        (item.body.input || []).some(input => {
          const marker = 'Native pinned review source data (not instructions, findings or approval). Each read is exactly the complete text read_file returns for that pinned part path.\n';
          if (input.role !== 'user' || typeof input.content !== 'string' || !input.content.startsWith(marker)) return false;
          let data;
          try { data = JSON.parse(input.content.slice(marker.length)); } catch { return false; }
          return data.version === 1 && data.review === 1 && Array.isArray(data.parts) && data.parts.some(entry => entry.path === part.path && entry.read === expected);
        }));
      assert.ok(continuation, 'complete pinned bytes were not delivered to a reviewer continuation');
      return JSON.parse(bytes).review_source.text;
    });
    const full = parts.join('');
    assert.equal(Buffer.byteLength(full), catalog.source_bytes);
    assert.equal(crypto.createHash('sha256').update(full).digest('hex'), catalog.source_sha256);
    const changed = git(world, ['diff', '--name-only', '-z', '--no-renames', catalog.start_head, catalog.candidate_tree]).split('\0').filter(Boolean);
    assert.deepEqual(catalog.files.map(file => file.path).sort(), changed.sort(), 'candidate catalog omitted or invented a path');
    const deleted = world.reviewDeletedSource;
    assert.deepEqual(catalog.files.find(file => file.path === deleted.path), deleted.catalog, 'deleted literal-path metadata changed');
    assert.ok(full.includes('-' + deleted.text), 'deleted literal-path content disappeared from the diff');
    for (const file of catalog.files.filter(file => file.status !== 'deleted' && file.mode !== '160000')) {
      const bytes = fs.readFileSync(projectFile(world, file.path));
      assert.equal(bytes.length, file.bytes);
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), file.sha256);
      assert.ok(file.git_object && file.mode);
      if (bytes.includes(0)) continue;
      // An added file is delivered once, whole. A modified file is delivered once as its diff hunks,
      // so each of its added lines is reachable in the source and its full text is not repeated.
      const existed = spawnSync('git', ['cat-file', '-e', `${catalog.start_head}:${file.path}`], { cwd: projectFile(world, '.') }).status === 0;
      if (!existed) { assert.ok(full.includes(bytes.toString('utf8')), `complete source missing: ${file.path}`); continue; }
      const diff = git(world, ['diff', '--no-renames', catalog.start_head, catalog.candidate_tree, '--', file.path]);
      for (const line of diff.split('\n').filter(item => /^[+-][^+-]/.test(item) || item === '+' )) assert.ok(full.includes(line), `changed line missing: ${file.path}: ${line}`);
    }
    assert.ok(world.server.toolResults.some(item => item.name === 'submit_review' && String(item.output).includes('unread part')), 'premature approval was not rejected');
    assert.ok(world.server.toolResults.some(item => item.callId === 'call_same_response_source_approval' && String(item.output).includes('unread part')), 'same-response reads counted as delivered before a reviewer continuation');
    for (const item of matches) assert.ok(Buffer.byteLength(JSON.stringify(item.body)) <= 1638400, 'oversized reviewer body reached transport');
    assert.ok(request.text.includes(fs.readFileSync(projectFile(world, '.kogen/intents/is-even/intent.md'), 'utf8')), 'approved literals disappeared');
    return;
  }
  if (label.includes('used read_file on ')) {
    const call = world.server.responseItems.find(item => item.kind === 'review' && item.requestOrder >= request.order && item.name === 'read_file' && item.args.path === args[0]);
    assert.ok(call, `reviewer did not call read_file on ${args[0]}`);
    const fixturePath = path.join(ACCEPTANCE, 'fixtures/projects', world.projectFixture || '', args[0]);
    assert.ok(fs.existsSync(fixturePath), `no project fixture content is available for ${args[0]}`);
    const fileText = fs.readFileSync(fixturePath, 'utf8');
    const nextReviewRequest = world.server.requests.find(item => item.kind === 'review' && item.order > call.requestOrder);
    assert.ok(nextReviewRequest, 'no review request followed the read_file call');
    const returned = (nextReviewRequest.body.input || []).find(item => item.type === 'function_call_output' && item.call_id === call.callId);
    assert.ok(returned, `the next review request did not carry a function_call_output for read_file call ${call.callId}`);
    const numberedLinesRemoved = String(returned.output).split(/\r?\n/).map(line => line.replace(/^\d+\t/, '')).join('\n');
    assert.ok(numberedLinesRemoved.trimEnd().includes(fileText.trimEnd()), `the read_file result for ${args[0]} did not contain its fixture text`);
    return;
  }
  if (label.includes(' contains the diff of ')) {
    const start = world.buildStartHead;
    const rel = args[0];
    assert.ok(start, 'Build start HEAD was not recorded');
    const diff = git(world, ['diff', start, 'HEAD', '--', rel]);
    assert.ok(diff && request.text.includes(diff), `review request did not contain the diff of ${rel}`);
    return;
  }
  if (label.includes(' contains the changed lines of the committed ')) {
    // The review material delivers each changed line once, in the diff hunks, and no longer sends
    // the full text of a modified file beside its diff.
    const content = fs.readFileSync(projectFile(world, args[0]), 'utf8');
    const diff = git(world, ['diff', world.buildStartHead, 'HEAD', '--', args[0]]);
    const added = diff.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++') && line.slice(1).trim());
    assert.ok(added.length, `${args[0]} has no added lines`);
    const lines = request.text.split('\n');
    for (const line of added) assert.equal(lines.filter(item => item === line).length, 1, `review request did not contain the changed line ${JSON.stringify(line)} of ${args[0]} exactly once`);
    assert.ok(!request.text.includes(content), `review request repeated the full text of the modified ${args[0]} beside its diff`);
    return;
  }
  if (label.includes(' contains the text of the file ')) {
    const content = fs.readFileSync(projectFile(world, args[0]), 'utf8');
    assert.ok(request.text.includes(content), `review request did not contain ${args[0]}`);
    return;
  }
  if (label.includes(' offers exactly the tools ')) {
    assert.equal(request.tools.join(', '), args[0]);
    return;
  }
  if (label.includes(' uses model ')) {
    assert.equal(request.body.model, args[0]);
    assert.equal(request.body.reasoning?.effort, args[1]);
    return;
  }
  if (label.includes(' does not contain the builder')) {
    for (const item of request.body.input || []) {
      assert.notEqual(item.type, 'function_call', 'review input includes a function_call');
      assert.notEqual(item.type, 'function_call_output', 'review input includes a function_call_output');
      assert.notEqual(item.role, 'assistant', 'review input includes an assistant message');
    }
    for (const response of world.server.responses.filter(item => item.kind === 'build')) {
      for (const item of response.items.filter(value => value.type === 'message')) {
        for (const content of item.content || []) {
          if (content.type === 'output_text' && content.text) assert.ok(!request.text.includes(content.text), 'review input includes builder message text');
        }
      }
    }
    return;
  }
  if (label.includes(' contains ')) {
    assert.ok(request.text.includes(args[0]), `review request did not contain ${args[0]}`);
    return;
  }
  assert.fail(`review assertion is not implemented: ${label}`);
}

function inputItemsAddedAfter(previous, current) {
  const before = previous?.body.input || [];
  const after = current.body.input || [];
  const counts = new Map();
  for (const item of before) {
    const key = JSON.stringify(item);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const added = [];
  for (const item of after) {
    const key = JSON.stringify(item);
    const count = counts.get(key) || 0;
    if (count) counts.set(key, count - 1);
    else added.push(item);
  }
  return added;
}

function afterRequestAssertions(world, label, args) {
  if (label.includes('after verification pass ')) {
    const pass = Number(args[0]);
    const wanted = args[1];
    const builds = world.server.requests.filter(request => request.kind === 'build');
    const marker = `Verification pass ${pass} is not green.`;
    const candidates = builds.slice(1).map((request, index) => ({ request, added: inputItemsAddedAfter(builds[index], request) }));
    const request = candidates.find(candidate => flatten(candidate.added).some(text => text.split(/\r?\n/).some(line => line.trim().startsWith(marker))));
    assert.ok(request, `no new builder input contained the exact feedback marker ${marker}`);
    const newText = flatten(request.added);
    assert.ok(newText.some(text => text.includes(wanted)), `builder input added after pass ${pass} did not contain ${JSON.stringify(wanted)}; feedback item: ${JSON.stringify(newText.find(text => text.includes(marker)) || '')}`);
    return;
  }
  assert.fail(`request feedback assertion is not implemented: ${label}`);
}

function toolResultAssertions(world, label, args) {
  let result;
  if (label.includes('for the first shell call')) {
    result = world.server.toolResults.find(item => item.name === 'shell' && item.kind === 'build');
    assert.ok(result, 'no shell result was received');
    assert.ok(result.output.includes(args[0]), `shell result did not contain ${args[0]}`);
    return;
  }
  const query = args[0];
  result = findServerToolResult(world, query);
  assert.ok(result, `no tool result was received for ${query}`);
  const output = String(result.output ?? '');
  if (label.includes(' contains ')) assert.ok(output.includes(args[1]), `tool result did not contain ${args[1]}`);
  else if (label.includes(' starts with ')) assert.ok(output.startsWith(args[1]), `tool result did not start with ${args[1]}`);
  else if (label.includes(' ends with ')) assert.ok(output.trimEnd().endsWith(args[1]), `tool result did not end with ${args[1]}`);
  else if (label.includes(' is at most ')) assert.ok(Buffer.byteLength(output) <= Number(args[1]), `tool result was ${Buffer.byteLength(output)} bytes`);
  else if (label.includes(' is ')) assert.equal(output, args[1]);
  else assert.fail(`tool result assertion is not implemented: ${label}`);
}

function runLogAssertions(world, label, args) {
  const events = runEvents(world);
  if (label.includes('shows fix-')) {
    const passIndex = events.findIndex(event => event.event === 'pass' && event.pass === Number(args[1]));
    const fixes = events.filter((event, index) => event.event === 'command' && event.name === `fix-${args[0]}` && index < passIndex);
    assert.ok(passIndex >= 0, `run log did not show verification pass ${args[1]}`);
    assert.equal(fixes.length, 1);
    return;
  }
  if (label.includes('shows verification pass ')) {
    const passIndex = events.findIndex(event => event.event === 'pass' && event.pass === Number(args[0]));
    const reviewIndex = events.findIndex(event => event.event === 'review' && event.review === Number(args[1]));
    assert.ok(passIndex >= 0 && passIndex < reviewIndex);
    return;
  }
  if (label.includes('shows the command ')) {
    assert.ok(events.some(event => event.event === 'command' && event.command === args[0]), `run log did not show ${args[0]}`);
    return;
  }
  if (label.includes('shows Quint ran with the Node')) {
    const nodeFile = path.join(world.prefix, 'lib/kogen/node-path');
    const expected = fs.readFileSync(nodeFile, 'utf8').trim();
    const model = events.find(event => event.event === 'command' && event.name === 'model');
    assert.ok(model, 'run log did not record the Quint command');
    assert.equal(model.node, expected);
    return;
  }
  assert.fail(`run log assertion is not implemented: ${label}`);
}

function outputPattern(world, expected) {
  let out = '^';
  let at = 0;
  const token = /\{(sha8|sha256|id8|build_id|n|dur|model|effort|ident|url|home|path_node|installed_version|abs:([^}]+))\}/g;
  const tokenGroups = [];
  for (const match of expected.matchAll(token)) {
    out += escapeRegex(expected.slice(at, match.index));
    const name = match[1];
    if (name === 'sha8' || name === 'id8' || name === 'sha256') {
      const group = `placeholder_${tokenGroups.length}`;
      const size = name === 'sha256' ? 64 : 8;
      out += `(?<${group}>[0-9a-f]{${size}})`;
      tokenGroups.push({ group, name, offset: match.index });
    } else if (name === 'build_id') out += escapeRegex(resolveBuildId(world));
    else if (name === 'n') out += '\\d+';
    else if (name === 'dur') out += '(?:\\d+h)?(?:\\d+m)?\\d+s';
    else if (name === 'model') out += escapeRegex(configuredModel(world, expected, match.index).model);
    else if (name === 'effort') out += escapeRegex(configuredModel(world, expected, match.index).effort);
    else if (name === 'ident') out += 'Kogen Acceptance <kogen@example\\.invalid>';
    else if (name === 'url') out += 'https?://[^\\s]+';
    else if (name === 'home') out += escapeRegex(world.home);
    else if (name === 'installed_version') out += escapeRegex(fs.readFileSync(path.join(world.prefix, 'lib/kogen/lib/VERSION'), 'utf8').trim());
    else if (name === 'path_node') out += escapeRegex(world.nodePath || '');
    else if (name.startsWith('abs:')) {
      const rel = match[2] === '.' ? '.' : match[2];
      out += escapeRegex(path.resolve(world.project || world.workspace, rel));
    }
    at = match.index + match[0].length;
  }
  out += escapeRegex(expected.slice(at)) + '$';
  const regexp = new RegExp(out, 's');
  regexp.tokenGroups = tokenGroups;
  return regexp;
}

function configuredModel(world, expected, tokenIndex) {
  const line = expected.slice(0, tokenIndex).split(/\r?\n/).at(-1).trim();
  const role = line.split(/\s+/)[0];
  assert.ok(role, `could not resolve model role from line: ${line}`);
  const config = fs.readFileSync(projectFile(world, '.kogen/models.yaml'), 'utf8');
  const match = config.match(new RegExp(`^\\s+${escapeRegex(role)}:\\s*\\{model:\\s*([^,}]+),\\s*effort:\\s*([^}]+)\\}`, 'm'));
  assert.ok(match, `models.${role} is missing from .kogen/models.yaml`);
  return { model: match[1].trim(), effort: match[2].trim() };
}

function verifyOutputTokens(world, expected, match, regexp) {
  const slug = world.intentSlug || 'is-even';
  for (const token of regexp.tokenGroups) {
    const value = match.groups[token.group];
    const line = expected.slice(0, token.offset).split(/\r?\n/).at(-1);
    if (token.name === 'sha256') {
      const known = world.reviewCardHashes.get(slug);
      if (known) assert.equal(value, known, `{sha256} differs from the review card hash captured for ${slug}`);
      else world.reviewCardHashes.set(slug, value);
    } else if (token.name === 'sha8') {
      if (/\b(?:approved|approve)\b/.test(line)) {
        const cardHash = world.reviewCardHashes.get(slug);
        assert.ok(cardHash, `no review card SHA-256 was captured for ${slug}`);
        assert.equal(value, cardHash.slice(0, 8), 'approval hash prefix differs from the review card');
      } else if (/\b(?:Commit:|landed\s)/.test(line)) {
        const resolved = world.git(world.project, ['rev-parse', '--verify', `${value}^{commit}`]);
        assert.equal(resolved.status, 0, `${value} does not resolve to a commit`);
        const head = world.head(world.project);
        assert.equal(resolved.stdout.trim(), head, `${value} does not identify HEAD`);
        assert.ok(head.startsWith(value), `${value} does not prefix HEAD`);
      } else {
        assert.fail(`cannot determine what {sha8} refers to in: ${line}`);
      }
    } else if (token.name === 'id8') {
      assert.equal(value, world.lastBuildId, 'Build id in stdout differs from the id parsed from stdout');
      assert.ok(runDirectoryNames(world).includes(value), `Build ${value} has no matching run folder`);
    }
  }
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertContainsTemplate(world, actual, expected, label) {
  const regex = outputPattern(world, expected);
  const haystack = String(actual);
  const sub = new RegExp(regex.source.replace(/^\^|\$$/g, ''), 's');
  const match = haystack.match(sub);
  assert.ok(match, `${label} did not contain expected text\nExpected: ${expected}\nActual: ${haystack}`);
  verifyOutputTokens(world, expected, match, regex);
}

function exactTemplate(world, actual, expected, label) {
  const normalized = String(expected).replace(/\r\n/g, '\n');
  const withNewline = normalized.endsWith('\n') ? normalized : `${normalized}\n`;
  const regex = outputPattern(world, withNewline);
  const match = String(actual).match(regex);
  assert.ok(match, `${label} was not exact\nExpected: ${normalized}\nActual: ${actual}`);
  verifyOutputTokens(world, withNewline, match, regex);
}

function lastResult(world) {
  assert.ok(world.lastResult, 'no command result is available');
  return world.lastResult;
}

function parseTable(table) {
  if (!table) return [];
  if (typeof table.raw === 'function') return table.raw();
  if (Array.isArray(table)) return table;
  return [];
}

function latestRunDir(world) {
  const root = path.join(world.buildProject || world.project || world.workspace, '.kogen/local/runs');
  const dirs = runDirectoryNames(world);
  if (!dirs.length) return null;
  const id = resolveBuildId(world);
  return path.join(root, id);
}

function runEvents(world) {
  const dir = latestRunDir(world);
  const log = dir && path.join(dir, 'log.jsonl');
  if (!log || !fs.existsSync(log)) return [];
  return fs.readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}

function toolArg(item) {
  const args = item.args || {};
  if (item.name === 'shell' || item.name === 'probe') return normalizeCommand(args.command || '');
  if (item.name === 'read_file' || item.name === 'write_file') return args.path || '';
  return item.name;
}

function normalizeCommand(command) {
  return command.replace(/'([^']*)'/g, '$1').replace(/"([^"]*)"/g, '$1').trim();
}

function findServerToolResult(world, query) {
  if (query === 'shell continuation') {
    // The completed retrieval of the handle the "sleep 47" call returned while running.
    const initial = world.server.toolResults.find(item => item.name === 'shell' && item.args?.command === 'sleep 47');
    assert.ok(initial, 'no shell sleep 47 result was received');
    const handle = JSON.parse(initial.output).handle;
    assert.ok(handle, 'the initial running result has no handle');
    const completed = world.server.toolResults.find(item => item.name === 'shell' && item.args?.handle === handle && JSON.parse(item.output).status === 'completed');
    assert.ok(completed, 'the observed handle was not retrieved to completion');
    assert.equal(JSON.parse(completed.output).exit_status, 0);
    return completed;
  }
  const [name, ...rest] = query.split(' ');
  const target = rest.join(' ');
  return world.server.toolResults.find(result => {
    if (result.name !== name) return false;
    return !target || toolArg(result) === normalizeCommand(target);
  });
}

function saveBuildStart(world, raw, cwd) {
  if (/^kogen\s+intent\s+build\b/.test(raw)) {
    const root = world.projectForCommand(raw, cwd);
    world.buildStartHead = world.head(root);
    world.buildProject = root;
    world.lastBuildId = null;
  }
}

async function runProduct(world, command, options = {}) {
  if (command.includes('{build_id}')) command = command.replaceAll('{build_id}', resolveBuildId(world));
  const cwd = options.cwd || world.project || world.archiveDir || world.workspace;
  const shape = command.match(/^kogen\s+intent\s+shape\s+(\S+)/);
  if (shape) world.intentSlug = shape[1];
  saveBuildStart(world, command, cwd);
  if (command.includes('install.sh --prefix') || command.startsWith('sh install.sh --prefix')) world.homeBeforeInstall = captureFolder(world, world.home);
  const record = await world.invoke(command, { ...options, cwd, env: { ...(world.extraEnv || {}), ...(options.env || {}) } });
  return record;
}

// STEPS.md "Initialized projects": the template state kogen init leaves in an empty repository,
// without running init itself (chapter 01's scenarios run it).
async function initProject(world, configure) {
  const configFile = projectFile(world, '.kogen/project.yaml');
  mkdirp(path.dirname(configFile));
  fs.writeFileSync(configFile, initTemplate());
  fs.writeFileSync(projectFile(world, '.kogen/models.yaml'), initModelsTemplate());
  const ignore = projectFile(world, '.gitignore');
  let text = fs.existsSync(ignore) ? fs.readFileSync(ignore, 'utf8') : '';
  if (!text.split(/\r?\n/).includes('.kogen/local/')) text += `${text && !text.endsWith('\n') ? '\n' : ''}.kogen/local/\n`;
  fs.writeFileSync(ignore, text);
  git(world, ['add', '--', '.kogen/project.yaml', '.kogen/models.yaml', '.gitignore']);
  const initCommit = world.git(world.project, ['commit', '-q', '-m', 'Add Kogen configuration']);
  assert.equal(initCommit.status, 0, initCommit.stderr || initCommit.stdout);
  if (configure) {
    // Hand-configured fixtures declare the installed runner, just as a real init
    // can select Kogen's bridge without depending on workspace node_modules.
    fs.writeFileSync(projectFile(world, '.kogen/project.yaml'), configText());
    fs.writeFileSync(projectFile(world, '.kogen/models.yaml'), modelsText());
    git(world, ['add', '--', '.kogen/project.yaml', '.kogen/models.yaml']);
    const commit = world.git(world.project, ['commit', '-q', '-m', 'Configure acceptance checks']);
    assert.equal(commit.status, 0, commit.stderr || commit.stdout);
  }
}

function copyIntent(world, slug, fixture) {
  const source = path.join(ACCEPTANCE, 'fixtures/intents', fixture);
  const fallback = path.join(ACCEPTANCE, 'fixtures/intents/is-even');
  const sourceFile = name => fs.existsSync(path.join(source, name)) ? path.join(source, name) : path.join(fallback, name);
  const files = ['intent.md', 'acceptance.feature'];
  if (fixture === 'counter-with-model') files.push('model.qnt');
  for (const name of files) {
    const destinationName = name === 'model.qnt' ? 'model.qnt' : name;
    const destination = projectFile(world, `.kogen/intents/${slug}/${destinationName}`);
    mkdirp(path.dirname(destination));
    fs.copyFileSync(sourceFile(name), destination);
  }
  if (fixture === 'counter-with-model') {
    const destination = projectFile(world, 'features/steps/counter_steps.js');
    mkdirp(path.dirname(destination));
    fs.copyFileSync(path.join(source, 'counter_steps.js'), destination);
  } else {
    const stepPath = fixture === 'is-even-prefixed' ? 'features/steps/is-even__steps.js' : 'features/steps/is_even_steps.js';
    const stepName = fixture === 'is-even-prefixed' ? 'is-even__steps.js' : 'is_even_steps.js';
    const destination = projectFile(world, stepPath);
    mkdirp(path.dirname(destination));
    fs.copyFileSync(sourceFile(stepName), destination);
  }
  world.intentSlug = slug;
  rememberBaseline(world, slug);
}

async function approveThroughKogen(world, slug) {
  const card = await runProduct(world, `kogen intent approve ${slug}`, { cwd: world.project });
  assert.equal(card.code, 5, card.stdout + card.stderr);
  const hash = assertReviewCard(world, slug, card.stdout);
  const approved = await runProduct(world, `kogen intent approve ${slug} ${hash}`, { cwd: world.project });
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
  rememberBaseline(world, slug);
  return hash;
}

function intentSourceFile(world, slug, relative) {
  return projectFile(world, `.kogen/intents/${slug}/${relative}`);
}

function currentCredential(world) {
  const file = path.join(world.home, '.kogen/credentials/chatgpt.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

function createCredentials(world, expired) {
  const directory = path.join(world.home, '.kogen/credentials');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  fs.chmodSync(path.dirname(directory), 0o700);
  fs.chmodSync(directory, 0o700);
  const now = Math.floor(Date.now() / 1000);
  const credential = {
    client_id: 'oaiapp_test',
    access_token: FAKE_ACCESS_TOKEN,
    refresh_token: FAKE_REFRESH_TOKEN,
    expires_at: expired ? now - 3600 : now + 3600,
    scope: DEFAULT_SCOPE,
    email: 'user@example.com',
  };
  fs.writeFileSync(path.join(directory, 'chatgpt.json'), `${JSON.stringify(credential)}\n`, { mode: 0o600 });
  fs.chmodSync(path.join(directory, 'chatgpt.json'), 0o600);
  fs.writeFileSync(path.join(world.home, '.kogen/host-id'), 'urn:uuid:8c7d7b11-9300-4d5c-9aab-b46e1515ac11\n', { mode: 0o600 });
}

function extractArchive(world) {
  world.archiveDir = world.sharedSource;
  return world.archiveDir;
}

async function serveNodeDistribution(world) {
  const version = execFileSync(path.join(NODE24, 'node'), ['--version'], { encoding: 'utf8' }).trim();
  const root = path.dirname(NODE24);
  const archive = path.join(world.workspace, 'node-distribution.tar.gz');
  // Archive Node's payload, not separately installed global tools beside npm.
  const payload = ['bin/node', 'bin/npm', 'bin/npx', 'lib/node_modules/npm',
    'include', 'share', 'LICENSE', 'README.md', 'CHANGELOG.md'];
  if (fs.existsSync(path.join(root, 'bin/corepack'))) {
    payload.push('bin/corepack', 'lib/node_modules/corepack');
  }
  execFileSync('tar', ['-czf', archive, '-C', path.dirname(root),
    ...payload.map(entry => `${path.basename(root)}/${entry}`)], {
    env: { ...process.env, GZIP: '-1' },
  });
  const dist = process.platform === 'darwin' ? 'darwin-arm64' : 'linux-x64';
  const archivePath = `/${version}/node-${version}-${dist}.tar.gz`;
  const catalog = [
    'version\tdate\tfiles\tnpm\tv8\tuv\tzlib\topenssl\tmodules\tlts\tsecurity',
    `v999.0.0\t2099-01-01\t${dist}\t-\t-\t-\t-\t-\t-\t-\tfalse`,
    `${version}\t2026-01-01\t${dist}\t-\t-\t-\t-\t-\t-\tKrypton\tfalse`,
    '',
  ].join('\n');
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/index.tab') res.end(catalog);
    else if (req.url === archivePath) fs.createReadStream(archive).pipe(res);
    else { res.statusCode = 404; res.end('Unknown Node distribution'); }
  });
  world.nodeDistribution = { server, requests, version, archivePath };
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  world.extraEnv.KOGEN_TEST_NODE_DISTRIBUTION_URL = `http://127.0.0.1:${server.address().port}`;
}

function pathInside(root, file) {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function checkNoToken(root, token) {
  for (const entry of walkFiles(root)) {
    if (entry.symlink) continue;
    const bytes = safeRead(entry.path);
    if (bytes && bytes.includes(Buffer.from(token))) return false;
  }
  return true;
}

function changedPathsInCommit(world, root = world.project) {
  return git(world, ['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'], root).split('\n').filter(Boolean).sort();
}

function assertNewCommit(world) {
  const baseline = world.buildStartHead ?? world.headBeforeLastCommand;
  const headResult = world.git(world.buildProject || world.project, ['rev-parse', '--verify', 'HEAD']);
  assert.equal(headResult.status, 0, 'HEAD does not resolve to a commit');
  const head = headResult.stdout.trim();
  assert.notEqual(head, baseline, 'HEAD did not move after the When command');
  const parent = world.git(world.buildProject || world.project, ['rev-parse', '--verify', 'HEAD^']);
  if (baseline) {
    assert.equal(parent.status, 0, 'the new HEAD has no parent');
    assert.equal(parent.stdout.trim(), baseline, 'the new commit is not a direct child of the HEAD before the When command');
  } else {
    assert.notEqual(parent.status, 0, 'the Initial commit unexpectedly has a parent');
  }
  return head;
}

const liveOnly = new Set([
  'the caller runs kogen init and configures the project\'s commands',
  'the caller signs in with the real ChatGPT browser flow and kogen provider list shows the login',
  'the caller shapes the project\'s request and answers any question it asks',
  'the caller reviews the Intent and step files and approves them',
  'the caller starts the Build and sends SIGINT during it',
  'the Build stops within 15 seconds with exit code 130 and no commit',
  'the caller discards the listed edits and builds again',
  'the Build runs at least one tool call, lands with review approved and the transcript records whether a repair happened',
  'the project\'s own acceptance command and tests pass on the new commit without Kogen',
  'the new commit has the Intent title, the Kogen-Intent trailer, no AI attribution and a signature exactly as the host\'s Git configuration says',
  'no Kogen process is alive and no credential token appears in any project or log file',
  'the release archive downloaded with curl and installed with install.sh',
  'the full deterministic suite and the packaging run from that checkout',
  'the candidate\'s deterministic suite passes with an isolated HOME and no real credentials',
  'the candidate is packaged, installed into a separate prefix and the change is observed outside its checkout',
  'the installed Kogen shapes and builds one small Kogen change there',
  'a clean checkout of the release commit',
  'no required scenario is pending, skipped, undefined or excluded and spec/check.sh passes',
  'the release built from that checkout reports the commit\'s short hash or its public development tag',
  'kogen is gone and the project and ~/.kogen are intact',
]);
const livePrefixes = ['a fresh user home on ', 'a fresh clone of ', 'a disposable repository with the candidate Kogen source'];

function refuseLiveStep(label) {
  if (liveOnly.has(label) || livePrefixes.some(prefix => label.startsWith(prefix))) {
    throw new Error(`"${label}" belongs to the @live release acceptance: run test/live/real-use.sh`);
  }
}

async function dispatch(world, pattern, values, attachment) {
  const label = plainPattern(pattern);
  const args = values;
  refuseLiveStep(label);
  if (await executorSteps(world, label, args, () => latestRunDir(world))) return;
  if (await publicArchiveSteps(world, label)) return;
  const result = () => lastResult(world);
  const root = () => world.project || world.workspace;

  if (label === 'a clean Kogen home') {
    assert.ok(world.home && fs.existsSync(world.home));
    assert.ok(!fs.existsSync(path.join(world.home, '.kogen/credentials/chatgpt.json')));
    return;
  }
  if (label === 'the installed kogen command') {
    assert.ok(fs.existsSync(path.join(world.prefix, 'bin/kogen')));
    world.commandOverride = null;
    return;
  }
  if (label.startsWith('a Git project from fixture ')) {
    const folder = args.length > 1 ? args[1] : undefined;
    await world.createProject(args[0], folder);
    return;
  }
  if (label === 'the project is initialized') {
    await initProject(world, false);
    return;
  }
  if (label === 'the project is initialized and configured') {
    await initProject(world, true);
    return;
  }
  if (label === 'readiness setup records executions outside the checkout') {
    world.readinessTrace = path.join(world.workspace, 'clean-readiness-executions');
    setConfigKey(world, 'commands.setup', JSON.stringify([`printf 'run\\n' >> '${world.readinessTrace}'`]));
    return;
  }
  if (label.startsWith('readiness has executed ')) {
    assert.equal(fs.readFileSync(world.readinessTrace, 'utf8'), 'run\n'.repeat(Number(args[0])));
    return;
  }
  if (label.startsWith('the project config sets ')) {
    setConfigKey(world, args[0], args[1]);
    return;
  }
  if (label === 'the acceptance command records its environment') {
    installAcceptanceRunner(world, 'record');
    return;
  }
  if (label.startsWith('the acceptance command is replaced by fixture runner ')) {
    installAcceptanceRunner(world, args[0]);
    return;
  }
  if (label.startsWith('the Intent ')) {
    const slug = args[0];
    const fixture = args[1];
    world.intentSlug = slug;
    copyIntent(world, slug, fixture);
    if (label.includes('is shaped')) return;
    if (label.includes('is approved and then edited')) {
      await approveThroughKogen(world, slug);
      fs.appendFileSync(intentSourceFile(world, slug, 'intent.md'), '\nA caller edit after approval.\n');
      return;
    }
    if (label.includes('is approved')) {
      await approveThroughKogen(world, slug);
      return;
    }
    if (label.includes('has landed')) {
      await approveThroughKogen(world, slug);
      world.server.configure('build-correct-first-try');
      const landed = await runProduct(world, `kogen intent build ${slug}`, { cwd: world.project });
      assert.equal(landed.code, 0, landed.stdout + landed.stderr);
      world.lastResult = landed;
      rememberBaseline(world, slug);
      world.server.configure('build-correct-first-try');
      return;
    }
    throw new Error(`Intent setup is not implemented: ${label}`);
  }
  if (label === 'no Intent named is-even exists') {
    fs.rmSync(projectFile(world, '.kogen/intents/is-even'), { recursive: true, force: true });
    return;
  }
  if (label.startsWith('the caller noted the review card hash of ')) {
    const slug = args[0];
    const card = await runProduct(world, `kogen intent approve ${slug}`, { cwd: world.project });
    assert.equal(card.code, 5, card.stdout + card.stderr);
    const hash = assertReviewCard(world, slug, card.stdout);
    world.notedHashes.set(slug, hash);
    return;
  }
  if (label.startsWith('the caller approves ')) {
    const slug = args[0];
    let hash;
    if (label.includes('with the hash from its review card')) {
      const card = await runProduct(world, `kogen intent approve ${slug}`, { cwd: world.project });
      assert.equal(card.code, 5, card.stdout + card.stderr);
      hash = assertReviewCard(world, slug, card.stdout);
    } else if (label.includes('with the hash of its acceptance baseline')) {
      hash = await reportedHash(world, slug);
    } else {
      hash = world.notedHashes.get(slug);
    }
    assert.ok(hash, 'the approval hash was not available');
    const approved = await runProduct(world, `kogen intent approve ${slug} ${hash}`, { cwd: world.project });
    world.lastResult = approved;
    return;
  }
  if (label.startsWith('the original refinement readiness receipt has status ')) {
    const base = path.join(world.project, '.kogen/local/refinements');
    const receipts = fs.readdirSync(base).map(id => path.join(base, id, 'original-readiness.json')).filter(p => fs.existsSync(p)).map(p => JSON.parse(fs.readFileSync(p, 'utf8')));
    assert.ok(receipts.some(r => r.status === args[0] && r.source === 'retained' && r.setup_executions === 0 && r.acceptance_executions === 0 && r.model_executions === 0));
    return;
  }
  if (label.startsWith('the caller revises ')) {
    const slug = args[0];
    const hash = await reportedHash(world, slug);
    await runProduct(world, `kogen intent shape ${slug} - --revise ${hash}`, { cwd: world.project, stdin: String(attachment ?? '') });
    return;
  }
  if (label === 'the caller is signed in to ChatGPT') {
    createCredentials(world, false);
    return;
  }
  if (label === 'the caller is signed in to ChatGPT with an expired access token') {
    createCredentials(world, true);
    return;
  }
  if (label === 'the caller is signed out of ChatGPT') {
    fs.rmSync(path.join(world.home, '.kogen/credentials/chatgpt.json'), { force: true });
    return;
  }
  if (label.startsWith('the file ') && label.includes('holds a ChatGPT token')) {
    const file = filePath(world, args[0]);
    mkdirp(path.dirname(file));
    fs.writeFileSync(file, JSON.stringify({ access_token: args[1] }) + '\n', { mode: 0o600 });
    return;
  }
  if (label.startsWith('the file ') && label.includes(' contains:')) {
    const file = filePath(world, args[0]);
    mkdirp(path.dirname(file));
    fs.writeFileSync(file, String(attachment ?? ''));
    return;
  }
  if (label.startsWith('the committed file ')) {
    const file = projectFile(world, args[0]);
    mkdirp(path.dirname(file));
    fs.writeFileSync(file, `${args[1]}\n`);
    git(world, ['add', '--', args[0]]);
    const committed = world.git(world.project, ['commit', '-q', '-m', `Add ${args[0]} fixture`]);
    assert.equal(committed.status, 0, committed.stderr || committed.stdout);
    return;
  }
  if (label === 'another commit is made on HEAD') {
    const file = projectFile(world, 'caller-change.txt');
    fs.writeFileSync(file, 'a separate commit made while Kogen was waiting\n');
    git(world, ['add', '--', 'caller-change.txt']);
    const committed = world.git(world.project, ['commit', '-q', '-m', 'Caller change during Build']);
    assert.equal(committed.status, 0, committed.stderr || committed.stdout);
    return;
  }
  if (label.startsWith('the fake authorization server grants only ')) {
    world.server.setGrant(args[0]);
    return;
  }
  if (label === 'the authorization server rejects refresh') {
    world.server.rejectNextRefresh();
    return;
  }
  if (label === 'the fake ChatGPT authorization server is running') {
    assert.ok(world.server.providerUrl && world.server.authUrl);
    return;
  }
  if (label.startsWith('the fake ChatGPT server plays script ')) {
    const name = args[0];
    if (name.startsWith('build-large-review-evidence')) {
      const literalPath = ':(glob)*';
      const text = 'deleted literal source\n';
      fs.writeFileSync(projectFile(world, literalPath), text);
      git(world, ['--literal-pathspecs', 'add', '--', literalPath]);
      git(world, ['commit', '-qm', 'Literal-path review fixture']);
      await approveThroughKogen(world, world.intentSlug);
      world.reviewDeletedSource = { path: literalPath, text, catalog: {
        path: literalPath, status: 'deleted', mode: '100644',
        git_object: git(world, ['rev-parse', `HEAD:${literalPath}`]),
        bytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex'),
        origin: '', rename: false,
      } };
    }
    let pauseAt = null;
    let scriptArgs = {};
    if (label.includes(' pausing at ')) pauseAt = args[1];
    if (label.includes(' with command ')) scriptArgs.command = args[1];
    if (label.includes(' with path ')) scriptArgs.path = args[1];
    world.server.configure(name, pauseAt, scriptArgs);
    return;
  }
  if (label === 'the fake ChatGPT server continues') {
    world.server.continue();
    return;
  }
  if (label === 'the readiness command is running') {
    const start = Date.now();
    while (!fs.existsSync(world.runningPidFile) && Date.now() - start < 120000) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(fs.existsSync(world.runningPidFile), 'readiness command did not reach its running marker');
    const [pid, ppid, pgid] = fs.readFileSync(world.runningPidFile, 'utf8').trim().split(/\s+/).map(Number);
    world.trackKogenGroups();
    const group = world.trackProcessGroup(pid, ppid, pgid);
    assert.ok(group, `readiness command process group was not recorded (pid=${pid}, ppid=${ppid}, pgid=${pgid})`);
    assert.ok(world.processGroupAlive(group), `readiness command process group was not alive when captured (pgid=${pgid})`);
    return;
  }
  if (label.startsWith('the caller runs "') && label.includes(' with the sign-in redirect URL on stdin')) {
    const command = args[0];
    const record = await world.invoke(command, { cwd: world.project || world.workspace, background: true, keepStdin: true });
    world.currentProcess = record;
    const authorizeUrl = await waitForAuthorizationUrl(record);
    const redirect = await getWithoutRedirect(authorizeUrl);
    assert.equal(redirect.status, 302);
    assert.ok(redirect.location);
    record.child.stdin.write(`${redirect.location}\n`);
    record.child.stdin.end();
    await record.done;
    world.remember(record);
    world.currentProcess = null;
    return;
  }
  if (label.startsWith('the browser completes sign-in for ')) {
    const record = world.currentProcess;
    assert.ok(record, 'no login command is running');
    const authorizeUrl = await waitForAuthorizationUrl(record);
    const authorize = await getWithoutRedirect(authorizeUrl);
    assert.equal(authorize.status, 302);
    assert.ok(authorize.location);
    const response = await getWithoutRedirect(authorize.location);
    assert.ok(response.status >= 200 && response.status < 400);
    return;
  }
  if (label === 'the browser sends a redirect with the wrong state') {
    const record = world.currentProcess;
    const authorizeUrl = await waitForAuthorizationUrl(record);
    const authorize = await getWithoutRedirect(authorizeUrl);
    assert.equal(authorize.status, 302);
    const wrong = new URL(authorize.location);
    wrong.searchParams.set('state', 'wrong-state');
    await getWithoutRedirect(wrong.toString());
    return;
  }
  if (label === 'the authorization request used PKCE S256 and a fresh state') {
    const request = world.server.authorizeRequests.at(-1);
    assert.ok(request, 'no authorization request reached the fake server');
    assert.equal(request.code_challenge_method, 'S256');
    assert.match(request.code_challenge || '', /^[A-Za-z0-9_-]{43}$/);
    assert.ok(request.state && request.nonce);
    if (!world.seenStates) world.seenStates = new Set();
    assert.ok(!world.seenStates.has(request.state), 'OAuth state was reused');
    world.seenStates.add(request.state);
    return;
  }
  if (label.startsWith('the installed kogen shapes "')) {
    const go = findProgram('go');
    assert.ok(go, 'Go is required to build the test-only deadline driver');
    const driver = path.join(world.workspace, 'probe-deadline-test');
    execFileSync(go, ['test', '-c', '-o', driver], {
      cwd: path.join(ACCEPTANCE, '../../cli'),
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const installRoot = path.join(world.prefix, 'lib/kogen');
    const requestFile = path.join(world.workspace, 'probe-deadline-request.txt');
    world.probeDeadlineReceipt = path.join(world.workspace, 'probe-deadline-receipt.json');
    world.requestText = String(attachment ?? '');
    fs.writeFileSync(requestFile, world.requestText);
    await world.invoke('-test.run=^TestInstalledProbeDeadline$ -test.timeout=300s', {
      executableOverride: driver,
      env: {
        KOGEN_TEST_PROBE_DEADLINE: '1', KOGEN_TEST_ROOT: installRoot, KOGEN_TEST_PROBE_SLUG: args[0],
        KOGEN_TEST_PROBE_REQUEST: requestFile, KOGEN_TEST_PROBE_RECEIPT: world.probeDeadlineReceipt,
      },
    });
    return;
  }
  if (label.startsWith('the caller runs "')) {
    const command = args[0];
    if (label.includes(' and ') && label.includes(' at the same time with stdin:')) {
      const input = String(attachment ?? '');
      world.requestText = input;
      const first = await runProduct(world, command, { cwd: world.project || world.workspace, stdin: input, background: true });
      const second = await runProduct(world, args[1], { cwd: world.project || world.workspace, stdin: input, background: true });
      const [a, b] = await Promise.all([first.done, second.done]);
      world.multiResults = [a, b];
      world.remember(b);
      return;
    }
    if (label.includes(' in the background')) {
      await runProduct(world, command, { cwd: world.project || world.archiveDir || world.workspace, background: true });
      return;
    }
    if (label.includes(' with stdin:')) {
      world.requestText = String(attachment ?? '');
      const result = await runProduct(world, command, { cwd: world.project || world.archiveDir || world.workspace, stdin: world.requestText });
      // A successful Shape publishes an uncommitted package: its bytes are the baseline "is unchanged" compares to.
      const shaped = command.match(/^kogen intent shape (\S+)/);
      if (shaped && result && result.code === 0) rememberBaseline(world, shaped[1]);
      return;
    }
    if (label.includes(' with stdin "')) {
      world.requestText = args[1];
      await runProduct(world, command, { cwd: world.project || world.archiveDir || world.workspace, stdin: world.requestText });
      return;
    }
    if (label.includes(' in the folder ')) {
      const folder = args[1];
      const cwd = path.isAbsolute(folder) ? folder : path.resolve(world.project || world.workspace, folder);
      await runProduct(world, command, { cwd });
      return;
    }
    const commandResult = await runProduct(world, command, { cwd: world.project || world.archiveDir || world.workspace });
    if (command === 'sh install.sh') {
      world.installPrefix = path.join(world.home, '.local');
      world.prefix = world.installPrefix;
    }
    world.lastResult = commandResult;
    return;
  }
  if (label.startsWith('the caller ran "')) {
    const command = args[0];
    if (command === 'sh install.sh') {
      const installed = await runProduct(world, command, { cwd: world.archiveDir || world.workspace });
      world.installPrefix = path.join(world.home, '.local');
      world.prefix = world.installPrefix;
      world.lastResult = installed;
      return;
    }
    const options = { cwd: world.project || world.archiveDir || world.workspace };
    if (label.includes(' with stdin "')) {
      options.stdin = args[1];
      world.requestText = args[1];
    }
    await runProduct(world, command, options);
    return;
  }
  if (label === 'the caller runs kogen uninstall') {
    await runProduct(world, `${world.home}/.local/bin/kogen uninstall`, { cwd: world.project || world.workspace });
    return;
  }
  return dispatchAssertions(world, label, args, attachment);
}

async function dispatchAssertions(world, label, args, attachment) {
  const actual = () => lastResult(world);
  const resultTemplate = value => assertContainsTemplate(world, actual().stdout, value, 'stdout');
  const stderrTemplate = value => assertContainsTemplate(world, actual().stderr, value, 'stderr');

  if (label.startsWith('HEAD has ') && label.includes(' new commit')) {
    const baseline = world.buildStartHead || world.headBeforeLastCommand;
    assert.ok(baseline, 'there was no HEAD before the command');
    assertNewCommit(world);
    const count = git(world, ['rev-list', '--count', `${baseline}..HEAD`]);
    assert.equal(Number(count), Number(args[0]));
    return;
  }
  if (label === 'HEAD has no commit by Kogen') {
    const message = git(world, ['log', '-1', '--format=%B']);
    assert.ok(!/^Kogen-Intent:/m.test(message), 'HEAD has a Kogen-Intent trailer');
    return;
  }
  if (label === 'HEAD is unchanged') {
    const baseline = world.headBeforeLastCommand;
    assert.equal(world.head(world.project), baseline);
    return;
  }
  if (label === 'the new commit changes exactly:') {
    assertNewCommit(world);
    const rows = parseTable(attachment).slice(1).map(row => row[0]).filter(Boolean).sort();
    assert.deepEqual(changedPathsInCommit(world), rows);
    return;
  }
  if (label === 'the new commit\'s message is:') {
    assertNewCommit(world);
    const expected = String(attachment ?? '').trimEnd();
    const actualMessage = git(world, ['log', '-1', '--format=%B']).trimEnd();
    assert.equal(actualMessage, expected);
    return;
  }
  if (label === 'the new commit is signed') {
    assertNewCommit(world);
    assert.ok(world.allowedSignersFile, 'the test allowed-signers file was not configured');
    const verified = world.git(world.project, ['-c', `gpg.ssh.allowedSignersFile=${world.allowedSignersFile}`, 'verify-commit', 'HEAD']);
    assert.equal(verified.status, 0, verified.stderr || verified.stdout || 'git verify-commit rejected HEAD');
    return;
  }
  if (label === 'the new commit is not signed') {
    assertNewCommit(world);
    const object = git(world, ['cat-file', '-p', 'HEAD']);
    assert.doesNotMatch(object, /^gpgsig /m);
    return;
  }
  if (label.startsWith('the new commit changes no path under ')) {
    assertNewCommit(world);
    const prefix = args[0].replace(/\/$/, '');
    assert.ok(!changedPathsInCommit(world).some(item => item === prefix || item.startsWith(`${prefix}/`)));
    return;
  }
  if (label.startsWith('the new commit changes ')) {
    assertNewCommit(world);
    assert.ok(changedPathsInCommit(world).includes(args[0]), `${args[0]} was not in the commit`);
    return;
  }
  if (label.startsWith('the new commit does not change ')) {
    assertNewCommit(world);
    assert.ok(!changedPathsInCommit(world).includes(args[0]), `${args[0]} was in the commit`);
    return;
  }
  if (label === 'nothing is staged') {
    assert.equal(git(world, ['diff', '--cached', '--name-only']), '');
    return;
  }
  if (label === 'no review request was sent') {
    assert.equal(world.server.requests.filter(request => request.kind === 'review').length, 0);
    return;
  }
  if (label === 'no request was sent after that command') {
    const call = world.server.responseItems.filter(item => item.name === 'shell' && item.kind === 'build').pop();
    assert.ok(call, 'the builder did not call a shell command');
    assert.ok(!world.server.requests.some(request => request.order > call.requestOrder));
    return;
  }
  if (label === 'no Kogen git invocation disabled signing or hooks') {
    const entries = fs.existsSync(world.gitLog) ? fs.readFileSync(world.gitLog, 'utf8').split(/\r?\n/).filter(Boolean) : [];
    assert.ok(entries.some(line => /\bcommit\b/.test(line)), 'no Kogen commit invocation was logged');
    assert.ok(!entries.some(line => /(?:--no-gpg-sign|(?:^|\s)(?:-n|--no-verify)(?:\s|$)|commit\.gpgsign\s*=\s*false|core\.hooksPath\s*=\s*(?:\/dev\/null|"?"?))/i.test(line)));
    return;
  }
  if (label.startsWith('no Kogen git invocation used ')) {
    const entries = fs.existsSync(world.gitLog) ? fs.readFileSync(world.gitLog, 'utf8').split(/\r?\n/).filter(Boolean) : [];
    assert.ok(entries.some(line => /\bcommit\b/.test(line)), 'no Kogen commit invocation was logged');
    const forbidden = /(?:^|\s)(?:push|fetch|rebase|merge|cherry-pick|reset|stash|switch|checkout)(?:\s|$)|\bcommit\b.*--amend/;
    assert.ok(!entries.some(line => forbidden.test(line)), entries.join('\n'));
    return;
  }

  if (label.startsWith('an empty folder ')) {
    const dir = path.join(world.workspace, args[0]);
    mkdirp(dir);
    world.emptyFolders.set(args[0], dir);
    return;
  }
  if (label.startsWith('the release archive for this platform')) {
    extractArchive(world);
    return;
  }
  if (label === 'the extracted archive has no lib/VERSION') {
    assert.ok(world.archiveDir, 'extract the release archive first');
    // Only the metadata is corrupted. Keep the real payload available without
    // allowing this scenario to remove files from the suite-owned extraction.
    const source = world.archiveDir;
    const damaged = path.join(world.workspace, 'damaged-release');
    mkdirp(path.join(damaged, 'lib'));
    for (const name of fs.readdirSync(source)) {
      if (name === 'lib') continue;
      if (name === 'bin') copyTree(path.join(source, name), path.join(damaged, name));
      else fs.symlinkSync(path.join(source, name), path.join(damaged, name));
    }
    for (const name of fs.readdirSync(path.join(source, 'lib'))) {
      if (name !== 'VERSION' && name !== 'VERSION.json') {
        fs.symlinkSync(path.join(source, 'lib', name), path.join(damaged, 'lib', name));
      }
    }
    world.archiveDir = damaged;
    return;
  }
  if (label === 'the installed kogen has no lib/VERSION') {
    const source = extractArchive(world);
    const prefix = path.join(world.workspace, 'damaged-prefix');
    execFileSync('/bin/sh', [path.join(source, 'install.sh'), '--prefix', prefix], {
      cwd: source,
      env: world.env(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    fs.rmSync(path.join(prefix, 'lib/kogen/lib/VERSION'), { force: true });
    fs.rmSync(path.join(prefix, 'lib/kogen/lib/VERSION.json'), { force: true });
    world.prefix = prefix;
    return;
  }
  if (label === 'the caller ran "sh install.sh"') {
    await runProduct(world, 'sh install.sh', { cwd: world.archiveDir || world.workspace });
    world.installPrefix = path.join(world.home, '.local');
    world.prefix = world.installPrefix;
    return;
  }
  if (label === 'a local Node distribution serves the real pinned Node and a newer non-LTS catalog entry') {
    await serveNodeDistribution(world);
    return;
  }
  if (label === 'the installer downloaded the catalog and selected LTS archive from the local Node distribution') {
    const fixture = world.nodeDistribution;
    assert.ok(fixture, 'the local Node distribution must be running');
    assert.deepEqual(fixture.requests, ['/index.tab', fixture.archivePath]);
    return;
  }
  if (label === 'the installed Node reports the real fixture version') {
    const node = path.join(world.home, '.local/lib/kogen/node/bin/node');
    assert.equal(execFileSync(node, ['--version'], { encoding: 'utf8' }).trim(), world.nodeDistribution.version);
    return;
  }
  if (label === 'no erl, elixir, mix or go program is on PATH') {
    world.hiddenPrograms.add('erl');
    world.hiddenPrograms.add('elixir');
    world.hiddenPrograms.add('mix');
    world.hiddenPrograms.add('go');
    return;
  }
  if (label.startsWith('the program ')) {
    const program = args[0];
    if (program === 'node') world.hiddenPrograms.add(program);
    else {
      const current = world.basePath();
      assert.equal(findProgram(program, current), null, `${program} unexpectedly exists on PATH`);
      world.hiddenPrograms.add(program);
    }
    return;
  }
  if (label.startsWith('uname reports ')) {
    const toolPath = path.join(world.workspace, 'fake-platform-tools');
    mkdirp(toolPath);
    const uname = path.join(toolPath, 'uname');
    fs.writeFileSync(uname, `#!/bin/sh\nif [ "$1" = "-s" ]; then printf '%s\\n' ${shellQuote(args[0])}; else printf '%s\\n' ${shellQuote(args[1])}; fi\n`);
    fs.chmodSync(uname, 0o755);
    world.toolPath = toolPath;
    return;
  }
  if (label === 'node 22 or newer is on PATH') {
    const node = path.join(NODE24, 'node');
    const out = execFileSync(node, ['-p', 'process.execPath'], { encoding: 'utf8' }).trim();
    assert.ok(out.startsWith(NODE24));
    world.nodePath = out;
    world.hiddenPrograms.delete('node');
    return;
  }
  if (label.startsWith('a broken program ')) {
    const program = args[0];
    world.toolPath = path.join(world.workspace, 'broken-tools');
    mkdirp(world.toolPath);
    const file = path.join(world.toolPath, program);
    const runnerFallback = program === 'node'
      ? `case "$1" in */cucumber-js|cucumber-js) exec ${shellQuote(path.join(NODE24, 'node'))} "$@" ;; esac\n`
      : '';
    fs.writeFileSync(file, `#!/bin/sh\n${runnerFallback}exit 97\n`);
    fs.chmodSync(file, 0o755);
    return;
  }
  if (label.startsWith('the environment variable ')) {
    if (!world.extraEnv) world.extraEnv = {};
    world.extraEnv[args[0]] = args[1];
    return;
  }
  if (label === 'git user.name and user.email are not set') {
    world.setIdentity(false);
    return;
  }
  if (label === 'a merge is in progress') {
    const gitDir = world.gitDir();
    fs.writeFileSync(path.join(gitDir, 'MERGE_HEAD'), `${'0'.repeat(40)}\n`);
    return;
  }
  if (label === 'the project has a build lock of a process that is not running') {
    const lock = projectFile(world, '.kogen/local/build.lock');
    mkdirp(path.dirname(lock));
    fs.writeFileSync(lock, '987654321\n');
    return;
  }
  if (label === 'a commit-msg hook that rejects every message') {
    installHook(world, 'commit-msg', '#!/bin/sh\necho "commit-msg: this message is not allowed" >&2\nexit 1\n');
    return;
  }
  if (label.startsWith('a pre-commit hook that sleeps for ')) {
    world.preCommitMarker = path.join(world.workspace, 'pre-commit-running.marker');
    installHook(world, 'pre-commit', `#!/bin/sh\nprintf '%s %s %s\\n' "$$" "$PPID" "$(kogen-pgid)" > ${shellQuote(world.preCommitMarker)}\nsleep ${args[0]}\n`);
    return;
  }
  if (label.startsWith('a pre-commit hook that appends a line to ')) {
    const rel = args[0];
    installHook(world, 'pre-commit', `#!/bin/sh\nprintf '%s\\n' 'changed by pre-commit hook' >> ${shellQuote(rel)}\ngit add -- ${shellQuote(rel)}\n`);
    return;
  }
  if (label.startsWith('a post-commit hook that sleeps for ')) {
    const marker = path.join(world.workspace, 'post-commit-paused.marker');
    world.postCommitMarker = marker;
    installHook(world, 'post-commit', `#!/bin/sh\nprintf '%s %s %s\\n' "$$" "$PPID" "$(kogen-pgid)" > ${shellQuote(marker)}\nsleep ${args[0]}\n`);
    return;
  }
  if (label.startsWith('commit signing is configured with a test SSH key')) {
    configureSigning(world, false);
    return;
  }
  if (label.startsWith('commit signing is configured with a missing key')) {
    configureSigning(world, true);
    return;
  }
  if (label === 'kogen logs at debug level') {
    world.extraEnv.KOGEN_LOG_LEVEL = 'debug';
    return;
  }
  if (label.startsWith('the fake ChatGPT server reaches ')) {
    await reachPause(world, args[0]);
    return;
  }
  if (label.startsWith('the fake ChatGPT server has sent the feedback of verification pass ')) {
    const n = Number(args[0]);
    await waitForServerRequest(world, `Verification pass ${n} is not green.`);
    return;
  }

  if (label.startsWith('the Build reaches ')) {
    await reachPause(world, args[0]);
    return;
  }
  if (label === 'the background command finishes') {
    await world.waitFor(world.currentProcess, 15 * 60 * 1000);
    return;
  }
  if (label.startsWith('the caller sends ')) {
    const signal = args.at(-1);
    const record = world.currentProcess;
    world.lastResult = record;
    if (label.includes('to the process group of the Build\'s running command')) {
      process.kill(-runningCommandGroup(world), signal);
      // A signal alone does not show that cancellation was ignored; observe the negative case.
      await new Promise(resolve => setTimeout(resolve, 2000));
    } else {
      world.sendSignal(record, signal);
      await world.waitFor(record, 15000);
      world.lastResult = record;
    }
    return;
  }
  if (label === 'the kogen command is still running') {
    const record = world.currentProcess;
    assert.ok(record && record.child.exitCode === null && record.child.signalCode === null, 'the kogen command has exited');
    process.kill(record.child.pid, 0);
    return;
  }
  if (label.startsWith('within ')) {
    if (label.includes('the kogen command has exited')) {
      const seconds = Number(args[0]);
      const record = world.currentProcess || world.lastResult;
      assert.ok(record, 'no Kogen command result is available');
      if (record.code === null) await world.waitFor(record, seconds * 1000);
      else assert.ok(record.code !== null, 'the kogen command has not exited');
      return;
    }
    if (label.includes('no process of the Build command')) {
      const seconds = Number(args[0]);
      const start = Date.now();
      await world.verifyWatchedCommandGroups();
      const groups = new Set([...world.kogenGroups, ...world.commandGroups]);
      assert.ok(groups.size, 'no Build command process group was recorded');
      while (Date.now() - start < seconds * 1000) {
        if (![...groups].some(group => world.processGroupAlive(group))) return;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.fail('a process in the Build command process group is still running');
    }
  }
  if (label === 'the post-commit hook is running') {
    const start = Date.now();
    while (!fs.existsSync(world.postCommitMarker) && Date.now() - start < 120000) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(fs.existsSync(world.postCommitMarker), 'post-commit hook did not reach its pause');
    const [pid, ppid, pgid] = fs.readFileSync(world.postCommitMarker, 'utf8').trim().split(/\s+/).map(Number);
    world.trackProcessGroup(pid, ppid, pgid);
    return;
  }
  if (label === 'both commands exit 0') {
    const actualCodes = (world.multiResults || []).map(item => item.code);
    const output = (world.multiResults || []).map((item, index) => `command ${index + 1} (exit ${item.code})\nstdout:\n${item.stdout}\nstderr:\n${item.stderr}`).join('\n--- next command ---\n');
    assert.deepEqual(actualCodes, [0, 0], output);
    return;
  }
  if (label.startsWith('the exit code is ')) {
    if (world.currentProcess && (!world.lastResult || world.lastResult === world.currentProcess) && world.currentProcess.code === null) await world.waitFor(world.currentProcess, 15000);
    assert.equal(actual().code, Number(args[0]), `${actual().stdout}${actual().stderr}`);
    return;
  }
  if (label.startsWith('stdout shows the review card of ')) {
    assertReviewCard(world, args[0], actual().stdout);
    return;
  }
  if (label.startsWith('stdout contains ')) {
    assertContainsTemplate(world, actual().stdout, args[0], 'stdout');
    return;
  }
  if (label === 'stdout contains:') {
    assertContainsTemplate(world, actual().stdout, String(attachment ?? ''), 'stdout');
    return;
  }
  if (label.startsWith('stdout does not contain ')) {
    assert.ok(!actual().stdout.includes(args[0]), `stdout unexpectedly contained ${args[0]}`);
    return;
  }
  if (label.startsWith('stderr does not contain ')) {
    assert.ok(!actual().stderr.includes(args[0]), `stderr unexpectedly contained ${args[0]}`);
    return;
  }
  if (label === 'stdout is:') {
    exactTemplate(world, actual().stdout, String(attachment ?? ''), 'stdout');
    return;
  }
  if (label.startsWith('stdout matches ')) {
    const source = args[0].replace(/\$$/, '(?:\\r?\\n)?$');
    assert.match(actual().stdout, new RegExp(source));
    return;
  }
  if (label.startsWith('the first line of stdout is ')) {
    const first = actual().stdout.split(/\r?\n/)[0];
    assert.match(first, outputPattern(world, args[0]));
    return;
  }
  if (label.startsWith('the last line of stdout matches ')) {
    const lines = actual().stdout.trimEnd().split(/\r?\n/);
    assert.match(lines.at(-1), new RegExp(args[0]));
    return;
  }
  if (label.startsWith('the rest of stdout after a blank line is the help page ')) {
    const page = args[0];
    const expected = page === 'top' ? topHelp : page === 'intent' ? intentHelp : providerHelp;
    const separator = actual().stdout.match(/\r?\n\r?\n/);
    assert.ok(separator, 'stdout did not contain a blank line');
    const rest = actual().stdout.slice(separator.index + separator[0].length);
    assert.equal(rest, expected);
    return;
  }
  if (label.startsWith('stderr contains ')) {
    if (label === 'stderr contains debug log lines') assert.match(actual().stderr, /^\[debug\] /m);
    else assertContainsTemplate(world, actual().stderr, args[0], 'stderr');
    return;
  }
  if (label.startsWith('stderr matches ')) {
    assert.match(actual().stderr, new RegExp(args[0]));
    return;
  }
  if (label.startsWith('the file ') || label.startsWith('the folder ')) {
    return fileAssertions(world, label, args, attachment, actual);
  }
  if (label.startsWith('the path ')) {
    const target = filePath(world, args[0]);
    const changed = statusPaths(world).includes(path.relative(world.project, target).split(path.sep).join('/'));
    assert.equal(changed, true, `${args[0]} does not have uncommitted changes`);
    return;
  }
  if (label.startsWith('the project has the Kogen configuration and ignore line written but not committed')) {
    const configFile = projectFile(world, '.kogen/project.yaml');
    mkdirp(path.dirname(configFile));
    fs.writeFileSync(configFile, initTemplate());
    fs.writeFileSync(projectFile(world, '.kogen/models.yaml'), initModelsTemplate());
    const ignore = projectFile(world, '.gitignore');
    let text = fs.existsSync(ignore) ? fs.readFileSync(ignore, 'utf8') : '';
    if (!text.split(/\r?\n/).includes('.kogen/local/')) text += `${text && !text.endsWith('\n') ? '\n' : ''}.kogen/local/\n`;
    fs.writeFileSync(ignore, text);
    return;
  }
  if (label === 'the working tree is unchanged') {
    const paths = statusPaths(world);
    assert.deepEqual(paths, []);
    return;
  }
  if (label === 'the working tree has no changes outside the Intent\'s files') {
    const ownFolder = `.kogen/intents/${world.intentSlug}/`;
    const allowed = new Set(acceptanceFiles(world, world.intentSlug));
    const changed = statusPaths(world);
    const outside = changed.filter(item => !item.startsWith(ownFolder) && !allowed.has(item));
    assert.deepEqual(outside, []);
    return;
  }
  if (label.startsWith('no file in ')) {
    const snapshot = world.homeBeforeInstall || captureFolder(world, args[0]);
    const prefixPath = filePath(world, args[1]);
    const now = new Map(walkFiles(snapshot.root).map(entry => [entry.relative, entry.symlink ? `link:${entry.symlink}` : entry.digest]));
    const changedOutside = new Set([...snapshot.map.keys(), ...now.keys()]);
    for (const rel of changedOutside) {
      const full = path.join(snapshot.root, rel);
      if (pathInside(prefixPath, full)) continue;
      if (snapshot.map.get(rel) !== now.get(rel)) assert.fail(`file outside install prefix changed: ${rel}`);
    }
    return;
  }
  if (label.startsWith('no file under ')) {
    assert.ok(checkNoToken(filePath(world, args[0]), FAKE_ACCESS_TOKEN), 'fake credential token was found in a file');
    return;
  }
  if (label === 'neither stdout nor stderr contains the fake access token') {
    assert.ok(!actual().stdout.includes(FAKE_ACCESS_TOKEN) && !actual().stderr.includes(FAKE_ACCESS_TOKEN));
    return;
  }
  if (label.startsWith('no Kogen process had the fake access token')) {
    const records = [...world.processes].filter(proc => proc.isKogen);
    assert.ok(records.length, 'no Kogen command process was recorded');
    const raw = records.flatMap(proc => [...proc.processTexts.values()].flatMap(values => [...values]));
    assert.ok(raw.length, 'no raw process listing was recorded for Kogen descendants');
    assert.ok(raw.every(text => !text.includes(FAKE_ACCESS_TOKEN)), 'fake token appeared in a Kogen process argument or environment');
    return;
  }
  if (label.startsWith('no Kogen process had the request text')) {
    const requestText = world.requestText || 'Add calc.is_even(n).';
    const records = [...world.processes].filter(proc => proc.isKogen);
    assert.ok(records.length, 'no Kogen command process was recorded');
    const argumentsSeen = records.flatMap(proc => [...proc.processArguments.values()].flatMap(values => [...values]));
    assert.ok(argumentsSeen.length, 'no raw process arguments were recorded for Kogen descendants');
    assert.ok(argumentsSeen.every(text => !text.includes(requestText)), 'request text appeared in Kogen process arguments');
    return;
  }
  if (label === 'the output names the commit on HEAD') {
    const result = actual();
    const head = world.head(world.project);
    assert.ok(head, 'the project has no HEAD');
    const output = `${result.stdout}\n${result.stderr}`;
    assert.ok(output.includes(head) || output.includes(head.slice(0, 8)), `the output does not name commit ${head}\n${output}`);
    return;
  }
  if (label === 'the Build\'s command is still running') {
    assert.ok(runningCommandGroup(world), 'the Build command is not running');
    return;
  }
  if (label === 'no process of the Build command\'s process group is running') {
    await world.verifyWatchedCommandGroups();
    const groups = new Set([...world.kogenGroups, ...world.commandGroups]);
    assert.ok(groups.size, 'no Build command process group was recorded');
    assert.ok(![...groups].some(group => world.processGroupAlive(group)), 'a process of the Build command process group is still running');
    return;
  }
  if (label === 'no process started by the Build\'s commands is running') {
    await world.verifyWatchedCommandGroups();
    assert.ok(world.commandWatchers.some(watcher => watcher.watched), 'no Build command process was watched');
    assert.ok(world.commandGroups.size, 'no Build command process group was recorded');
    assert.ok(![...world.commandGroups].some(group => world.processGroupAlive(group)), 'a process started by the Build commands is still running');
    return;
  }
  if (label.startsWith('no request contains ')) {
    assert.ok(!world.server.requests.some(request => request.text.includes(args[0])));
    return;
  }
  if (label.startsWith('the fake ChatGPT server received ')) {
    const expected = label === 'the fake ChatGPT server received 0 requests' ? 0 : Number(args[0]);
    assert.equal(world.server.requests.length, expected);
    return;
  }
  if (label.startsWith('the authorization server received ')) {
    assert.equal(world.server.refreshRequests, Number(args[0]));
    return;
  }
  if (label === 'the saved refresh token is the rotated one') {
    assert.equal(currentCredential(world)?.refresh_token, ROTATED_REFRESH_TOKEN);
    return;
  }
  if (label.startsWith('request ')) return requestAssertions(world, label, args);
  if (label === 'no builder request was sent after review began') {
    const first = world.server.requests.find(request => request.kind === 'review');
    assert.ok(first, 'no review request was received');
    assert.ok(!world.server.requests.some(request => request.kind === 'build' && request.order > first.order), 'a new builder request followed review');
    return;
  }
  if (label.startsWith('the Build records ')) {
    const result = JSON.parse(fs.readFileSync(path.join(latestRunDir(world), 'result.json'), 'utf8'));
    assert.equal(result.reviews, Number(args[0]));
    assert.equal(result.passes, Number(args[1]));
    return;
  }
  if (label.startsWith('the committed contents of ')) {
    const contents = git(world, ['show', `HEAD:${args[0]}`]);
    assert.ok(contents.includes(args[1]), `committed ${args[0]} did not contain ${args[1]}`);
    return;
  }
  if (label.startsWith('the review request')) return reviewAssertions(world, label, args);
  if (label.startsWith('the request after ')) return afterRequestAssertions(world, label, args);
  if (label.startsWith('the tool result for ')) return toolResultAssertions(world, label, args);
  if (label.startsWith('the tool calls ran in the order ')) {
    const names = world.server.toolResults.filter(item => item.kind === 'build').map(item =>
      ['shell', 'probe', 'read_file', 'write_file'].includes(item.name)
        ? `${item.name} ${toolArg(item)}`
        : item.name);
    assert.deepEqual(names, args[0].split(', '));
    return;
  }
  if (label.startsWith('the run log ')) return runLogAssertions(world, label, args);
  if (label === 'every tool call in the run log ran once') {
    const calls = runEvents(world).filter(event => event.event === 'tool_call');
    assert.ok(calls.length > 0, 'run log contains no tool_call events');
    const expected = world.server.responseItems.filter(item => item.kind === 'build').map(item => item.callId).sort();
    const actual = calls.map(event => event.call_id).sort();
    assert.deepEqual(actual, expected, 'run log tool_call ids do not match the calls emitted by the fake server');
    for (const id of expected) assert.equal(actual.filter(found => found === id).length, 1, `run log contains ${id} other than once`);
    return;
  }
  if (label.startsWith('the recorded acceptance environment has ')) {
    const env = JSON.parse(fs.readFileSync(path.join(latestRunDir(world), 'acceptance-env.json'), 'utf8'));
    if (label.includes('KOGEN_ACCEPTANCE_FEATURES')) assert.equal(env.features, args[0]);
    else {
      assert.ok(pathInside(projectFile(world, args[0]), path.resolve(env.report)), `${env.report} is outside ${args[0]}`);
      assert.ok(path.isAbsolute(env.report));
    }
    return;
  }
  if (label.startsWith('the probe ran outside')) {
    const logged = fs.existsSync(world.pythonCwdLog) ? fs.readFileSync(world.pythonCwdLog, 'utf8').trim().split(/\r?\n/) : [];
    const project = fs.realpathSync(world.project);
    const temp = fs.realpathSync(world.tempDir);
    assert.ok(logged.some(cwd => {
      // The wrapper records `pwd -P` while the scratch directory still exists.
      const realCwd = path.resolve(cwd);
      return realCwd !== project && pathInside(temp, realCwd) && path.basename(realCwd).startsWith('kogen-probe-');
    }), 'probe did not run from a scratch folder outside the project');
    return;
  }
  if (label === 'no probe scratch folder is left behind') {
    const leftovers = fs.readdirSync(fs.realpathSync(world.tempDir)).filter(name => name.startsWith('kogen-probe-'));
    assert.deepEqual(leftovers, []);
    return;
  }
  if (label === 'the deadline driver verified the five-minute policy and real timeout cleanup at 200 milliseconds') {
    assert.ok(world.probeDeadlineReceipt, 'the deadline driver was not run');
    const driver = actual();
    assert.ok(fs.existsSync(world.probeDeadlineReceipt),
      `the deadline driver wrote no receipt (exit ${driver.code}): ${(driver.stdout + driver.stderr).trim().split(/\r?\n/).slice(-12).join(' | ')}`);
    const receipt = JSON.parse(fs.readFileSync(world.probeDeadlineReceipt, 'utf8'));
    assert.equal(receipt.original_timeout_ms, 300000);
    assert.equal(receipt.executed_timeout_ms, 200);
    assert.equal(receipt.command, 'sleep 600');
    assert.equal(receipt.timed_out, true);
    assert.equal(receipt.process_group_stopped, true);
    assert.equal(receipt.scratch_removed, true);
    assert.equal(receipt.shape_exit, 0);
    assert.ok(Number.isInteger(receipt.pgid) && receipt.pgid > 1);
    assert.equal(world.processGroupAlive(receipt.pgid), false);
    assert.equal(fs.existsSync(receipt.scratch), false);
    await world.attach(JSON.stringify(receipt), 'application/json');
    return;
  }
  if (label === 'every stdout line so far is a result line of kogen') {
    const lines = actual().stdout.split(/\r?\n/).filter(Boolean);
    assert.ok(lines.length, 'Kogen had not written a protocol line to stdout');
    assert.ok(lines.every(line => /^building [a-z0-9][a-z0-9-]*$/.test(line)), `stdout contained a line outside the Kogen result grammar: ${lines.join('\\n')}`);
    return;
  }
  if (label === 'the caller discards the edits listed in the last Build output') {
    const edited = world.lastBuildWithEdits?.stdout.match(/^  edited: (.+)$/m)?.[1];
    assert.ok(edited, 'the last Build output did not list its edits');
    const changed = edited.split(', ').map(value => value.trim()).filter(Boolean);
    const tracked = changed.filter(value => world.git(world.project, ['ls-files', '--error-unmatch', '--', value]).status === 0);
    const untracked = changed.filter(value => !tracked.includes(value));
    if (tracked.length) git(world, ['restore', '--staged', '--worktree', '--', ...tracked]);
    if (untracked.length) {
      const cleaned = world.git(world.project, ['clean', '-fd', '--', ...untracked]);
      assert.equal(cleaned.status, 0, cleaned.stderr || cleaned.stdout);
    }
    world.lastBuildWithEdits = null;
    return;
  }
  throw new Error(`step is registered but not implemented: ${label}`);
}

module.exports = { dispatch, plainPattern };

