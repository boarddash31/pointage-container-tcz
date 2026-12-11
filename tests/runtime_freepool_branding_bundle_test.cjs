'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),test=require('node:test'),assert=require('node:assert/strict');
const qa=path.resolve(__dirname,'../.qa'),info=JSON.parse(fs.readFileSync(path.join(qa,'runtime-freepool-branding-stage.json'),'utf8'));
const base=JSON.parse(fs.readFileSync(path.join(qa,'runtime-mail-topic-stage.json'),'utf8')).packageRoot,root=info.packageRoot;
const helper=require('../deployment/windows/clean/preparer-runtime.cjs'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
test('Freepool package preserves SQL, native backend, SMTP and JMS configuration while shipping the new web',()=>{
 const before=helper.verify(base),after=helper.verify(root);
 assert.equal(helper.sourceFingerprint(root),helper.sourceFingerprint(base));assert.deepEqual(after.activeSql,before.activeSql);
 assert.deepEqual(after.smtpProfile,before.smtpProfile);assert.equal(after.jmsRequestTopic,before.jmsRequestTopic);
 const changed=new Set(['LIRE-MOI.txt','_interne/reports/workbook.cjs','_interne/reports/client-freepool.cjs','_interne/reports/freepool-template.json']);
 for(const file of before.files.filter(f=>!f.path.startsWith('web/')&&!changed.has(f.path)))assert.equal(hash(fs.readFileSync(path.join(root,file.path))),file.sha256,file.path);
 assert.notEqual(after.main_sha256,before.main_sha256);
 const main=fs.readFileSync(path.join(root,'web/main.dart.js'));
 for(const marker of ['Zenata Port Sec - Parc de conteneurs vides','AUTRES CONTENEURS','ZENATA_MACAS_EMPTY@marsamaroc.co.ma'])assert.ok(main.includes(Buffer.from(marker)),marker);
 assert.equal(fs.existsSync(path.join(root,'.state')),false);assert.equal(fs.existsSync(path.join(root,'EDI/JMS/gateway.properties')),false);
});
test('the report modules inside the delivered runtime count missing-category containers and filter the attachment by armateur',async()=>{
 const {reportData,workbook,stockClassification}=require(path.join(root,'_interne/reports/workbook.cjs'));
 const window={from:'2026-12-10T23:00:00Z',to:'2026-12-11T23:00:00Z'};
 const raw={clients:[],documents:[],isoRules:[],evpRules:[],stock:[['MSC','22ZZ'],['MSC','45ZZ'],['CMA','22G1']].map(([armateur_id,iso_code],i)=>({container_number:'BUNDLED_'+i,armateur_id,iso_code,arrived_at:'2026-12-11T08:00:00Z'}))};
 const data=reportData(raw,window,[],'MSC');assert.deepEqual(stockClassification(data,window).rows.map(r=>r.evp),[1,2]);
 const bytes=await workbook(data,window,'MSC'),files=new Map();let offset=0;
 while(bytes.readUInt32LE(offset)===0x04034b50){const size=bytes.readUInt32LE(offset+18),n=bytes.readUInt16LE(offset+26),extra=bytes.readUInt16LE(offset+28),start=offset+30+n+extra;
  files.set(bytes.subarray(offset+30,offset+30+n).toString(),bytes.subarray(start,start+size).toString());offset=start+size;
 }
 const book=files.get('xl/workbook.xml');assert.ok(book.includes('AUTRES CONTENEURS'));assert.ok(!book.includes('NON CLASSES'));
 const id=book.match(/<sheet name="RECAP" sheetId="(\d+)"/)[1],recap=files.get('xl/worksheets/sheet'+id+'.xml');
 assert.match(recap,/<c r="K4"[^>]*><v>2<\/v>/);assert.match(recap,/<c r="L4"[^>]*><v>3<\/v>/);assert.ok(!recap.includes('r="M4"'));
 assert.ok(bytes.includes(Buffer.from('BUNDLED_0')));assert.ok(bytes.includes(Buffer.from('BUNDLED_1')));assert.ok(!bytes.includes(Buffer.from('BUNDLED_2')));
});
