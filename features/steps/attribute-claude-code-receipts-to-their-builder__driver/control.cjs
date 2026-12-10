'use strict';
// Qualify the final lifecycle driver with real attempts, not synthetic runner output.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const slug = 'attribute-claude-code-receipts-to-their-builder';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-observer-'));
try {
  for (const dir of ['cli', 'features/steps/'+slug+'__driver', 'test/acceptance/fixtures/claude']) {
    fs.cpSync(path.join(root,dir), path.join(temp,dir), {recursive:true});
  }
  const controls = JSON.parse(fs.readFileSync(path.join(root,'.kogen/intents',slug,'controls.json'),'utf8'));
  const apply = files => {
    for (const [file, value] of Object.entries(files)) {
      if (typeof value === 'string') fs.writeFileSync(path.join(temp,file),value);
      else {
        const r = cp.spawnSync('git',['apply','--unsafe-paths','-'], {cwd:temp,input:value.patch,encoding:'utf8'});
        assert.equal(r.status,0,`control patch ${file}: ${r.stderr}`);
      }
    }
  };
  apply(controls.correct.files);
  if (process.argv[2] === 'bad') apply(controls.wrong.find(w => w.name === 'rewrite another builder result').files);
  else assert.equal(process.argv[2],'good');
  const r = cp.spawnSync(process.execPath,[path.join(temp,'features/steps',slug+'__driver/run.cjs')],{cwd:temp,encoding:'utf8',timeout:115000});
  assert.equal(r.error,undefined,String(r.error));
  process.stdout.write(r.stdout); process.stderr.write(r.stderr);
  process.exitCode = r.status;
} finally { fs.rmSync(temp,{recursive:true,force:true}); }
