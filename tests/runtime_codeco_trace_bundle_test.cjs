'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const qa=path.resolve(__dirname,'../.qa'),info=JSON.parse(fs.readFileSync(path.join(qa,'runtime-codeco-trace-stage.json'),'utf8'));
const beforeInfo=JSON.parse(fs.readFileSync(path.join(qa,'runtime-freepool-branding-stage.json'),'utf8')),helper=require('../deployment/windows/clean/preparer-runtime.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
test('CODECO trace runtime keeps the exact Freepool web, SMTP, native backend, SQL and JMS identity defaults',()=>{
 const before=helper.verify(beforeInfo.packageRoot),after=helper.verify(info.packageRoot);
 assert.equal(before.main_sha256,after.main_sha256);assert.deepEqual(after.smtpProfile,before.smtpProfile);assert.equal(after.jmsRequestTopic,before.jmsRequestTopic);
 assert.equal(helper.sourceFingerprint(info.packageRoot),helper.sourceFingerprint(beforeInfo.packageRoot));
 const allowed=new Set(['LIRE-MOI.txt','_interne/codeco/server.cjs','_interne/codeco/service.cjs','EDI/JMS/source/CodecoGateway.java','EDI/JMS/BUILD.json','EDI/JMS/INVENTORY.json']);
 for(const f of before.files.filter(f=>!allowed.has(f.path)&&!f.path.startsWith('EDI/JMS/classes/CodecoGateway')))assert.equal(hash(fs.readFileSync(path.join(info.packageRoot,f.path))),f.sha256,f.path);
 const nested=JSON.parse(fs.readFileSync(path.join(info.packageRoot,'EDI/JMS/INVENTORY.json'),'utf8'));
 for(const f of nested.files)assert.equal(hash(fs.readFileSync(path.join(info.packageRoot,'EDI/JMS',f.path))),f.sha256,f.path);
 const gateway=fs.readFileSync(path.join(info.packageRoot,'EDI/JMS/classes/CodecoGateway.class'));
 assert.equal(gateway.readUInt16BE(6),61);assert.ok(gateway.includes(Buffer.from('zps-codeco-trace-20261211-v1')));assert.ok(gateway.includes(Buffer.from('CODECO_REQUEST_RECEIVED')));
 assert.ok(!after.files.some(f=>/fixture-classes|NirvanaContextFactory|gateway\.properties$/.test(f.path)));
});
test('delivered CODECO API logs receipt and ignored reason with the same trace without extracting or publishing',async t=>{
 const root=path.join(info.packageRoot,'_interne/codeco'),{CodecoService}=require(path.join(root,'service.cjs')),{createServer}=require(path.join(root,'server.cjs'));
 const {config,request}=require('../integrations/codeco/test/fixtures.cjs');
 const records=[],service=new CodecoService(config,{fetch:async()=>{throw Error('Extraction forbidden');}},{}),token='synthetic-token-'.repeat(4);
 const server=createServer(service,token,r=>records.push(r));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const result=await fetch('http://127.0.0.1:'+server.address().port+'/internal/codeco/responses',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',connection:'close'},body:JSON.stringify({...request,terminalId:'OTHER'})});
 assert.equal(result.status,204);assert.equal(result.headers.get('X-Codeco-Ignore-Reason'),'terminal_id_mismatch');
 assert.deepEqual(records.map(r=>r.event),['request_received','request_ignored']);assert.equal(records[0].trace,records[1].trace);assert.ok(!JSON.stringify(records).includes(token));
});
