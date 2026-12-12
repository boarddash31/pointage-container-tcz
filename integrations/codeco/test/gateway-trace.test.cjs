'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'../../..'),build=JSON.parse(fs.readFileSync(path.join(root,'.qa/codeco-trace-build.json'),'utf8'));
const {CodecoService}=require('../service.cjs'),{createServer}=require('../server.cjs'),{config,request,row}=require('./fixtures.cjs');
const escape=v=>v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const xml=r=>'<OutgoingMessageRequest>'+Object.entries(r).map(([k,v])=>'<'+k+'>'+escape(v)+'</'+k+'>').join('')+'</OutgoingMessageRequest>';
test('actual Java parser preserves required fields, optional defaults and XML boundaries',async()=>{
 const fixture=path.join(build.stage,'parser-request.xml');fs.writeFileSync(fixture,xml(request));
 const result=await new Promise((resolve,reject)=>cp.execFile(build.java,['-cp',[build.classes,build.jms].join(path.delimiter),'RequestParserChecks',fixture],{windowsHide:true,timeout:10000},(error,stdout,stderr)=>error?reject(error):resolve(stdout+stderr)));
 assert.match(result,/PASS: sample request/);
});
const cases=[
 {name:'exact webMethods manual ZPS XML without schema/documentType',request:fs.readFileSync(path.join(__dirname,'fixtures/webmethods-manual-zps.xml'),'utf8'),config:require('../config.postman-ZPS.json'),when:'2026-12-11T12:00:00Z',event:'CODECO_RESPONSE_COMMITTED',status:200,send:1,commit:1,rollback:0,fetch:1},
 {name:'missing required field with omitted optional metadata',request:fs.readFileSync(path.join(__dirname,'fixtures/webmethods-manual-zps.xml'),'utf8').replace(/\s*<terminalId>.*?<\/terminalId>/,''),event:'CODECO_REQUEST_FAILED',send:0,commit:0,rollback:1,fetch:0},
 {name:'accepted request',request:xml(request),event:'CODECO_RESPONSE_COMMITTED',status:200,send:1,commit:1,rollback:0,fetch:1},
 {name:'outside-scope terminal',request:xml({...request,terminalId:'OTHER'}),event:'CODECO_REQUEST_IGNORED',reason:'terminal_id_mismatch',status:204,send:0,commit:1,rollback:0,fetch:0},
 {name:'empty extraction refused',request:xml(request),event:'CODECO_REQUEST_FAILED',reason:'empty_response_contract_unconfirmed',status:422,send:0,commit:0,rollback:1,fetch:1,empty:true},
 {name:'incorrect HTTP token',request:xml(request),event:'CODECO_REQUEST_FAILED',status:401,send:0,commit:0,rollback:1,fetch:0,wrongToken:true},
 {name:'malformed XML',request:'<OutgoingMessageRequest/>',event:'CODECO_REQUEST_FAILED',send:0,commit:0,rollback:1,fetch:0},
 {name:'log-injection text',request:xml({...request,clientId:'MSCMAR\nFORGED_EVENT'}),event:'CODECO_REQUEST_IGNORED',reason:'client_id_mismatch',status:204,send:0,commit:1,rollback:0,fetch:0},
];
for(const scenario of cases)test('actual Java gateway traces '+scenario.name+' without exposing XML/secrets and keeps JMS transaction behavior',async t=>{
 const token='synthetic-http-token-'.repeat(3),password='synthetic-jms-password-never-log';let fetches=0;
 const records=[],values=new Map(),service=new CodecoService({...config,...scenario.config,emptyResponsePolicy:scenario.empty?'reject':'send-empty'},
  {fetch:async()=>{fetches++;return scenario.empty?[]:[row('9007199254740993','ENTREE',scenario.when??'2026-07-11T23:40:00Z')];}},
  {get:async k=>values.get(k),put:async(k,v)=>{values.set(k,v);return v;}});
 const server=createServer(service,token,record=>records.push(record));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const env={...process.env,JMS_PROVIDER_URL:'nsp://127.0.0.1:1',JMS_CONNECTION_FACTORY:'synthetic_factory',JMS_USERNAME:'fixture',JMS_PASSWORD:password,
  JMS_CLIENT_ID:'SYNTHETIC_CLIENT',JMS_SUBSCRIPTION_NAME:'SYNTHETIC_SUBSCRIPTION',JMS_REQUEST_TOPIC_JNDI:'synthetic/request',JMS_RESPONSE_TOPIC_JNDI:'synthetic/response',
  CODECO_API_URL:'http://127.0.0.1:'+server.address().port+'/internal/codeco/responses',CODECO_API_TOKEN:scenario.wrongToken?'incorrect-token-'.repeat(3):token,FAKE_REQUEST_XML:scenario.request};
 const result=await new Promise((resolve,reject)=>cp.execFile(build.java,['-cp',[build.fixtureClasses,build.classes,build.jms].join(path.delimiter),'CodecoGateway'],
  {cwd:root,env,windowsHide:true,timeout:20000,maxBuffer:1024*1024},(error,stdout,stderr)=>{
   if(error&&error.code!==1)return reject(error);resolve({stdout,stderr});
  }));
 // The fixture ends the receive loop with a synthetic JMSException after one message.
 const output=result.stdout+result.stderr;
 assert.match(output,/CODECO tracing enabled: zps-codeco-trace-20261211-v1/);
 assert.equal((output.match(/CODECO_REQUEST_RECEIVED /g)??[]).length,1);assert.ok(output.includes(scenario.event));
 if(scenario.status)assert.match(output,new RegExp('CODECO_API_RESPONSE .*status='+scenario.status+'\\b'));
 if(scenario.reason)assert.ok(output.includes(scenario.reason));
 for(const [marker,count] of [['FIXTURE_SEND',scenario.send],['FIXTURE_COMMIT',scenario.commit],['FIXTURE_ROLLBACK',scenario.rollback]])assert.equal((output.match(new RegExp(marker,'g'))??[]).length,count,output);
 assert.equal(fetches,scenario.fetch);
 const trace=output.match(/CODECO_REQUEST_RECEIVED time=\S+ trace=([a-f0-9-]+)/)?.[1];assert.ok(trace);
 if(records.length)assert.ok(records.every(r=>r.trace===trace));
 for(const forbidden of [token,password,'<OutgoingMessageRequest>','FORGED_EVENT','CSQU3054383'])assert.ok(!output.includes(forbidden),forbidden);
 assert.ok(!JSON.stringify(records).includes('FORGED_EVENT'));
});
