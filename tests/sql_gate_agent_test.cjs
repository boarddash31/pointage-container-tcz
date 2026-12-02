'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {generate}=require('../scripts/generate_sql_gate_agent.cjs');let result;const build=()=>result??=generate();
test('missing N4 is allowed while a known N4/local identity is still checked',async()=>{
 const {ddl}=await build(),guard=ddl.find(s=>s.startsWith('CREATE OR ALTER PROCEDURE internal.assert_navis_receipt'));
 assert.ok(!guard.includes('THROW 51211'));assert.ok(!guard.includes('THROW 51210'));
 assert.match(guard,/@navisLine IS NULL BEGIN/);assert.match(guard,/dbo.containers WITH\(HOLDLOCK\)/);assert.match(guard,/RETURN;/);
 for(const code of [51212,51213,51214,51215])assert.ok(guard.includes('THROW '+code));assert.match(guard,/@@TRANCOUNT=0/);
 assert.ok(!/INSERT|UPDATE|DELETE/.test(guard));
});
test('new references are created transactionally from ordinary order/receipt fields and do not manufacture stock',async()=>{
 const {ddl,sql}=await build(),ensure=ddl.find(s=>s.startsWith('CREATE OR ALTER PROCEDURE internal.ensure_gate_references'));
 assert.match(ensure,/INSERT dbo.armateurs\(id,name\) VALUES\(@line,@line\)/);
 assert.match(ensure,/INSERT dbo.container_iso_catalog/);assert.match(ensure,/INSERT dbo.iso_report_types/);
 assert.match(ensure,/WHEN N'H' THEN N'RE'/);assert.match(ensure,/@feet=45 THEN 40/);assert.match(ensure,/CREATION_GATE/);
 assert.ok(!ensure.includes('container_stock_intervals'));assert.ok(!ensure.includes('UPDATE dbo.armateurs'));
 assert.match(sql,/GATE_ENTRY_REFS_V13/);assert.match(sql,/GATE_REFERENCES_V13/);
 assert.match(sql,/IF XACT_STATE\(\)<>0 ROLLBACK/);assert.ok(!sql.includes('EXEC api.enter_visit'));
});
test('operator accounts gain both Gate permissions once, with identities/passwords/admin status preserved',async()=>{
 const {sql}=await build();assert.match(sql,/r.role IN\(N'entree',N'sortie'\)/);assert.match(sql,/INSERT dbo.user_roles\(user_id,role\)/);
 assert.match(sql,/NOT EXISTS\(SELECT 1 FROM dbo.user_roles old/);assert.match(sql,/PROFIL_AGENT_GATE/);assert.match(sql,/version=version\+1/);
 assert.ok(!sql.includes('DELETE dbo.user_roles'));assert.ok(!sql.includes('password_hash'));assert.ok(!sql.includes("VALUES(N'admin')"));
 const source=fs.readFileSync(path.join(__dirname,'../backend/Pointage.Api/AccountSecurity.cs'),'utf8');
 assert.match(source,/r is "gate" or "entree" or "sortie"\?new\[\]\{"entree","sortie"\}/);
 const endpoint=fs.readFileSync(path.join(__dirname,'../backend/Pointage.Api/ReferenceEndpoints.cs'),'utf8');assert.ok(!endpoint.includes('MapPost'));
});
test('metadata reaches manual/automatic reports and catalogues remain extensible without a frontend release',async()=>{
 const {ddl,sql}=await build();assert.match(ddl[0],/FROM dbo.container_iso_catalog/);assert.match(ddl[1],/SELECT length_feet FROM dbo.container_iso_catalog/);
 assert.match(sql,/GATE_CATALOG_REPORT_V13/);assert.match(sql,/type_code FROM dbo.container_iso_catalog z/);
 const order=fs.readFileSync(path.join(__dirname,'../backend/Pointage.Api/OrderEndpoints.cs'),'utf8');assert.ok(!order.includes('OrderIso.Allowed'));
 assert.equal(sql,fs.readFileSync(path.join(__dirname,'../migration/sqlserver/deployment/27_AGENT_GATE_SAISIE_DIRECTE.sql'),'utf8'));
});
test('automatic Excel carries a newly registered ISO type instead of relying on the fixed template map',()=>{
 const {stockClassification}=require('../integrations/reports/workbook.cjs');
 const result=stockClassification({stock:[{iso:'45H1'}],isoRules:[{iso_code:'45H1',type_code:'RE',category:'FRIGO 40',size_feet:40,effective_from:'2026-11-30'}],
  evpRules:[{size_feet:40,factor:2,effective_from:'2026-10-19'}]},{to:'2026-12-01T00:00:00Z'}).rows[0];
 assert.equal(result.type_code,'RE');assert.equal(result.evp,2);assert.equal(result.size,40);
});

test('new carriers are registered before any active-carrier membership check in the deployed creation procedure',async()=>{
 const {sql}=await build(),{legacyCarrierCheck}=require('../scripts/generate_sql_gate_agent.cjs');
 const {embedded}=require('../scripts/generate_sql_ops_order_policy.cjs');
 const deployed=embedded(fs.readFileSync(path.join(__dirname,'../migration/sqlserver/026_ops_order_policy.sql'),'utf8'),'api.create_order');
 assert.ok(deployed.includes(legacyCarrierCheck));
 assert.ok(sql.includes("REPLACE(@definition,N'"+legacyCarrierCheck.replaceAll("'","''")+"',N'')"));
 const patched=deployed.replace(legacyCarrierCheck,'').replace('  EXEC api.validate_items @Items;','').replace('  EXEC internal.assert_order_items @Items;','')
  .replace('BEGIN TRANSACTION;','BEGIN TRANSACTION;\n EXEC internal.ensure_gate_references @ActorId,@Items;\n EXEC api.validate_items @Items;EXEC internal.assert_order_items @Items;');
 const transaction=patched.indexOf('BEGIN TRANSACTION;');
 assert.ok(!patched.slice(0,transaction).includes('dbo.armateurs'));
 assert.ok(!patched.slice(0,transaction).includes('assert_order_items'));
 assert.ok(patched.indexOf('ensure_gate_references')<patched.indexOf('assert_order_items'));
 assert.ok(patched.indexOf('ensure_gate_references')<patched.indexOf('INSERT dbo.transport_orders'));
});
