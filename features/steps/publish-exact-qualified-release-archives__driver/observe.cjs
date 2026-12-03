'use strict';
// Judges one recorded uploader run: node observe.cjs <run.json>
// run.json: { expected: {name: sha256}, finalAssets: {name: sha256}, events: [{method, path, authorized, body?}] }
// Exit 0 and print "ok" when the run authorized every request, created only a draft, left exactly the expected
// assets and published once as its last write; otherwise print each problem and exit 1.
const fs = require('node:fs');

function judge(run) {
  const problems = [];
  const events = run.events || [];
  const writes = events.filter(e => e.method !== 'GET');
  for (const e of events) if (!e.authorized) problems.push(`unauthorized request ${e.method} ${e.path}`);
  for (const e of writes) {
    if (e.method === 'POST' && /\/releases$/.test(e.path) && !(e.body && e.body.draft === true)) problems.push('release created without draft');
  }
  const publishes = writes.filter(e => e.method === 'PATCH' && e.body && e.body.draft === false);
  if (publishes.length !== 1) problems.push(`published ${publishes.length} times, expected exactly once`);
  else if (writes[writes.length - 1] !== publishes[0]) problems.push('a write happened after publishing');
  const want = Object.entries(run.expected || {}).sort();
  const got = Object.entries(run.finalAssets || {}).sort();
  if (JSON.stringify(want) !== JSON.stringify(got)) problems.push(`assets differ: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  return problems;
}

module.exports = { judge };

if (require.main === module) {
  const problems = judge(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')));
  if (problems.length === 0) { process.stdout.write('ok\n'); process.exit(0); }
  process.stdout.write(problems.map(p => `problem: ${p}\n`).join(''));
  process.exit(1);
}
