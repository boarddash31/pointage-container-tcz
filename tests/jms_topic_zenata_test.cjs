'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {prepare,requestTopic,defaultSubscription}=require('../deployment/windows/clean/preparer-jms.cjs');
const qa=path.resolve(__dirname,'../.qa');
function fixture(t,configuration){
 const root=fs.mkdtempSync(path.join(qa,'jms-topic-test-')),dir=path.join(root,'EDI/JMS');fs.mkdirSync(path.join(dir,'classes'),{recursive:true});
 fs.writeFileSync(path.join(dir,'classes/GatewayLauncher.class'),'synthetic marker');
 fs.copyFileSync(path.join(__dirname,'../integrations/codeco/windows/gateway.defaults.properties'),path.join(dir,'gateway.defaults.properties'));
 if(configuration)fs.writeFileSync(path.join(dir,'gateway.properties'),configuration);
 t.after(()=>{const actual=fs.realpathSync(root);if(path.dirname(actual)!==fs.realpathSync(qa)||!path.basename(actual).startsWith('jms-topic-test-'))throw Error('Unsafe cleanup');fs.rmSync(actual,{recursive:true,force:true});});
 return {root,file:path.join(dir,'gateway.properties')};
}
test('fresh installation points at the exact Zenata request topic and a dedicated durable subscription',t=>{
 const {root,file}=fixture(t);prepare(root);const text=fs.readFileSync(file,'utf8');
 assert.ok(text.includes('JMS_REQUEST_TOPIC_JNDI='+requestTopic));assert.ok(text.includes('JMS_SUBSCRIPTION_NAME='+defaultSubscription));
 assert.ok(text.includes('JMS_RESPONSE_TOPIC_JNDI=logistic/containerDepartureConfirmationMessage/xmlContainerDepartureConfirmationMessageTopic'));
 assert.ok(!/^(JMS_PASSWORD|CODECO_API_TOKEN)=/m.test(text));
});
test('existing Java properties migrate only request topic and subscription, preserve all other bytes and do not change again',t=>{
 const before='# saved properties\r\nJMS_PROVIDER_URL=nsp\\://172.17.18.122\\:9000\r\nJMS_USERNAME=Administrator\r\nJMS_CLIENT_ID=ZENATA_ZPS_CODECO_208\r\nJMS_SUBSCRIPTION_NAME=ZENATA_ZPS_CODECO_MSC\r\nJMS_REQUEST_TOPIC_JNDI=logistic/outgoingMessagesRequest/xmlOutgoingMessagesRequestTopic\r\nJMS_RESPONSE_TOPIC_JNDI=custom/response\r\nCODECO_API_URL=http\\://127.0.0.1\\:8794/internal/codeco/responses\r\n';
 const {root,file}=fixture(t,before);const change=prepare(root);assert.equal(change.changed,true);
 const after=fs.readFileSync(file,'utf8');
 assert.equal(after,before.replace('JMS_SUBSCRIPTION_NAME=ZENATA_ZPS_CODECO_MSC','JMS_SUBSCRIPTION_NAME='+defaultSubscription).replace('JMS_REQUEST_TOPIC_JNDI=logistic/outgoingMessagesRequest/xmlOutgoingMessagesRequestTopic','JMS_REQUEST_TOPIC_JNDI='+requestTopic));
 assert.equal(prepare(root).changed,false);assert.equal(fs.readFileSync(file,'utf8'),after);
});
test('an already configured Zenata topic retains its subscription and ambiguous configurations are never overwritten',t=>{
 const current='JMS_REQUEST_TOPIC_JNDI='+requestTopic+'\nJMS_SUBSCRIPTION_NAME=MY_EXISTING_ZENATA_SUB\n';
 const {root,file}=fixture(t,current);assert.equal(prepare(root).changed,false);assert.equal(fs.readFileSync(file,'utf8'),current);
 const duplicate=current+'JMS_REQUEST_TOPIC_JNDI=other\n';fs.writeFileSync(file,duplicate);
 assert.throws(()=>prepare(root),/ambigus/);assert.equal(fs.readFileSync(file,'utf8'),duplicate);
});
test('a changed topic always gets a distinct subscription even for pre-suffixed or maximum-length custom names',t=>{
 for(const sub of ['CUSTOM_ZENATA','x'.repeat(93)+'_ZENATA']){
  const {root,file}=fixture(t,'JMS_REQUEST_TOPIC_JNDI=old/topic\nJMS_SUBSCRIPTION_NAME='+sub+'\n');
  const result=prepare(root);assert.notEqual(result.subscription,sub);assert.ok(result.subscription.length<=100);
  assert.ok(fs.readFileSync(file,'utf8').includes('JMS_SUBSCRIPTION_NAME='+result.subscription));assert.equal(prepare(root).changed,false);
 }
});
