'use strict';
const {Given,When,Then,setDefaultTimeout} = require('@cucumber/cucumber');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const driver = require('./attribute-claude-code-receipts-to-their-builder__driver/run.cjs');
const prefix = 'attribute-claude-code-receipts-to-their-builder: ';
const root = path.resolve(__dirname,'../..');
setDefaultTimeout(119000);
Given(prefix+'two builders with these distinct start identities', function(table) {
  this.expected = Object.fromEntries(table.hashes().map(r => [r.builder,{version:r.version,source:r.source}]));
  assert.equal(Object.keys(this.expected).length,2);
});
When(prefix+'A starts, B starts and finishes, then A finishes after B updates its result', async function() {
  this.receipts = await driver.exercise(this.expected);
});
Then(prefix+'each attempt contains its own start identity',function() { driver.observeOwn(this.receipts,this.expected); });
Then(prefix+'the foreign result retains its own builder identity',function() { driver.observeForeign(this.receipts); });
Given(prefix+'the project check configuration',function() {
  const config = fs.readFileSync(path.join(root,'.kogen/project.yaml'),'utf8');
  const checks = config.split('  checks:\n')[1].split('  acceptance:\n')[0];
  this.checks = [...checks.matchAll(/    - name: (.+)\n      run: '((?:[^']|'')*)'\n/g)].map(m => ({name:m[1],run:m[2].replaceAll("''","'" )}));
  assert.equal(this.checks.length,(checks.match(/- name:/g)||[]).length,'read every configured check');
  assert.ok(this.checks.length>0);
});
When(prefix+'the fast configured checks run without duplicating the native suite gate',function() {
  this.results = this.checks.filter(check=>check.name!=='suite').map(check=>{
    const r=cp.spawnSync('/bin/sh',['-c',check.run],{cwd:root,env:process.env,encoding:'utf8',timeout:90000});
    return {...check,code:r.status,error:r.error,output:(r.stdout||'')+(r.stderr||'')};
  });
});
Then(prefix+'the fast checks pass and native verification retains every configured check',function(table) {
  assert.deepEqual(this.checks,table.hashes(),'native verification must retain the entire configured check selection, including suite');
  assert.deepEqual(this.results.map(r=>r.name),this.checks.filter(r=>r.name!=='suite').map(r=>r.name));
  for(const r of this.results) {
    assert.equal(r.error,undefined,`${r.name}: ${r.run}: ${r.error}\n${r.output}`);
    assert.equal(r.code,0,`${r.name}: ${r.run} exit ${r.code}\n${r.output}`);
  }
  assert.ok(this.checks.some(r=>r.name==='suite'),'the full suite must remain a configured native verification check; this scenario does not replace its result');
});
