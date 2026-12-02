'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {generate}=require('../scripts/generate_sql_report_snapshot.cjs');
const root=path.resolve(__dirname,'../migration/sqlserver');
let script;
async function repair(){script??=generate().then(async result=>({...result,sql:await fs.readFile(path.join(root,'023_report_snapshot_arrays.sql'),'utf8')}));return script;}
test('report SQL emits all five named arrays even when the business-client catalogue is empty',async()=>{
 const {branch}=await repair();
 for(const name of ['clients','documents','stock','isoRules','evpRules'])assert.ok(branch.includes('"'+name+'":'));
 for(const variable of ['Clients','Documents','Stock','Iso','Evp']){
  assert.ok(branch.includes(`COALESCE(@report${variable},N'[]')`));
  assert.ok(branch.includes(`ISJSON(@report${variable},ARRAY)<>1`));
 }
 assert.match(branch,/DECLARE @reportPayload nvarchar\(max\)/);assert.match(branch,/SELECT @reportPayload;RETURN;/);
 assert.match(branch,/@To>DATEADD\(day,32,@From\)/);assert.match(branch,/COUNT_BIG\(\*\)[\s\S]*>100000/);
});
test('repair preserves the rest of the live procedure and validates actual read output against held SQL row counts before commit',async()=>{
 const {sql}=await repair();
 assert.match(sql,/OBJECT_DEFINITION\(OBJECT_ID\(N'api.app_read'\)\)/);
 assert.match(sql,/SET @definition=STUFF\(@definition,@begin,@end-@begin,/);
 assert.match(sql,/parameter_id=1 AND name=N'@ActorId' AND system_type_id=36/);
 assert.ok(sql.includes("SET @definition=N'ALTER PROCEDURE [api].[app_read] '+SUBSTRING(@definition,@parameters,LEN(@definition));"));
 assert.doesNotMatch(sql,/Entete de procedure inconnu|CHARINDEX\(N'CREATE (?:OR ALTER )?PROCEDURE api\.app_read /);
 assert.match(sql,/REPORT_SNAPSHOT_ARRAYS_V1/);
 for(const table of ['clients','generated_documents','container_stock_intervals','iso_report_types','evp_rules'])assert.ok(sql.includes('FROM dbo.'+table+' WITH(HOLDLOCK)'));
 assert.match(sql,/INSERT @result EXEC api\.app_read/);
 assert.match(sql,/COALESCE\(j\.\[type\],-1\)<>4/);assert.match(sql,/COLLATE Latin1_General_100_BIN2=e.name/);
 assert.ok(sql.indexOf('COMMIT;')>sql.indexOf('Tableau JSON manquant ou quantite differente'));
 assert.match(sql,/IF XACT_STATE\(\)<>0 ROLLBACK/);
 assert.doesNotMatch(sql,/\b(?:UPDATE|DELETE|MERGE|TRUNCATE)\s+(?:FROM\s+)?dbo\./i);
 assert.doesNotMatch(sql,/\bINSERT\s+(?:INTO\s+)?dbo\.(?:containers|clients|container_stock_intervals|truck_visits|generated_documents|profiles|transport_orders)\b/i);
 assert.equal(sql,await fs.readFile(path.join(root,'deployment/23_CORRIGER_SOURCE_RAPPORTS.sql'),'utf8'));
});
