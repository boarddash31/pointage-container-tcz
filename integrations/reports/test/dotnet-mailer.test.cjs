'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createDotnetMailer}=require('../dotnet-mailer.cjs');
const config={host:'172.17.18.43',port:25,from:'sender@example.invalid',security:'starttls',username:'',password:''};
const message={recipients:['ops@example.invalid'],name:'Shift MSC',id:'00000000-0000-4000-8000-000000000001',scheduledAt:'2026-11-24T08:00:00Z',window:{from:'2026-11-24T00:00:00Z',to:'2026-11-24T08:00:00Z'},attachment:Buffer.from('PK\x03\x04test')};
const key='x'.repeat(43);
test('SQL runtime chooses native mail without requiring an installed Nodemailer package',()=>{
 const backend=process.env.POINTAGE_BACKEND,integration=process.env.POINTAGE_INTEGRATION_KEY,url=process.env.POINTAGE_SQL_API_URL;
 try{process.env.POINTAGE_BACKEND='sqlserver';process.env.POINTAGE_INTEGRATION_KEY=key;process.env.POINTAGE_SQL_API_URL='http://127.0.0.1:19091/';
  const mailer=require('../mailer.cjs').createMailer();assert.equal(mailer.transport,'dotnet');assert.equal(mailer.available,true);
 }finally{for(const [name,value] of Object.entries({POINTAGE_BACKEND:backend,POINTAGE_INTEGRATION_KEY:integration,POINTAGE_SQL_API_URL:url})){if(value===undefined)delete process.env[name];else process.env[name]=value;}}
});
test('SQL mail uses installed backend, preserves STARTTLS/no-auth and Excel bytes, never redirects',async()=>{
 let calls=0;
 const mailer=createDotnetMailer({key,fetcher:async(url,options)=>{
  calls++;assert.equal(url.href,'http://127.0.0.1:19091/internal/mail/send');assert.equal(options.redirect,'error');
  assert.equal(options.headers['X-Pointage-Integration-Key'],key);assert.equal(options.method,'POST');
  const body=JSON.parse(options.body);assert.deepEqual(body.config,config);assert.deepEqual(body.recipients,message.recipients);
  assert.equal(body.window_from,message.window.from);assert.equal(body.attachment_base64,message.attachment.toString('base64'));
  return new Response(JSON.stringify({accepted:1,rejected:0}));
 }});
 assert.equal(mailer.available,true);assert.equal(mailer.transport,'dotnet');assert.equal(calls,0,'factory never sends mail');
 assert.deepEqual(await mailer.send(config,message),{accepted:1,rejected:0});assert.equal(calls,1);
 await assert.rejects(mailer.verify(),e=>e.code==='smtp_test_required');assert.equal(calls,1,'no fake SMTP verification');
});
test('mail adapter rejects remote API, redirects and URL credentials',()=>{
 for(const url of ['https://example.invalid/','http://172.17.18.208/','http://user:pass@localhost/','http://localhost/path','http://localhost/?secret=x'])assert.throws(()=>createDotnetMailer({url,key}),e=>e.code==='invalid_mail_backend');
});
test('missing integration key and oversized attachments fail before any send',async()=>{
 let calls=0;const fetcher=async()=>{calls++;throw Error('must not fetch');};
 const absent=createDotnetMailer({key:'',fetcher});assert.equal(absent.available,false);
 await assert.rejects(absent.send(config,message),e=>e.code==='smtp_driver_unavailable'&&e.deliveryUncertain===false);
 await assert.rejects(createDotnetMailer({key,fetcher}).send(config,{...message,attachment:Buffer.alloc(20*1024*1024+1)}),e=>e.deliveryUncertain===false);
 assert.equal(calls,0);
});
test('partial acceptance remains explicit and all rejected is a confirmed failure',async()=>{
 const partial=createDotnetMailer({key,fetcher:async()=>new Response('{"accepted":1,"rejected":1}')});
 assert.deepEqual(await partial.send(config,{...message,recipients:[...message.recipients,'other@example.invalid']}),{accepted:1,rejected:1});
 await assert.rejects(createDotnetMailer({key,fetcher:async()=>new Response('{"accepted":0,"rejected":1}')}).send(config,message),e=>e.code==='smtp_recipients_rejected'&&e.deliveryUncertain===false);
});
test('known pre-send backend rejection is retryable; interrupted/invalid responses remain uncertain without retries',async()=>{
 const rejected=createDotnetMailer({key,fetcher:async()=>new Response('{"error":"smtp_implicit_tls_unsupported","delivery_uncertain":false}',{status:422})});
 await assert.rejects(rejected.send(config,message),e=>e.code==='smtp_implicit_tls_unsupported'&&e.deliveryUncertain===false);
 for(const mode of ['disconnect','invalid-json','wrong-count','error-without-certainty']){
  let calls=0;
  const mailer=createDotnetMailer({key,fetcher:async()=>{calls++;
   if(mode==='disconnect')throw Error('connection lost');
   if(mode==='invalid-json')return new Response('bad response');
   if(mode==='wrong-count')return new Response('{"accepted":2,"rejected":0}');
   return new Response('{"error":"unexpected_error"}',{status:500});
  }});
  await assert.rejects(mailer.send(config,message),e=>e.deliveryUncertain===true);assert.equal(calls,1,'never retry ambiguous delivery');
 }
});
