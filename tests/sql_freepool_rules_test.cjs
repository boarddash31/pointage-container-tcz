'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {generate,iso,factors,effectiveFrom}=require('../scripts/generate_sql_freepool_rules.cjs');
test('fresh SQL installs explicit reference mappings and approved EVP factors without replacing custom rules or stock',async()=>{
 await generate();const root=path.resolve(__dirname,'../migration/sqlserver'),sql=await fs.readFile(path.join(root,'021_freepool_reference_rules.sql'),'utf8');
 assert.deepEqual(iso.find(r=>r[0]==='22G1'),['22G1','20 DV',20]);assert.deepEqual(iso.find(r=>r[0]==='45G1'),['45G1','40 DV HC',40]);
 assert.deepEqual(iso.find(r=>r[0]==='L5G1'),['L5G1','45 DV',45]);assert.deepEqual(factors,[[20,1],[40,2],[45,2.25]]);assert.equal(effectiveFrom,'2026-10-19');
 assert.equal(new Set(iso.map(row=>row[0])).size,iso.length);
 for(const table of ['iso_report_types','evp_rules'])assert.ok(sql.includes('INSERT dbo.'+table));
 assert.match(sql,/t\.iso_code=s\.code AND t\.effective_from<=CONVERT/);assert.match(sql,/r\.size_feet=s\.size_feet AND r\.effective_from<=CONVERT/);
 assert.match(sql,/WITH\(UPDLOCK,HOLDLOCK\)/);assert.match(sql,/IF XACT_STATE\(\)<>0 ROLLBACK/);
 assert.doesNotMatch(sql,/\b(?:UPDATE|DELETE|TRUNCATE)\s+(?:FROM\s+)?dbo\./i);
 assert.match(sql,/freepool-rules-20261124-v1/);assert.match(sql,/t\.category,t\.size_feet/);
 assert.equal(sql,await fs.readFile(path.join(root,'deployment/21_INITIALISER_REGLES_FREEPOOL.sql'),'utf8'));
});
