'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {generate}=require('../scripts/generate_sql_order_controls.cjs');
const catalog=require('../integrations/reference/order-iso-v1.json');
let result;const build=()=>result??=generate();
test('the same closed ISO catalogue feeds Flutter, .NET and SQL; 45H1 is not approved',async()=>{
 const {ddl}=await build();assert.ok(!catalog.codes.includes('45H1'));
 const dart=fs.readFileSync(path.join(__dirname,'../app/lib/domain/order_iso.dart'),'utf8'),cs=fs.readFileSync(path.join(__dirname,'../backend/Pointage.Api/OrderIso.cs'),'utf8');
 for(const code of catalog.codes)assert.ok(ddl[0].includes("N'"+code+"'"));
 for(const code of require('../integrations/reference/order-iso.json').codes){assert.ok(dart.includes("'"+code+"'"));assert.ok(cs.includes('"'+code+'"'));}
 assert.match(ddl[1],/COUNT\(DISTINCT armateur_id\)/);assert.match(ddl[1],/THROW 51220/);
 assert.match(ddl[1],/d\.order_id=@OrderId/);assert.match(ddl[1],/d\.iso_code=i\.iso_code AND d\.armateur_id=i\.armateur_id/);
 assert.match(ddl[1],/EXISTS\(SELECT 1 FROM dbo.truck_visits/);
});
test('new order expiry is required, old dates remain null, and the terminal day is inclusive',async()=>{
 const {ddl,sql}=await build(),create=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE api.create_order ')),update=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE api.update_order '));
 assert.match(sql,/ADD valid_until date NULL/);assert.ok(!sql.includes('DEFAULT'));
 assert.match(create,/@ValidUntil IS NULL OR @ValidUntil<CONVERT\(date,SYSUTCDATETIME\(\) AT TIME ZONE 'UTC' AT TIME ZONE 'Morocco Standard Time'\)/);
 assert.match(create,/updated_by,valid_until\)/);assert.match(update,/SET valid_until=@ValidUntil,armateur_id=/);
 const helper=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE internal.assert_order_open '));
 assert.match(helper,/@until IS NOT NULL AND @until</);assert.ok(!helper.includes('@until<='));assert.match(helper,/WITH\(HOLDLOCK\)/);
 assert.match(sql,/EXEC internal\.assert_visit_orders @VisitId/);assert.match(sql,/\[api\]\.\[force_pickup\]/);
 const items=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE api.order_items_status '));assert.match(items,/valid_until.*expired/);
});
test('reference remains authoritative for the complete ISO and transaction guards precede writes',async()=>{
 const {ddl,entryGuard,stockGuard,sql}=await build(),navis=ddl.find(d=>d.startsWith('CREATE OR ALTER PROCEDURE internal.assert_navis_receipt'));
 assert.match(navis,/@navisIso=iso_code/);assert.match(navis,/internal.order_iso_allowed\(@navisIso\)/);
 assert.match(navis,/@navisIso COLLATE Latin1_General_100_BIN2<>@Iso COLLATE Latin1_General_100_BIN2 THROW 51215/);
 assert.match(entryGuard,/SELECT DISTINCT order_id FROM @slots/);assert.match(entryGuard,/EXEC internal.assert_order_open @validOrder/);
 for(const code of [51230,51231,51232,51233,51234,51235,51236,51238])assert.ok(sql.includes(String(code)));
 assert.match(stockGuard,/@kind=N'empty' AND @engin IS NULL/);assert.match(stockGuard,/c.departed_at IS NULL/);
 assert.match(sql,/b\.reason COLLATE Latin1_General_100_BIN2/);assert.match(sql,/IF XACT_STATE\(\)<>0 ROLLBACK/);
 assert.equal(sql,fs.readFileSync(path.join(__dirname,'../migration/sqlserver/deployment/25_CONTROLER_ORDRES_ISO_ECHEANCE.sql'),'utf8'));
});
