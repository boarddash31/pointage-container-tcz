'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const qa=path.resolve(__dirname,'../.qa'),info=JSON.parse(fs.readFileSync(path.join(qa,'runtime-codeco-xml-stage.json'),'utf8'));
const beforeInfo=JSON.parse(fs.readFileSync(path.join(qa,'runtime-codeco-trace-stage.json'),'utf8')),helper=require('../deployment/windows/clean/preparer-runtime.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
test('XML compatibility package preserves all business, SMTP, topic, identity and native payloads',()=>{
 const before=helper.verify(beforeInfo.packageRoot),after=helper.verify(info.packageRoot);
 assert.equal(before.main_sha256,after.main_sha256);assert.deepEqual(after.smtpProfile,before.smtpProfile);assert.equal(after.jmsRequestTopic,before.jmsRequestTopic);
 assert.equal(helper.sourceFingerprint(info.packageRoot),helper.sourceFingerprint(beforeInfo.packageRoot));
 const allowed=new Set(['LIRE-MOI.txt','_interne/codeco/core.cjs','EDI/JMS/source/RequestParser.java','EDI/JMS/source/CodecoGateway.java','EDI/JMS/BUILD.json','EDI/JMS/INVENTORY.json']);
 for(const f of before.files.filter(f=>!allowed.has(f.path)&&!/^EDI\/JMS\/classes\/(CodecoGateway|RequestParser)(?:\$|\.)/.test(f.path)))assert.equal(hash(fs.readFileSync(path.join(info.packageRoot,f.path))),f.sha256,f.path);
 const nested=JSON.parse(fs.readFileSync(path.join(info.packageRoot,'EDI/JMS/INVENTORY.json'),'utf8'));for(const f of nested.files)assert.equal(hash(fs.readFileSync(path.join(info.packageRoot,'EDI/JMS',f.path))),f.sha256,f.path);
 for(const stem of ['CodecoGateway','RequestParser'])assert.equal(fs.readFileSync(path.join(info.packageRoot,'EDI/JMS/classes/'+stem+'.class')).readUInt16BE(6),61);
 assert.ok(fs.readFileSync(path.join(info.packageRoot,'EDI/JMS/classes/CodecoGateway.class')).includes(Buffer.from('zps-codeco-xml-20261211-v2')));
});
test('delivered API accepts omitted metadata, preserves the cache key, and still requires business fields',async t=>{
 const root=path.join(info.packageRoot,'_interne/codeco'),{CodecoService}=require(path.join(root,'service.cjs')),{createServer}=require(path.join(root,'server.cjs'));
 const {config,request,row}=require('../integrations/codeco/test/fixtures.cjs');let calls=0;const values=new Map();
 const service=new CodecoService(config,{fetch:async()=>{calls++;return [row()];}},{get:async k=>values.get(k),put:async(k,v)=>{values.set(k,v);return v;}}),token='synthetic-token-'.repeat(4);
 const server=createServer(service,token);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const post=body=>fetch('http://127.0.0.1:'+server.address().port+'/internal/codeco/responses',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',connection:'close'},body:JSON.stringify(body)});
 const missing={...request};delete missing.schema;delete missing.documentType;
 const first=await post(missing),second=await post(request);assert.equal(first.status,200);assert.equal(second.status,200);
 assert.equal(first.headers.get('X-Codeco-Request-Key'),second.headers.get('X-Codeco-Request-Key'));assert.equal(await first.text(),await second.text());assert.equal(calls,1);
 delete missing.terminalId;const invalid=await post(missing);assert.equal(invalid.status,422);assert.equal(invalid.headers.get('X-Codeco-Error-Code'),'missing_request_field');assert.equal(calls,1);
});
