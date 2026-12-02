'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Store}=require('../store.cjs'),{Worker}=require('../worker.cjs');
const job=()=>({name:'Rapport MSC',enabled:true,recipients:['test@example.invalid'],client_ids:[],schedule:{kind:'daily',time:'08:00',timezone:'Africa/Casablanca'},period:'previous_day'});
function setup(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'zenata-delete-report-'));let store=new Store(dir);
 t.after(()=>{store.close();if(path.dirname(dir)!==path.resolve(os.tmpdir())||!path.basename(dir).startsWith('zenata-delete-report-'))throw Error('Unexpected temporary directory');fs.rmSync(dir,{recursive:true,force:true});});
 store.saveSmtp({version:0,host:'relay.example.invalid',port:25,from:'test@example.invalid',security:'starttls',username:'',password:'',clear_password:true},'admin');
 return {get store(){return store;},dir,reopen(){store.close();store=new Store(dir);return store;}};
}
const empty=()=>({clients:[],documents:[],stock:[],isoRules:[],evpRules:[]});
test('deletion cancels future/queued/extracting sends, preserves history and artifacts across restart, and blocks all restart paths',t=>{
 const fixture=setup(t),s=fixture.store,j=s.saveJob(null,job(),0,'admin',true);
 const accepted=s.runNow(j.id,'admin');s.claim('worker');s.sending(accepted,'worker',accepted+'.xlsx',{});s.finish(accepted,'worker','accepted');
 fs.mkdirSync(path.join(fixture.dir,'artifacts'));fs.writeFileSync(path.join(fixture.dir,'artifacts',accepted+'.xlsx'),'preserved-excel');
 const failed=s.runNow(j.id,'admin');s.claim('worker');s.finish(failed,'worker','failed','invalid_data_response');
 const sending=s.runNow(j.id,'admin');s.claim('worker');s.sending(sending,'worker','sending.xlsx',{});
 const extracting=s.runNow(j.id,'admin');s.claim('worker');const queued=s.runNow(j.id,'admin');
 const smtp=s.smtp(true);assert.deepEqual(s.deleteJob(j.id,j.version,'admin'),{deleted:true});
 assert.deepEqual(s.jobs(),[]);assert.equal(s.job(j.id),null);assert.deepEqual(s.smtp(true),smtp);
 const raw=s.db.prepare('SELECT * FROM jobs WHERE id=?').get(j.id);assert.equal(raw.enabled,0);assert.equal(raw.next_due,null);assert.equal(raw.version,j.version+1);
 const states=Object.fromEntries(s.runs().map(r=>[r.id,r.state]));assert.equal(states[accepted],'accepted');assert.equal(states[failed],'failed');assert.equal(states[sending],'sending');assert.equal(states[extracting],'canceled');assert.equal(states[queued],'canceled');
 assert.ok(s.runs().every(r=>r.job_deleted===true));assert.equal(s.artifact(accepted),accepted+'.xlsx');
 assert.throws(()=>s.runNow(j.id,'admin'),e=>e.code==='not_found');assert.throws(()=>s.saveJob(j.id,job(),raw.version,'admin',true),e=>e.code==='not_found');
 assert.throws(()=>s.retryRun(failed,'admin'),e=>e.code==='retry_not_allowed');assert.equal(s.enqueueDue(new Date(Date.now()+86400000)),0);
 s.finish(sending,'worker','accepted');assert.equal(s.runs().find(r=>r.id===sending).state,'accepted','already engaged send may finish');
 const reopened=fixture.reopen();assert.equal(reopened.jobs().length,0);assert.equal(reopened.runs().length,5);assert.ok(reopened.runs().every(r=>r.job_deleted));
 assert.equal(fs.readFileSync(path.join(fixture.dir,'artifacts',accepted+'.xlsx'),'utf8'),'preserved-excel');
 assert.equal(reopened.db.prepare("SELECT count(*) n FROM audit WHERE action='JOB_DELETED'").get().n,1);
});
test('stale or malformed delete version cannot remove an edited report',t=>{
 const {store:s}=setup(t),j=s.saveJob(null,job(),0,'admin',true),edited=s.saveJob(j.id,{...job(),name:'Edited'},j.version,'admin',true);
 for(const version of [null,0,'2'])assert.throws(()=>s.deleteJob(j.id,version,'admin'),e=>e.code==='invalid_version');
 assert.throws(()=>s.deleteJob(j.id,j.version,'admin'),e=>e.code==='version_conflict');assert.equal(s.job(j.id).name,'Edited');assert.equal(s.job(j.id).enabled,true);
 s.deleteJob(j.id,edited.version,'admin');assert.throws(()=>s.deleteJob(j.id,edited.version,'admin'),e=>e.code==='not_found');
});
test('delete during extraction prevents the worker from calling SMTP',async t=>{
 const {store:s}=setup(t),j=s.saveJob(null,job(),0,'admin',true),run=s.runNow(j.id,'admin');
 let start,finish,sends=0;const started=new Promise(resolve=>start=resolve),snapshot=new Promise(resolve=>finish=resolve);
 const worker=new Worker(s,{configured:true,snapshot:()=>{start();return snapshot;}},{available:true,send:async()=>{sends++;return {accepted:1,rejected:0};}});
 const pending=worker.tick();await started;s.deleteJob(j.id,j.version,'admin');finish(empty());await pending;await worker.tick();worker.stop();
 assert.equal(sends,0);assert.equal(s.runs().find(r=>r.id===run).state,'canceled');
});
test('an engaged SMTP send finishes once but a deleted schedule never sends again',async t=>{
 const {store:s}=setup(t),j=s.saveJob(null,job(),0,'admin',true),run=s.runNow(j.id,'admin');
 let start,finish,sends=0;const started=new Promise(resolve=>start=resolve),sending=new Promise(resolve=>finish=resolve);
 const worker=new Worker(s,{configured:true,snapshot:async()=>empty()},{available:true,send:()=>{sends++;start();return sending;}});
 const pending=worker.tick();await started;s.deleteJob(j.id,j.version,'admin');finish({accepted:1,rejected:0});await pending;await worker.tick();worker.stop();
 assert.equal(sends,1);assert.equal(s.runs().find(r=>r.id===run).state,'accepted');assert.equal(s.runs()[0].job_deleted,true);assert.equal(s.enqueueDue(new Date(Date.now()+86400000)),0);
});
