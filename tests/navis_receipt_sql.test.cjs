'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {patchEntry,helper,marker}=require('../scripts/generate_sql_navis_receipt.cjs');
const root=path.resolve(__dirname,'../migration/sqlserver');
test('both receipt APIs validate the reference inside the transaction before every business write',()=>{
 for(const file of ['008_gate_operations.sql','015_idempotent_gate_entry.sql']){
  const raw=fs.readFileSync(path.join(root,file),'utf8'),start=raw.indexOf('CREATE OR ALTER PROCEDURE api.enter_visit');
  const original=raw.slice(start).split(/^\s*GO\s*$/m)[0],patched=patchEntry(original);
  const check=patched.indexOf(marker),write=patched.indexOf('UPDATE dbo.containers');
  assert.ok(check>patched.indexOf('BEGIN TRANSACTION;EXEC internal.gate_lock'));
  assert.ok(check<write);assert.ok(check<patched.indexOf('INSERT dbo.truck_visits'));
  assert.match(patched,/IF @EntryKind=N'loaded' BEGIN\s+DECLARE @navisNumber/);
  assert.match(patched,/SELECT number,line,iso FROM @slots ORDER BY number/);
  assert.match(patched,/EXEC internal.assert_navis_receipt @navisNumber,@navisLine,@navisIso/);
  assert.match(patched,/ROLLBACK;THROW/);assert.equal(patchEntry(patched),patched);
  if(file.startsWith('015'))assert.ok(check>patched.indexOf('IF @cached IS NOT NULL'));
 }
 assert.throws(()=>patchEntry('unexpected API'),/Unknown entry procedure/);
});
test('SQL checks exact active operator and ISO length, retains reference locks, never ages out accumulated rows',()=>{
 for(const code of [51210,51211,51212,51213,51214])assert.ok(helper.includes('THROW '+code));
 assert.match(helper,/WITH\(HOLDLOCK\)/);assert.match(helper,/active=1/);assert.match(helper,/@navisLine=N'UNK'/);
 assert.match(helper,/WHEN N'2' THEN 20 WHEN N'4' THEN 40 WHEN N'L' THEN 45/);
 assert.ok(!helper.includes('last_seen_at_utc'));assert.ok(!/UPDATE|DELETE|INSERT/.test(helper));
 const upgrade=fs.readFileSync(path.join(root,'024_navis_receipt.sql'),'utf8');
 assert.match(upgrade,/N'api.enter_visit_once'\),\(N'api.enter_visit'/);
 assert.match(upgrade,/N'ALTER PROCEDURE \[api\]\.\[app_read\] '/);
 assert.ok(!upgrade.includes('CREATE DATABASE'));assert.ok(!upgrade.includes('EXEC api.enter_visit'));
 assert.equal(upgrade,fs.readFileSync(path.join(root,'deployment/24_CONTROLER_RESTITUTION_NAVIS.sql'),'utf8'));
});
