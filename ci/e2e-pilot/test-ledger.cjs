'use strict';
// Reporter contract exercise with no Playwright worker or real request.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
if (process.argv[2] === 'fixture') {
  const Reporter = require('./ledger.cjs');
  const test = {parent:{project:()=>({name:'desktop-chromium'})},location:{file:'economic-lab.spec.ts'},
    id:'fake',expectedStatus:'passed',title:'never copied',annotations:[]};
  const reporter = new Reporter();
  reporter.onBegin({workers:3},{allTests:()=>[test]});
  const visit = {phase:'activation',origin:'https://localhost:3000',path:'/parametres',failed:false,status:200,
    unused:'synthetic-redaction-sentinel'};
  const attach=items=>({name:'settings-network',contentType:'application/json',body:Buffer.from(JSON.stringify(items))});
  for (const attachments of [[attach([visit])],[attach([{...visit,phase:'menu'},visit])],[],
         [attach([visit]),attach([])],[{...attach([]),body:Buffer.from('{')}],[attach([{...visit,failed:true}])]]) {
    reporter.onTestEnd(test,{status:'passed',retry:0,duration:1,attachments});
  }
  reporter.onEnd({status:'passed'});
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'fixture-'));
  const file = path.join(dir,'ledger.jsonl');
  const result=spawnSync(process.execPath,[__filename,'fixture'],{env:{...process.env,PILOT_LOG:file}});
  assert.equal(result.status,0,result.stderr?.toString());
  const log=fs.readFileSync(file,'utf8');
  assert(!/sentinel|never copied|parametres|localhost/.test(log));
  const rows=log.trim().split('\n').map(s=>JSON.parse(s));
  assert.equal(rows[1].network.before,0);
  assert.equal(rows[1].network.ok,1);
  assert.equal(rows[2].network.before,1);
  for(const i of [3,4,5]) assert.equal(rows[i].network,null);
  assert.equal(rows[6].network.ok,0);
  assert.equal(rows[7].count,6);
  fs.unlinkSync(file);
  fs.rmdirSync(dir);
  console.log('ok: six synthetic network attachment cases and ledger redaction');
}
