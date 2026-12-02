const assert = require('node:assert/strict');
const checks = [['go-format','gofmt -l .'],['go-test','go test ./...'],['go-vet','go vet ./...'],['go-build','go build ./...']];
function fixture(field, glob, configured = false) {
  return `version: 1
commands:
  setup:
    - '(cd cli && go mod download)'
${configured ? "    - 'cd test/acceptance && npm ci --silent --no-audit --no-fund'\n    - 'cd spec && npm ci --silent --no-audit --no-fund'\n" : ''}  fix: []
  checks:
${checks.map(([name, tool]) => `    - name: ${name}\n      run: '(cd cli && ${tool})'\n`).join('')}    - name: paths
      run: 'echo --require ''features/steps/*.js'''
${configured ? "    - {name: self-go-race, run: 'cd cli && go test -race ./...'}\n    - {name: self-spec, run: 'cd spec && sh check.sh'}\n" : ''}  acceptance:
    run: 'NODE_PATH="$KOGEN_CUCUMBER" "$KOGEN_NODE" "$KOGEN_CUCUMBER/@cucumber/cucumber/bin/cucumber.js" --strict --require ''${glob}'' --format "message:$KOGEN_ACCEPTANCE_REPORT" "$KOGEN_ACCEPTANCE_FEATURES"'
    steps_dir: '${field}'
protect: ['features/steps/**']
`;
}
function defects(text, dir, defect) {
  const field = `    steps_dir: '${dir}'`;
  const run = text.split('\n').find(l => l.includes('NODE_PATH='));
  const req = `--require ''${dir}/*.js''`;
  const replacements = {
    'missing field': [field, field.replace(/(\w+):/, '$1_$1:')],
    'duplicate field': [field, field + '\n' + field],
    'missing runner': [run, run.replace(/(\w+):/, '$1_$1:')],
    'duplicate runner': [run, run + '\n' + run],
    'mismatched require': [run, run.replace(req, "--require ''examples/tiny_tasks/features/steps/*.js''")],
    'duplicate require': [run, run.replace(req, req + ' ' + req)],
    'missing module setup': ['(cd cli && go mod download)', 'go mod download'],
    'missing bundled runner': ['$KOGEN_CUCUMBER/@cucumber/cucumber/bin/cucumber.js', 'cucumber.js'],
    'unquoted Node': ['"$KOGEN_NODE"', '$KOGEN_NODE'],
    'unquoted report': ['"message:$KOGEN_ACCEPTANCE_REPORT"', 'message:$KOGEN_ACCEPTANCE_REPORT'],
    'unquoted features': ['"$KOGEN_ACCEPTANCE_FEATURES"', '$KOGEN_ACCEPTANCE_FEATURES']
  };
  for (const [name, tool] of checks) replacements['missing nested ' + name] = [`(cd cli && ${tool})`, tool];
  const [old, value] = replacements[defect];
  assert.ok(text.includes(old));
  return text.replace(old, value);
}
function observe(output, field, glob) {
  assert.equal(output, fixture(field, glob, true));
}
module.exports = { fixture, defects, observe };
