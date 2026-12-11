'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),test=require('node:test'),assert=require('node:assert/strict');
const qa=path.resolve(__dirname,'../.qa'),info=JSON.parse(fs.readFileSync(path.join(qa,'runtime-mail-topic-stage.json'),'utf8'));
const baseline=JSON.parse(fs.readFileSync(path.join(qa,'runtime-n4-message-stage.json'),'utf8')),root=info.packageRoot;
const helper=require('../deployment/windows/clean/preparer-runtime.cjs'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
test('SMTP/topic update preserves native sources, SQL, vendor libraries and every other runtime payload',()=>{
 const m=helper.verify(root),before=helper.verify(baseline.packageRoot);
 assert.equal(helper.sourceFingerprint(root),helper.sourceFingerprint(baseline.packageRoot));assert.deepEqual(m.activeSql,before.activeSql);
 const changed=new Set(['LIRE-MOI.txt','EDI/DEMARRER-PASSERELLE-JMS.cmd','EDI/JMS/_JAVA.cmd','EDI/JMS/1-CONFIGURER-JMS.cmd','EDI/JMS/gateway.defaults.properties','EDI/JMS/LIRE-MOI.txt','EDI/JMS/INVENTORY.json','_interne/reports/store.cjs']);
 for(const f of before.files.filter(f=>!f.path.startsWith('web/')&&!changed.has(f.path)))assert.equal(hash(fs.readFileSync(path.join(root,f.path))),f.sha256,f.path);
 assert.equal(m.smtpProfile.host,'172.17.18.57');assert.equal(m.smtpProfile.port,25);assert.equal(m.smtpProfile.username,'Intra\\ZEN_MCS_EMPTY');assert.equal(m.smtpProfile.security,'starttls');
 assert.equal(m.smtpProfile.passwordIncluded,false);assert.equal(m.smtpProfile.saveInApplicationRequired,true);
 assert.equal(fs.existsSync(path.join(root,'.state')),false);assert.equal(fs.existsSync(path.join(root,'EDI/JMS/gateway.properties')),false);
});
test('JMS nested inventory remains valid and request topic is exactly the Zenata topic',()=>{
 const m=helper.verify(root),nested=JSON.parse(fs.readFileSync(path.join(root,'EDI/JMS/INVENTORY.json'),'utf8'));
 assert.equal(m.jmsRequestTopic,'logistic/outgoingMessagesRequest/xmlOutgoingMessagesRequestTopicZenata');
 for(const f of nested.files)assert.equal(hash(fs.readFileSync(path.join(root,'EDI/JMS',f.path))),f.sha256,f.path);
 const defaults=fs.readFileSync(path.join(root,'EDI/JMS/gateway.defaults.properties'),'utf8');
 assert.ok(defaults.includes('JMS_REQUEST_TOPIC_JNDI='+m.jmsRequestTopic));assert.ok(defaults.includes('JMS_RESPONSE_TOPIC_JNDI=logistic/containerDepartureConfirmationMessage/xmlContainerDepartureConfirmationMessageTopic'));
 assert.ok(fs.readFileSync(path.join(root,'EDI/JMS/_JAVA.cmd'),'utf8').includes('preparer-jms.cjs'));
});
test('actual integrated launcher migrates an existing properties file in a folder with spaces before starting a synthetic gateway',t=>{
 const fixture=fs.mkdtempSync(path.join(qa,'mail-topic launcher-')),edi=path.join(fixture,'EDI'),jms=path.join(edi,'JMS'),internal=path.join(fixture,'_interne');
 t.after(()=>{const actual=fs.realpathSync(fixture);if(path.dirname(actual)!==fs.realpathSync(qa)||!path.basename(actual).startsWith('mail-topic launcher-'))throw Error('Unsafe cleanup');fs.rmSync(actual,{recursive:true,force:true});});
 fs.mkdirSync(path.join(jms,'classes'),{recursive:true});fs.mkdirSync(internal);
 for(const file of ['node.exe','preparer-jms.cjs'])fs.copyFileSync(path.join(root,'_interne',file),path.join(internal,file));
 const launcher=path.join(edi,'DEMARRER-PASSERELLE-JMS.cmd');fs.copyFileSync(path.join(root,'EDI/DEMARRER-PASSERELLE-JMS.cmd'),launcher);
 fs.writeFileSync(path.join(jms,'classes/GatewayLauncher.class'),'synthetic marker');
 fs.writeFileSync(path.join(jms,'gateway.properties'),'JMS_REQUEST_TOPIC_JNDI=old/request\r\nJMS_SUBSCRIPTION_NAME=ZENATA_ZPS_CODECO_MSC\r\nJMS_RESPONSE_TOPIC_JNDI=preserved/response\r\n');
 fs.writeFileSync(path.join(jms,'3-DEMARRER-PASSERELLE-JMS.cmd'),'@echo off\r\ncd>"%~dp0started.txt"\r\nexit /b 7\r\n');
 const result=cp.spawnSync('cmd.exe',['/d','/c',`call "${launcher}"`],{cwd:fixture,windowsHide:true,windowsVerbatimArguments:true,encoding:'utf8'});
 assert.ifError(result.error);assert.equal(result.status,7,result.stderr);
 const updated=fs.readFileSync(path.join(jms,'gateway.properties'),'utf8');assert.ok(updated.includes('xmlOutgoingMessagesRequestTopicZenata'));
 assert.ok(updated.includes('JMS_RESPONSE_TOPIC_JNDI=preserved/response'));assert.ok(updated.includes('JMS_SUBSCRIPTION_NAME=ZENATA_ZPS_CODECO_MSC_ZENATA'));
 assert.equal(fs.readFileSync(path.join(jms,'started.txt'),'utf8').trim().toLowerCase(),jms.toLowerCase());
});
