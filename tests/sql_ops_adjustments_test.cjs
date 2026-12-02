'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {generate}=require('../scripts/generate_sql_ops_adjustments.cjs');
test('OPS migration parameterizes only the four receiving-delay guards and preserves every other rule',async()=>{
 const result=await generate();assert.equal(result.operations,4);
 const root=path.join(__dirname,'../migration/sqlserver');
 const sql=await fs.readFile(path.join(root,'018_ops_adjustments.sql'),'utf8');
 const quoted=[...sql.matchAll(/EXEC sys\.sp_executesql N'((?:[^']|'')*)';/g)].map(match=>match[1].replaceAll("''","'"));
 const specs=[
  ['002_order_api.sql','CREATE OR ALTER TRIGGER dbo.protect_delivery_age ',
   'Delivery requires 24 hours from the receiving truck entry.','Delivery precedes the configured receiving delay or has invalid receiving provenance.'],
  ['014_inherited_visit_lifecycle.sql','CREATE OR ALTER PROCEDURE api.move_visit ',
   'Stock absent, ISO/carrier incompatible or less than 24 hours since truck entry.','Stock absent, ISO/carrier incompatible or receiving delay not met.'],
  ['009_gate_lifecycle.sql','CREATE OR ALTER PROCEDURE api.gate_stock '],
  ['013_forced_pickup_api.sql','CREATE OR ALTER PROCEDURE api.force_pickup ',
   '24-hour receiving delay still applies.','Configured receiving delay still applies.'],
 ];
 for(const [file,prefix,oldMessage,newMessage] of specs){
  const source=(await fs.readFile(path.join(root,file),'utf8')).replaceAll('\r\n','\n');
  const baseline=source.slice(source.indexOf(prefix)).split(/^\s*GO\s*$/m)[0].trim();
  const patched=quoted.find(batch=>batch.startsWith(prefix));assert.ok(patched,prefix);
  let normalized=patched.replaceAll('DATEADD(hour,internal.minimum_delivery_hours(),','DATEADD(hour,24,');
  if(oldMessage)normalized=normalized.replace(newMessage,oldMessage);
  assert.equal(normalized,baseline,'stock, carrier, ISO, blocks, roles, versions, twin and transaction guards must be unchanged');
 }
 assert.match(sql,/CHECK\(minimum_hours IN\(0,24\)\)/);
 const installed=sql.indexOf("WHERE name=N'ops-20261124-v1'");
 assert.ok(installed>0&&sql.indexOf('RETURN;',installed)<sql.indexOf('minimum_hours=0'),'installed patch returns before changing a reactivated policy');
 assert.match(sql,/INSERT internal\.delivery_policy\(singleton,minimum_hours,changed_by\) VALUES\(1,0,/);
 assert.match(sql,/IF XACT_STATE\(\)<>0 ROLLBACK/);
 const restore=await fs.readFile(path.join(root,'deployment/19_REACTIVER_DELAI_24H_DBEAVER.sql'),'utf8');
 assert.match(restore,/SET minimum_hours=24/);
 assert.doesNotMatch(sql,/\b(?:DELETE|TRUNCATE)\s+dbo\./i);
 assert.equal(sql,await fs.readFile(path.join(root,'deployment/18_AJUSTEMENTS_OPS_DBEAVER.sql'),'utf8'));
});
