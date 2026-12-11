'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),test=require('node:test'),assert=require('node:assert/strict'),cp=require('node:child_process');
const qa=path.resolve(__dirname,'../.qa'),info=JSON.parse(fs.readFileSync(path.join(qa,process.env.POINTAGE_JMS_STAGE||'runtime-v14-jms-stage.json'),'utf8'));
const old=JSON.parse(fs.readFileSync(path.join(qa,'runtime-ops-v14-stage.json'),'utf8')),root=info.packageRoot;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const helper=require('../deployment/windows/clean/preparer-runtime.cjs');
test('bundled JMS preserves V14 application bytes, schema and native source fingerprint',()=>{
 const m=helper.verify(root),before=helper.verify(old.packageRoot);
 assert.equal(m.jmsGateway,'EDI/JMS');assert.equal(m.release,before.release);assert.equal(m.main_sha256,before.main_sha256);
 assert.deepEqual(m.activeSql,before.activeSql);assert.equal(helper.sourceFingerprint(root),helper.sourceFingerprint(old.packageRoot));
 for(const f of before.files.filter(f=>f.path!=='LIRE-MOI.txt'))assert.equal(hash(fs.readFileSync(path.join(root,f.path))),f.sha256,f.path);
 assert.ok(!fs.readFileSync(path.join(root,'DEMARRER-ZENATA.cmd'),'utf8').includes('PASSERELLE-JMS'));
});
test('the three vendor libraries and all Java17 classes match the validated independent gateway',()=>{
 const baseline=JSON.parse(fs.readFileSync(path.join(qa,'codeco-jms-stage.json'),'utf8'));
 const m=JSON.parse(fs.readFileSync(path.join(root,'EDI/JMS/INVENTORY.json'),'utf8'));
 let jars=0,classes=0;
 for(const f of m.files){const b=fs.readFileSync(path.join(root,'EDI/JMS',f.path));assert.equal(hash(b),f.sha256,f.path);
  if(f.path.startsWith('lib/')||f.path.startsWith('classes/')){
   assert.equal(hash(b),hash(fs.readFileSync(path.join(baseline.packageRoot,f.path))),f.path);
   if(f.path.endsWith('.jar'))jars++;else{assert.equal(b.readUInt32BE(0),0xcafebabe);assert.equal(b.readUInt16BE(6),61);classes++;}
  }
 }
 assert.equal(jars,3);assert.ok(classes>=5);assert.equal(fs.existsSync(path.join(root,'EDI/JMS/gateway.properties')),false);
 assert.ok(!helper.verify(root).files.some(f=>/(^|\/)(logs|\.state)\/|gateway\.properties$|\.secret$/.test(f.path)));
});
test('gateway launcher uses local relative paths, prompts only on first configuration and preserves failures',t=>{
 const fixture=fs.mkdtempSync(path.join(qa,'runtime-jms-test space-')),edi=path.join(fixture,'EDI'),jms=path.join(edi,'JMS');
 t.after(()=>{const real=fs.realpathSync(fixture);if(path.dirname(real)!==fs.realpathSync(qa)||!path.basename(real).startsWith('runtime-jms-test space-'))throw Error('Fixture cleanup escaped QA');fs.rmSync(real,{recursive:true,force:true});});
 fs.mkdirSync(path.join(jms,'classes'),{recursive:true});fs.writeFileSync(path.join(jms,'classes/GatewayLauncher.class'),'synthetic test marker');
 fs.writeFileSync(path.join(jms,'gateway.properties'),'synthetic fixture; no credentials');
 const launcher=path.join(edi,'DEMARRER-PASSERELLE-JMS.cmd');fs.copyFileSync(path.join(root,'EDI/DEMARRER-PASSERELLE-JMS.cmd'),launcher);
 fs.writeFileSync(path.join(jms,'1-CONFIGURER-JMS.cmd'),'@echo CONFIGURATION MUST NOT BE REPLACED>"%~dp0wrong.txt"\r\nexit /b 99\r\n');
 fs.writeFileSync(path.join(jms,'3-DEMARRER-PASSERELLE-JMS.cmd'),'@echo off\r\ncd>"%~dp0called.txt"\r\nexit /b 7\r\n');
 const result=cp.spawnSync('cmd.exe',['/d','/c',`call "${launcher}"`],{cwd:fixture,windowsHide:true,windowsVerbatimArguments:true,encoding:'utf8'});
 assert.ifError(result.error);assert.equal(result.status,7,result.stderr);assert.equal(fs.readFileSync(path.join(jms,'called.txt'),'utf8').trim().toLowerCase(),jms.toLowerCase());
 assert.equal(fs.existsSync(path.join(jms,'wrong.txt')),false);
});
test('only configuration settings persist; password/token prompts and durable identity are unchanged',()=>{
 const source=fs.readFileSync(path.join(root,'EDI/JMS/source/GatewayLauncher.java'),'utf8');
 assert.ok(source.includes('console.readPassword'));assert.ok(source.includes('secret_on_disk'));assert.ok(source.includes('configuration_missing'));
 assert.ok(source.includes('ZENATA_ZPS_CODECO_208'));assert.ok(source.includes('ZENATA_ZPS_CODECO_MSC'));
 const guide=fs.readFileSync(path.join(root,'LIRE-MOI.txt'),'utf8');
 assert.ok(guide.includes('EDI\\JMS\\gateway.properties'));assert.ok(guide.includes('Ne pas relancer l ancienne passerelle en parallele'));
 assert.ok(guide.includes('EDI\\DEMARRER-CODECO.cmd'));assert.ok(guide.includes('EDI\\DEMARRER-PASSERELLE-JMS.cmd'));
});

test('the default template matches every confirmed Java setting and contains no token or password',()=>{
 const m=helper.verify(root);if(!m.jmsDefaultSettings)return;
 const text=fs.readFileSync(path.join(root,'EDI/JMS/gateway.defaults.properties'),'utf8');
 const settings=Object.fromEntries(text.split(/\r?\n/).filter(l=>l&&!l.startsWith('#')).map(l=>{const at=l.indexOf('=');return[l.slice(0,at),l.slice(at+1)];}));
 const java=fs.readFileSync(path.join(root,'EDI/JMS/source/GatewayLauncher.java'),'utf8');
 const expected=Object.fromEntries([...java.matchAll(/c\.put\("([A-Z_]+)","([^"\r\n]+)"\);/g)].map(v=>[v[1],v[2]]));
 assert.deepEqual(settings,expected);assert.equal(settings.JMS_PROVIDER_URL,'nsp://172.17.18.122:9000');assert.equal(settings.JMS_CONNECTION_FACTORY,'local_um');
 assert.ok(!Object.keys(settings).some(k=>/PASSWORD|TOKEN/.test(k)));assert.equal(m.jmsTokenPersisted,false);
 const direct=fs.readFileSync(path.join(qa,'jms-config-20261203/gateway.properties'));assert.equal(hash(direct),hash(Buffer.from(text)));
});

test('first JMS launch creates the missing configuration, then preserves existing settings on every restart',t=>{
 const m=helper.verify(root);if(!m.jmsDefaultSettings)return;
 const fixture=fs.mkdtempSync(path.join(qa,'runtime-jms-default test-')),edi=path.join(fixture,'EDI'),jms=path.join(edi,'JMS');
 t.after(()=>{const real=fs.realpathSync(fixture);if(path.dirname(real)!==fs.realpathSync(qa)||!path.basename(real).startsWith('runtime-jms-default test-'))throw Error('Fixture cleanup escaped QA');fs.rmSync(real,{recursive:true,force:true});});
 fs.mkdirSync(path.join(jms,'classes'),{recursive:true});fs.writeFileSync(path.join(jms,'classes/GatewayLauncher.class'),'synthetic marker');
 const launcher=path.join(edi,'DEMARRER-PASSERELLE-JMS.cmd');fs.copyFileSync(path.join(root,'EDI/DEMARRER-PASSERELLE-JMS.cmd'),launcher);
 const defaults=fs.readFileSync(path.join(root,'EDI/JMS/gateway.defaults.properties'));fs.writeFileSync(path.join(jms,'gateway.defaults.properties'),defaults);
 fs.writeFileSync(path.join(jms,'3-DEMARRER-PASSERELLE-JMS.cmd'),'@exit /b 7\r\n');
 const run=()=>cp.spawnSync('cmd.exe',['/d','/c',`call "${launcher}"`],{cwd:fixture,windowsHide:true,windowsVerbatimArguments:true,encoding:'utf8'});
 let result=run();assert.ifError(result.error);assert.equal(result.status,7,result.stderr);
 assert.equal(hash(fs.readFileSync(path.join(jms,'gateway.properties'))),hash(defaults));
 fs.writeFileSync(path.join(jms,'gateway.properties'),'existing custom configuration, no secrets');
 result=run();assert.ifError(result.error);assert.equal(result.status,7,result.stderr);
 assert.equal(fs.readFileSync(path.join(jms,'gateway.properties'),'utf8'),'existing custom configuration, no secrets');
});
