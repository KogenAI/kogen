'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Given, When, Then, After, AfterAll } = require('@cucumber/cucumber');
const F = require('./kogen-derive-valid-slug-instead-of-refusing__driver/fixture.cjs');
const p = 'kogen-derive-valid-slug-instead-of-refusing: ';
Given(p + 'an isolated CLI project', { timeout: 120000 }, async function () { this.slugCase = await F.create(); });
When(p + 'I shape with {string}', { timeout: 120000 }, async function (raw) { this.shaped = await F.shape(this.slugCase, raw); });
Then(p + 'a short Intent is published and reported', function () { F.observeShape(this.shaped); });
Then(p + 'all slug problems are reported with suggestion {string}', function (suggestion, table) {
  const d = this.shaped;
  assert.equal(d.code, 2, d.out);
  assert.ok(d.out.includes('intent/invalid_slug'), d.out);
  for (const [problem] of table.raw()) assert.ok(d.out.includes(problem), `missing ${problem}: ${d.out}`);
  assert.ok(d.out.includes(suggestion), `missing suggestion: ${d.out}`);
  assert.equal(this.slugCase.calls, 0, 'invalid slug contacted the provider');
  assert.deepEqual(d.names, [], 'invalid slug published an Intent');
});
Then(p + 'the Intent can be approved built and resumed through the original slug', { timeout: 120000 }, async function () {
  F.observeLifecycle(await F.lifecycle(this.slugCase, this.shaped), this.shaped.slug);
});
Then(p + 'the second Intent can be blocked and recovered with its settled identity', { timeout: 120000 }, async function () {
  F.observeLifecycle(await F.lifecycle(this.slugCase, this.second, 'recover'), this.second.slug, 'recover');
});
Then(p + 'shaping {string} produces a different stable Intent', { timeout: 120000 }, async function (other) {
  F.observeShape(this.shaped);
  this.second = await F.shape(this.slugCase, other); F.observeShape(this.second);
  assert.notEqual(this.second.slug, this.shaped.slug, 'long slugs collided');
  const md = fs.readFileSync(path.join(this.slugCase.repo, '.kogen/intents', this.shaped.slug, 'intent.md'), 'utf8');
  const again = await this.slugCase.cli(['intent', 'shape', this.shaped.raw, path.join(this.slugCase.root, 'request.md')]);
  assert.ok(again.out.includes(this.shaped.slug) && !again.out.includes('invalid_slug'), again.out);
  assert.equal(fs.readFileSync(path.join(this.slugCase.repo, '.kogen/intents', this.shaped.slug, 'intent.md'), 'utf8'), md, 'repeated original changed identity');
  assert.equal(fs.readdirSync(path.join(this.slugCase.repo, '.kogen/intents')).length, 2, 'repeated lookup created another Intent');
  // Both drafts are legitimate fixture inputs. Record them so neither Intent's
  // step file is unrelated dirty work when the other Intent is built.
  this.slugCase.git(['add', '.kogen/intents', 'features']);
  this.slugCase.git(['commit', '-qm', 'Record shaped fixture Intents']);
});
After(async function () { if (this.slugCase) await this.slugCase.close(); });
AfterAll(function () { F.cleanupInstall(); });
