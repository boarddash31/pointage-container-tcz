'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {generate,effectiveFrom,reportEquipment}=require('../scripts/generate_sql_ops_order_policy.cjs');
const catalog=require('../integrations/reference/order-iso.json');
const {stockClassification}=require('../integrations/reports/workbook.cjs');
let result;const build=()=>result??=generate();
test('authoritative OPS list has exactly13 codes, with physical45 and operational40 kept distinct',async()=>{
 const {ddl}=await build();
 assert.deepEqual(new Set(catalog.codes),new Set(['45G1','22G1','55G1','45R1','L5G1','22R1','22P3','45P3','42P3','22U1','45U1','42U1','22K2']));
 const length=ddl.find(d=>d.startsWith('CREATE OR ALTER FUNCTION internal.order_iso_length'));
 for(const code of ['55G1','L5G1']){const e=catalog.equipment.find(e=>e.code===code);assert.equal(e.length_feet,45);assert.equal(e.report_size_feet,40);assert.ok(length.includes("WHEN N'"+code+"' THEN 45"));}
 assert.equal(catalog.equipment.find(e=>e.code==='45R1').length_feet,40);
 const navis=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE internal.assert_navis_receipt'));
 assert.match(navis,/SET @expected=internal.order_iso_length\(@Iso\)/);
 assert.match(navis,/@length<>@expected/);assert.match(navis,/THROW 51215/);
});
test('deadline edits are role-checked, revocable and protected from the full-order update path too',async()=>{
 const {ddl,sql}=await build(),permission=ddl.find(d=>d.startsWith('CREATE OR ALTER FUNCTION internal.can_edit_order_deadline'));
 assert.match(permission,/manual_edits_enabled=1/);assert.match(permission,/N'admin'/);assert.match(permission,/N'entree'/);assert.match(permission,/N'sortie'/);
 assert.ok(!permission.includes("N'viewer'"));assert.ok(!permission.includes("N'engin'"));
 assert.match(sql,/IF NOT EXISTS\(SELECT 1 FROM internal.order_deadline_policy WHERE singleton=1\)/);
 assert.ok(!sql.includes('SET manual_edits_enabled=1'));
 assert.match(sql,/EXEC internal.assert_order_deadline_change @ActorId,@OrderId,@ValidUntil/);
 const status=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE api.order_items_status'));
 assert.match(status,/internal.can_edit_order_deadline\(@ActorId\) can_edit_deadline/);
});
test('date-only save has compare-and-swap, creation-day validation and audit without editing items',async()=>{
 const {ddl}=await build(),save=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE api.update_order_deadline')),
  rule=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE internal.assert_order_deadline_change'));
 assert.match(save,/WITH\(UPDLOCK,HOLDLOCK\)/);assert.match(save,/@version<>@ExpectedVersion THROW 51009/);
 assert.ok(save.indexOf('internal.assert_order_deadline_change')<save.indexOf('UPDATE dbo.transport_orders'));
 assert.match(rule,/@ValidUntil<@created THROW 51247/);assert.match(rule,/Morocco Standard Time/);
 assert.match(save,/N'MODIFICATION_DATE_LIMITE'/);assert.match(save,/before_data,after_data/);assert.match(save,/version=version\+1/);
 assert.ok(!/UPDATE dbo.transport_order_items|DELETE|INSERT dbo.transport_order_items/.test(save));assert.match(save,/ROLLBACK;THROW/);
});
test('expiry and history errors distinguish business refusals and never close a partly-used order',async()=>{
 const {ddl}=await build(),open=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE internal.assert_order_open')),
 history=ddl.find(d=>d.startsWith('CREATE OR ALTER TRIGGER dbo.protect_order_item_history'));
 for(const code of [51243,51244,51245,51246])assert.ok(open.includes('THROW '+code));
 assert.match(open,/@until</);assert.ok(!open.includes('@until<='));assert.ok(!open.includes('ever_used'));assert.ok(!open.includes('completed'));
 assert.match(history,/THROW 51249/);assert.match(history,/THROW 51251/);
 assert.ok(history.includes('i.quantity<q.allocated'));assert.ok(!history.includes('i.quantity<>q.allocated'));
});
test('container guards are transaction-local, match actual active truck operations and allow re-entry',async()=>{
 const {entryChecks,activeCheck,deliveryChecks,sql}=await build();
 assert.match(entryChecks,/o.active=0/);assert.match(activeCheck,/v.entry_kind=N'loaded'/);assert.match(activeCheck,/v.exited_at IS NULL/);
 assert.match(deliveryChecks,/v.id<>@VisitId/);assert.match(deliveryChecks,/v.entry_kind=N'empty'/);
 assert.match(deliveryChecks,/NOT EXISTS\(SELECT 1 FROM dbo.container_stock_intervals c WHERE c.container_number=s.number AND c.departed_at IS NULL\)/);
 assert.match(deliveryChecks,/c.departed_at IS NOT NULL/);assert.match(sql,/OPS_FORCE_MESSAGES_V12/);
 assert.ok(!sql.includes('EXEC api.enter_visit'));assert.ok(!sql.includes('CREATE DATABASE'));
 assert.equal(sql,fs.readFileSync(path.join(__dirname,'../migration/sqlserver/deployment/26_POLITIQUE_ORDRES_OPS.sql'),'utf8'));
});
test('automatic Excel classifies the OPS list, including45 formats as2 EVP with historical rules preserved',async()=>{
 await build();
 const isoRules=reportEquipment.map(e=>({iso_code:e.code,category:e.category,size_feet:e.report_size_feet,effective_from:effectiveFrom}));
 isoRules.push({iso_code:'L5G1',category:'45 DV',size_feet:45,effective_from:'2026-10-19'});
 const evpRules=[{size_feet:20,factor:1,effective_from:'2026-10-19'},{size_feet:40,factor:2,effective_from:'2026-10-19'},{size_feet:45,factor:2.25,effective_from:'2026-10-19'}];
 const data={stock:catalog.codes.map(iso=>({iso})),isoRules,evpRules};
 const now=stockClassification(data,{to:'2026-11-28T00:00:00Z'}).rows;
 assert.equal(now.length,13);assert.ok(now.every(row=>row.evp!==null));
 for(const code of ['55G1','L5G1','45R1']){const row=now.find(row=>row.iso===code);assert.equal(row.size,40);assert.equal(row.evp,2);}
 for(const code of ['22K2','22U1','22P3'])assert.equal(now.find(row=>row.iso===code).evp,1);
 assert.equal(stockClassification(data,{to:'2026-11-26T00:00:00Z'}).rows.find(row=>row.iso==='L5G1').evp,2.25);
 const legacy=stockClassification({...data,stock:[{iso:'L2G1'}]},{to:'2026-11-28T00:00:00Z'}).rows[0];
 assert.equal(legacy.size,40);assert.equal(legacy.evp,2);assert.ok(!catalog.codes.includes('L2G1'));
});
test('automatic client attachment prints operational40 length and the OPS tank type',()=>{
 const {clientFreepool}=require('../integrations/reports/client-freepool.cjs');
 const rows=['55G1','L5G1','22K2'].map(iso=>({container:'FIXTURE-'+iso,line:'MSC',iso,time:'2026-11-27T08:00:00Z',
   category:iso==='22K2'?'OT&FL&HP&CT':'40 DV HC',size:iso==='22K2'?20:40,evp:iso==='22K2'?1:2}));
 const bytes=clientFreepool(rows,new Map([[20,1],[40,2],[45,2.25]]),'MSC',{to:'2026-11-28T00:00:00Z'}),files=new Map();
 let offset=0;while(bytes.readUInt32LE(offset)===0x04034b50){const size=bytes.readUInt32LE(offset+18),n=bytes.readUInt16LE(offset+26),extra=bytes.readUInt16LE(offset+28),start=offset+30+n+extra;
  files.set(bytes.subarray(offset+30,offset+30+n).toString(),bytes.subarray(start,start+size).toString());offset=start+size;}
 assert.match(files.get('xl/worksheets/sheet3.xml'),/<c r="E2"[^>]*><v>40<\/v>/);
 assert.match(files.get('xl/worksheets/sheet7.xml'),/<c r="D2"[^>]*>.*?<t[^>]*>TK<\/t>/);
 assert.match(files.get('xl/worksheets/sheet8.xml'),/<c r="L4"[^>]*><v>5<\/v>/);
});
