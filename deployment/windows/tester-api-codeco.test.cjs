'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {run,diagnostic}=require('./tester-api-codeco.cjs');
const {CodecoService}=require('../../integrations/codeco/service.cjs'),{createServer}=require('../../integrations/codeco/server.cjs');
const config=require('../../integrations/codeco/config.postman-ZPS.json'),{row}=require('../../integrations/codeco/test/fixtures.cjs');
const token='SYNTHETIC_LOCAL_TEST_'.repeat(3),qa=path.resolve(__dirname,'../../.qa');
async function setup(t,{rows,serviceOverride}={}){
 const root=await fs.mkdtemp(path.join(qa,'codeco-client-test-'));
 await fs.copyFile(path.join(__dirname,'../../integrations/codeco/request.test-ZPS.json'),path.join(root,'REQUETE-CODECO-ZPS.json'));
 const values=new Map(),fake=row('123','ENTREE','2026-11-25T11:00:00Z');fake.metadata={};fake.snapshot.carrier_booking_reference='TEST-ERO-ZPS';
 const service=serviceOverride??new CodecoService(config,{fetch:async()=>rows??[fake]},{get:async k=>values.get(k),put:async(k,v)=>{values.set(k,v);return v;}});
 const server=createServer(service,token);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));const full=path.resolve(root);if(path.dirname(full)!==qa||!path.basename(full).startsWith('codeco-client-test-'))throw Error('Unsafe test path');await fs.rm(full,{recursive:true,force:true});});
 return {root,base:'http://127.0.0.1:'+server.address().port+'/'};
}
test('client tests the real HTTP API and saves XML plus the exact request without the token',async t=>{
 const target=await setup(t),logs=[],result=await run({...target,token,log:s=>logs.push(s)});
 assert.equal(result.status,200);assert.equal(result.count,1);
 assert.ok((await fs.readFile(result.file,'utf8')).includes('ZPS'));
 const request=JSON.parse(await fs.readFile(result.requestFile,'utf8'));assert.equal(request.terminalId,'ZPS');assert.notEqual(request.requestGenerationDate,'AUTO');
 assert.ok(!JSON.stringify(logs).includes(token));assert.ok(!(await fs.readFile(result.requestFile,'utf8')).includes(token));
});
test('incorrect token reports401 and exports nothing',async t=>{
 const target=await setup(t);await assert.rejects(run({...target,token:'WRONG_'.repeat(8),log:()=>{}}),e=>e.status===401&&diagnostic(e).includes('Jeton refuse'));
 await assert.rejects(fs.stat(path.join(target.root,'.state/codeco/tests')),e=>e.code==='ENOENT');
});
test('a period with no MSC movement reports the business cause rather than saving an empty success',async t=>{
 const target=await setup(t,{rows:[]});await assert.rejects(run({...target,token,log:()=>{}}),e=>e.status===422&&e.code==='empty_response_contract_unconfirmed');
});
test('source failure stays explicit and never exposes credentials or uncontrolled response text',async t=>{
 const {CodecoError}=require('../../integrations/codeco/core.cjs'),target=await setup(t,{serviceOverride:{process:async()=>{throw new CodecoError('source_unavailable');}}});
 await assert.rejects(run({...target,token,log:()=>{}}),e=>e.status===503&&diagnostic(e).includes('Source SQL indisponible'));
 assert.ok(!diagnostic(new Error('PRIVATE_CONTENT')).includes('PRIVATE_CONTENT'));
});
test('the bearer token is never sent to a remote address or redirected destination',async()=>{
 let called=false;await assert.rejects(run({root:qa,token,base:'http://172.17.18.208:8794/',fetcher:async()=>{called=true;}}),e=>e.code==='adresse_non_locale');assert.equal(called,false);
});
