'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const generator=require('../scripts/generate_sql_reporting_receipts.cjs');
const root=path.resolve(__dirname,'../migration/sqlserver');
async function baseline(file,prefix){const source=(await fs.readFile(path.join(root,file),'utf8')).replaceAll('\r\n','\n');return source.slice(source.indexOf(prefix)).split(/^\s*GO\s*$/m)[0].trim();}
test('automatic receipt preserves every entry validation, idempotent replay and transaction guard; only ERO adds stock and closure',async()=>{
 await generator.generate();const sql=await fs.readFile(path.join(root,'020_reporting_receipts.sql'),'utf8');
 const batches=[...sql.matchAll(/EXEC sys\.sp_executesql N'((?:[^']|'')*)';/g)].map(match=>match[1].replaceAll("''","'"));
 const entry=batches.find(batch=>batch.startsWith('CREATE OR ALTER PROCEDURE api.enter_visit_once '));assert.ok(entry);
 assert.equal(entry.replace(generator.autoReceipt,'').replace(generator.newResponse,generator.oldResponse),await baseline('015_idempotent_gate_entry.sql','CREATE OR ALTER PROCEDURE api.enter_visit_once '));
 assert.match(generator.autoReceipt,/IF @EntryKind=N'loaded' BEGIN/);assert.match(generator.autoReceipt,/SELECT number,client_id,line,iso,@id,@now,NULL FROM @slots/,'both validated slots enter stock');
 assert.match(generator.autoReceipt,/engin_at=@now/);assert.match(generator.autoReceipt,/exited_at=@now/);
 assert.match(generator.autoReceipt,/physical_exit_observed":false/,'closure does not claim an observed physical gate crossing');
 for(const action of ['DEPOSE','SORTIE'])assert.ok(generator.autoReceipt.includes("N'"+action+"'"));
 assert.ok(entry.indexOf('SELECT @cached;RETURN;')<entry.indexOf(generator.autoReceipt));
 assert.ok(entry.indexOf(generator.autoReceipt)<entry.indexOf('INSERT internal.gate_entry_requests'));
 assert.ok(entry.indexOf('INSERT internal.gate_entry_requests')<entry.indexOf('COMMIT;SELECT @response;'));
});
test('upgrade synchronizes read-only report contract and safely reconciles only issued, pending ERO receipts once',async()=>{
 await generator.generate();const sql=await fs.readFile(path.join(root,'020_reporting_receipts.sql'),'utf8');
 const batches=[...sql.matchAll(/EXEC sys\.sp_executesql N'((?:[^']|'')*)';/g)].map(match=>match[1].replaceAll("''","'"));
 const read=batches.find(batch=>batch.startsWith('CREATE OR ALTER PROCEDURE api.app_read '));
 assert.equal(read,await baseline('012_application_api.sql','CREATE OR ALTER PROCEDURE api.app_read '));
 for(const key of ['clients','documents','stock','isoRules','evpRules'])assert.ok(read.includes('"'+key+'":'));
 assert.match(sql,/api\.can_do\(@DeploymentActor,N'admin'\)=0/);
 assert.match(sql,/v\.entry_kind=N'loaded' AND v\.order_controlled=1 AND v\.engin_at IS NULL AND v\.exited_at IS NULL AND v\.canceled_at IS NULL/);
 assert.match(sql,/d\.visit_id=v\.id AND d\.kind=N'ENTREE'/);
 assert.match(sql,/EXEC api\.move_visit @ActorId=@DeploymentActor/,'existing stock/ISO/order checks still govern reconciliation');
 assert.match(sql,/arrived_at=@arrived WHERE start_visit_id=@visit AND departed_at IS NULL/);
 assert.match(sql,/RESTITUTION_AUTOMATISEE/);assert.match(sql,/UPDATE r SET response_json=/,'retry cache follows reconciled version');
 assert.match(sql,/FROM @pending ORDER BY entered_at,id/,'candidate list stays stable while visits close');
 assert.ok(sql.indexOf("WHERE name=N'reporting-restitution-20261124-v1'")<sql.indexOf('INSERT @pending'));
 assert.match(sql,/IF XACT_STATE\(\)<>0 ROLLBACK/);
 assert.doesNotMatch(sql,/\b(?:DELETE|TRUNCATE)\s+(?:FROM\s+)?dbo\./i);
 assert.equal(sql,await fs.readFile(path.join(root,'deployment/20_RAPPORTS_RESTITUTION_AUTOMATIQUE.sql'),'utf8'));
});
