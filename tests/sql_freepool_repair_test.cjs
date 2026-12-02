'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {generate}=require('../scripts/generate_sql_freepool_repair.cjs');
const {iso,factors}=require('../scripts/generate_sql_freepool_rules.cjs');
const root=path.resolve(__dirname,'../migration/sqlserver');
let generated;
async function script(){generated??=generate().then(async({destination})=>fs.readFile(destination,'utf8'));return generated;}

test('standalone repair runs as one DBeaver batch, targets only the prepared production database and selects an existing active admin',async()=>{
 const sql=await script();
 assert.match(sql,/USE \[toszps\]/);assert.match(sql,/PRD-DB-ZENATA/);assert.match(sql,/MMSQL01/);assert.match(sql,/@port_brut\+65536/);
 assert.match(sql,/@port<>54013/);assert.match(sql,/MAX\(version\).*<>6/);
 assert.match(sql,/p.active=1 AND r.role=N'admin'/);assert.match(sql,/ORIGINAL_LOGIN\(\) sql_login/);
 assert.doesNotMatch(sql,/@DeploymentActor|^\s*GO\s*$|^\s*:r\b|\$\(/m);
 assert.match(sql,/@@TRANCOUNT<>0/);assert.match(sql,/@LockOwner=N'Transaction'/);assert.match(sql,/IF XACT_STATE\(\)<>0 ROLLBACK/);
});

test('repair converges missing dated rules even with an existing marker; custom rules and all business records remain untouched',async()=>{
 const sql=await script();
 for(const [code,category,size] of iso)assert.ok(sql.includes(`(N'${code}',N'${category}',${size})`));
 for(const [size,factor] of factors)assert.ok(sql.includes(`(${size},${factor})`));
 assert.match(sql,/t\.iso_code=s\.code AND t\.effective_from<=CONVERT\(date,'2026-10-19'\)/);
 assert.match(sql,/r\.size_feet=s\.size_feet AND r\.effective_from<=CONVERT\(date,'2026-10-19'\)/);
 assert.match(sql,/WITH\(UPDLOCK,HOLDLOCK\)/);
 // app_read is the only embedded DDL: its body must not be mistaken for business mutations.
 const outer=sql.replace(/EXEC sys\.sp_executesql N'((?:[^']|'')*)';/g,'');
 assert.doesNotMatch(outer,/\b(?:RETURN|UPDATE|DELETE|TRUNCATE|MERGE)\b/i);
 assert.doesNotMatch(outer,/\bINSERT\s+(?:INTO\s+)?dbo\.(?:containers|container_stock_intervals|truck_visits|profiles|user_roles|bookings)\b/i);
 assert.match(outer,/IF NOT EXISTS\(SELECT 1 FROM internal.application_patches WHERE name=N'freepool-rules-20261124-v1'\)/);
 assert.ok(outer.indexOf('INSERT dbo.iso_report_types')<outer.indexOf('INSERT internal.application_patches'));
});

test('repair restores exactly the current complete authorized read contract',async()=>{
 const sql=await script(),batches=[...sql.matchAll(/EXEC sys\.sp_executesql N'((?:[^']|'')*)';/g)].map(m=>m[1].replaceAll("''","'"));
 assert.equal(batches.length,1);
 const source=(await fs.readFile(path.join(root,'012_application_api.sql'),'utf8')).replaceAll('\r\n','\n');
 assert.equal(batches[0],source.slice(source.indexOf('CREATE OR ALTER PROCEDURE api.app_read ')).split(/^\s*GO\s*$/m)[0].trim());
});

test('actual Freepool JSON and automatic Excel source are checked against SQL before commit; unknown equipment is reported separately',async()=>{
 const sql=await script();
 for(const operation of ['freepool','report-snapshot'])assert.ok(sql.includes(`EXEC api.app_read @ActorId=@actor,@Operation=N'${operation}'`));
 for(const key of ['$.category','$.size_feet','$.evp','$.isoRules','$.evpRules'])assert.ok(sql.includes(key));
 assert.match(sql,/FROM @expected GROUP BY[\s\S]*EXCEPT SELECT[\s\S]*FROM @result GROUP BY/);
 assert.match(sql,/FROM dbo.iso_report_types\s+EXCEPT SELECT/);
 assert.match(sql,/FROM dbo.evp_rules\s+EXCEPT SELECT/);
 assert.ok(sql.indexOf('COMMIT;')>sql.indexOf('Regles incompletes dans la source Excel'));
 assert.match(sql,/conteneurs_a_verifier/);
 assert.match(sql,/JOIN @iso i ON i.code=r.iso/,'only explicitly supported equipment must pass classification; unknown ISO is not guessed');
});
