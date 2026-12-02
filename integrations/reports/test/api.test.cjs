'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createServer}=require('../../../deployment/windows/http-runtime.cjs'),{createReports}=require('../feature.cjs'),{ReportsError}=require('../calendar.cjs');
test('same-origin API requires admin, protects credentials and generates an Excel preview without SMTP',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'zenata-reports-api-')),webRoot=path.join(directory,'web');await fs.mkdir(webRoot);await fs.writeFile(path.join(webRoot,'index.html'),'ok');
 const feature=createReports({directory:path.join(directory,'private'),webRoot,source:{configured:false,authorize:async token=>{if(token!=='fixture-admin')throw new ReportsError('admin_required',403);return 'fixture-user';},clients:async()=>[],snapshot:async w=>({clients:[],documents:[],stock:[{container_number:'MSC_ONLY',armateur_id:'MSC',iso_code:'22G1',arrived_at:w.from},{container_number:'CMA_ONLY',armateur_id:'CMACGM',iso_code:'22G1',arrived_at:w.from}]})},mailer:{available:false}});
 const server=createServer(webRoot,()=>{},feature);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{feature.stop();await new Promise(resolve=>server.close(resolve));feature.store.close();await fs.rm(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port,headers={authorization:'Bearer fixture-admin','content-type':'application/json'};
 assert.equal((await fetch(base+'/api/reports/state')).status,401);
 assert.equal((await fetch(base+'/api/reports/state',{headers:{authorization:'Bearer clerk'}})).status,403);
 const result=await(await fetch(base+'/api/reports/state',{headers})).json();assert.equal(result.ready.smtp_driver,false);assert.equal(result.smtp.password,undefined);
 const job={name:'Preview',enabled:false,recipients:[],client_ids:[],schedule:{kind:'daily',time:'08:00',timezone:'Africa/Casablanca'},period:'previous_day'};
 const preview=await fetch(base+'/api/reports/preview',{method:'POST',headers,body:JSON.stringify(job)});assert.equal(preview.status,200);assert.match(preview.headers.get('content-type'),/spreadsheetml/);assert.equal(Buffer.from(await preview.arrayBuffer()).readUInt32LE(),0x04034b50);
 const save=await fetch(base+'/api/reports/jobs',{method:'POST',headers,body:JSON.stringify({version:0,job:{...job,enabled:true,recipients:['test@example.invalid']}})});assert.equal(save.status,422);assert.equal((await save.json()).error,'configuration_required');
 const dedicated=await fetch(base+'/api/reports/preview',{method:'POST',headers,body:JSON.stringify({...job,layout:'shift_client',line_id:'MSC'})});assert.equal(dedicated.status,200);
 const dedicatedBytes=Buffer.from(await dedicated.arrayBuffer());assert.ok(dedicatedBytes.includes(Buffer.from('MSC_ONLY')));assert.ok(!dedicatedBytes.includes(Buffer.from('CMA_ONLY')));assert.ok(!dedicatedBytes.includes(Buffer.from('CMACGM')));
 for(const route of ['/private/reports.sqlite','/.state/reports/smtp-master.key','/reports/feature.cjs'])assert.notEqual((await fetch(base+route)).status,200);
});

test('explicit admin SMTP test sends one test workbook only, validates recipient and rate limits repeats',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'zenata-reports-test-mail-')),webRoot=path.join(directory,'web');await fs.mkdir(webRoot);await fs.writeFile(path.join(webRoot,'index.html'),'ok');
 const sent=[];
 const feature=createReports({directory:path.join(directory,'private'),webRoot,source:{configured:true,
  authorize:async token=>{if(token!=='fixture-admin')throw new ReportsError('admin_required',403);return 'fixture-user';},
  snapshot:async()=>{throw Error('Test must not read business data');}},
  mailer:{available:true,transport:'dotnet',send:async(config,message)=>{sent.push({config,message});return {accepted:1,rejected:0};}}});
 const server=createServer(webRoot,()=>{},feature);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{feature.stop();await new Promise(resolve=>server.close(resolve));feature.store.close();
  if(path.dirname(directory)!==path.resolve(os.tmpdir())||!path.basename(directory).startsWith('zenata-reports-test-mail-'))throw Error('Unexpected temporary directory');
  await fs.rm(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port,headers={authorization:'Bearer fixture-admin','content-type':'application/json'};
 const post=(body,auth=headers)=>fetch(base+'/api/reports/smtp/test',{method:'POST',headers:auth,body:JSON.stringify(body)});
 assert.equal((await post({recipient:'test@example.invalid'},{...headers,authorization:'Bearer clerk'})).status,403);
 assert.equal((await post({recipient:'test@example.invalid'})).status,422);assert.equal(sent.length,0);
 feature.store.saveSmtp({version:0,host:'172.17.18.43',port:25,from:'e-services@marsamaroc.co.ma',security:'starttls',username:'',password:'',clear_password:true},'fixture-user');
 const state=await(await fetch(base+'/api/reports/state',{headers})).json();assert.equal(state.ready.smtp_transport,'dotnet');assert.equal(state.ready.smtp_driver,true);
 for(const body of [{recipient:'bad'},{recipient:'test@example.invalid\r\nBcc:extra@example.invalid'},{recipient:'test@example.invalid',recipients:['other@example.invalid']}])assert.equal((await post(body)).status,422);
 assert.equal(sent.length,0);
 const result=await post({recipient:'test@example.invalid'});assert.equal(result.status,200);assert.deepEqual(await result.json(),{accepted:1,rejected:0});assert.equal(sent.length,1);
 const {config,message}=sent[0];assert.equal(config.security,'starttls');assert.equal(config.port,25);assert.equal(config.username,'');assert.equal(config.password,'');
 assert.deepEqual(message.recipients,['test@example.invalid']);assert.equal(message.attachment.readUInt32LE(),0x04034b50);
 assert.ok(message.attachment.includes(Buffer.from('Test SMTP')));assert.equal(feature.store.runs().length,0,'test does not schedule a business report');
 assert.equal((await post({recipient:'test@example.invalid'})).status,429);assert.equal(sent.length,1);
 const audits=feature.store.db.prepare("SELECT action FROM audit WHERE action LIKE 'SMTP_TEST_%' ORDER BY id").all().map(r=>r.action);
 assert.deepEqual(audits,['SMTP_TEST_REQUESTED','SMTP_TEST_ACCEPTED']);
});

test('admin delete is versioned, works without SMTP, retains old download and cannot retry the deleted job',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'zenata-reports-delete-api-')),webRoot=path.join(directory,'web');await fs.mkdir(webRoot);await fs.writeFile(path.join(webRoot,'index.html'),'ok');
 let sends=0;
 const feature=createReports({directory:path.join(directory,'private'),webRoot,source:{configured:true,authorize:async token=>{if(token!=='fixture-admin')throw new ReportsError('admin_required',403);return 'fixture-user';}},mailer:{available:false,send:async()=>{sends++;}}});
 const j=feature.store.saveJob(null,{name:'Delete me',enabled:false,recipients:['test@example.invalid'],client_ids:[],schedule:{kind:'daily',time:'08:00',timezone:'Africa/Casablanca'},period:'previous_day'},0,'fixture-user',false);
 const run=feature.store.runNow(j.id,'fixture-user');feature.store.claim('worker');feature.store.sending(run,'worker',run+'.xlsx',{});feature.store.finish(run,'worker','failed','invalid_data_response');
 const artifacts=path.join(feature.store.directory,'artifacts');await fs.mkdir(artifacts);await fs.writeFile(path.join(artifacts,run+'.xlsx'),'existing-excel');
 const server=createServer(webRoot,()=>{},feature);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{feature.stop();await new Promise(resolve=>server.close(resolve));feature.store.close();if(path.dirname(directory)!==path.resolve(os.tmpdir())||!path.basename(directory).startsWith('zenata-reports-delete-api-'))throw Error('Unexpected temporary directory');await fs.rm(directory,{recursive:true,force:true});});
 const base='http://127.0.0.1:'+server.address().port,headers={authorization:'Bearer fixture-admin','content-type':'application/json'};
 const remove=(body,auth=headers)=>fetch(base+'/api/reports/jobs/'+j.id,{method:'DELETE',headers:auth,body:JSON.stringify(body)});
 assert.equal((await remove({version:j.version},{'content-type':'application/json'})).status,401);
 assert.equal((await remove({version:j.version},{...headers,authorization:'Bearer clerk'})).status,403);
 assert.equal((await remove({version:0})).status,422);assert.equal((await remove({version:2})).status,409);
 assert.equal((await remove({version:j.version,job:{enabled:false}})).status,422);assert.equal(feature.store.jobs().length,1);
 assert.equal((await remove({version:j.version})).status,200);
 const state=await(await fetch(base+'/api/reports/state',{headers})).json();assert.deepEqual(state.jobs,[]);assert.equal(state.runs[0].job_deleted,true);
 const download=await fetch(base+'/api/reports/runs/'+run+'/download',{headers});assert.equal(download.status,200);assert.equal(await download.text(),'existing-excel');
 feature.worker.mailer.available=true;feature.store.saveSmtp({version:0,host:'relay.example.invalid',port:25,from:'test@example.invalid',security:'starttls',username:'',password:'',clear_password:true},'fixture-user');
 const retry=await fetch(base+'/api/reports/runs/'+run+'/retry',{method:'POST',headers});assert.equal(retry.status,409);assert.equal((await retry.json()).error,'retry_not_allowed');
 assert.equal((await fetch(base+'/api/reports/jobs/'+j.id+'/run',{method:'POST',headers})).status,404);
 assert.equal((await remove({version:j.version})).status,404);assert.equal(sends,0);
});
