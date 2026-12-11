'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {reportData,workbook,stockClassification}=require('../workbook.cjs'),{Store}=require('../store.cjs'),{Worker}=require('../worker.cjs');
const reference=require('../../../scripts/generate_sql_freepool_rules.cjs');
const {SqlSource}=require('../sql-source.cjs');
const window={from:'2026-11-24T00:00:00Z',to:'2026-11-24T23:00:00Z'};
function raw(){return {clients:[{id:'client-a',name:'Client A'}],documents:[],stock:['22G1','22G1','45G1','45G1','L5G1'].map((iso,i)=>({container_number:'CONTAINER_'+i,client_id:'client-a',armateur_id:i===4?'CMACGM':'MSC',iso_code:iso,arrived_at:window.from})),isoRules:reference.iso.map(([iso_code,category,size_feet])=>({iso_code,category,size_feet,effective_from:reference.effectiveFrom})),evpRules:reference.factors.map(([size_feet,factor])=>({size_feet,factor,effective_from:reference.effectiveFrom}))};}
function sheets(bytes){const files=new Map();let offset=0;while(bytes.readUInt32LE(offset)===0x04034b50){assert.equal(bytes.readUInt16LE(offset+8),0);const length=bytes.readUInt32LE(offset+18),nameLength=bytes.readUInt16LE(offset+26),extra=bytes.readUInt16LE(offset+28),start=offset+30+nameLength+extra;files.set(bytes.subarray(offset+30,offset+30+nameLength).toString(),bytes.subarray(start,start+length).toString());offset=start+length;}
 const result=new Map();for(const match of files.get('xl/workbook.xml').matchAll(/<sheet name="([^"]+)" sheetId="(\d+)"/g))result.set(match[1],files.get('xl/worksheets/sheet'+match[2]+'.xml'));return result;}
function number(xml,cell){const found=xml.match(new RegExp('<c r="'+cell+'"[^>]*><v>([^<]+)</v></c>'));assert.ok(found,'missing numeric cell '+cell);return Number(found[1]);}

test('empty business-client catalogue remains a valid dedicated carrier report with its real stock and EVP',async()=>{
 const r=raw();r.clients=[];for(const item of r.stock)item.client_id=null;
 const source=new SqlSource({key:'k'.repeat(43),fetcher:async()=>new Response(JSON.stringify(r))});
 const snapshot=await source.snapshot(window);
 const data=reportData(snapshot,window,[],'MSC');
 assert.equal(data.groups.length,1);assert.equal(data.groups[0].clientId,null);
 assert.equal(data.stock.length,4);
 const book=sheets(await workbook(data,window,'MSC'));
 assert.equal(number(book.get('RECAP'),'K4'),4);assert.equal(number(book.get('RECAP'),'L4'),6);
 assert.ok([...book.values()].every(xml=>!xml.includes('CONTAINER_4')));
 await assert.rejects(new SqlSource({key:'k'.repeat(43),fetcher:async()=>new Response(JSON.stringify({...r,clients:null}))}).snapshot(window),e=>e.code==='invalid_data_response');
});
test('both automatic Excel layouts classify four MSC containers as six EVP and exclude other armateurs',async()=>{
 const data=reportData(raw(),window,[],'MSC'),classified=stockClassification(data,window).rows;
 assert.equal(classified.length,4);assert.equal(classified.filter(r=>r.category==='20 DV').length,2);assert.equal(classified.filter(r=>r.category==='40 DV HC').length,2);
 assert.equal(classified.reduce((sum,r)=>sum+r.evp,0),6);
 for(const layout of ['standard','shift_client']){
  const book=sheets(await workbook(data,window,'MSC',layout));
  assert.equal([...book.keys()][0],'20 DV');assert.equal(number(book.get('RECAP'),'K4'),4);assert.equal(number(book.get('RECAP'),'L4'),6);
  assert.ok(book.get('40 DV HC').includes('CONTAINER_2'));assert.ok([...book.values()].every(xml=>!xml.includes('CONTAINER_4')));
 }
});
test('known lengths count without a report category, custom factors stay authoritative and recap has no unclassified column',async()=>{
 const r=raw();r.evpRules.push({size_feet:40,factor:2.5,effective_from:'2026-11-23'},{size_feet:40,factor:3,effective_from:'2026-11-25'});
 r.stock.push({container_number:'UNKNOWN',armateur_id:'MSC',iso_code:'22ZZ',arrived_at:window.from});
 const data=reportData(r,window,[],'MSC'),classification=stockClassification(data,window);assert.equal(classification.rows[2].evp,2.5);assert.equal(classification.rows.at(-1).evp,1);
 const book=sheets(await workbook(data,window,'MSC'));assert.equal(number(book.get('RECAP'),'K4'),5);assert.equal(number(book.get('RECAP'),'L4'),8);
 assert.ok(!book.get('RECAP').includes('r="M4"'));assert.ok(!book.get('RECAP').includes('NON CLASSES'));
 assert.ok(book.get('AUTRES CONTENEURS').includes('UNKNOWN'));
 const missing=reportData({...r,evpRules:[]},window,[],'MSC');assert.equal(stockClassification(missing,window).rows.reduce((sum,row)=>sum+row.evp,0),7);
});
test('fallback categories and operational45 formats work without catalogues; truly unknown length stays pending',async()=>{
 const r=raw();r.isoRules=[];r.evpRules=[];
 r.stock=['22G1','45G1','55G1','L5G1','45R1','22ZZ','????'].map((iso,i)=>({container_number:'FALLBACK_'+i,armateur_id:'MSC',iso_code:iso,arrived_at:window.from}));
 const data=reportData(r,window,[],'MSC'),rows=stockClassification(data,window).rows;
 assert.deepEqual(rows.map(row=>row.evp),[1,2,2,2,2,1,null]);
 assert.deepEqual(rows.map(row=>row.category),['20 DV','40 DV HC','40 DV HC','40 DV HC','FRIGO 40','NON CLASSES','NON CLASSES']);
 const book=sheets(await workbook(data,window,'MSC'));assert.equal(number(book.get('RECAP'),'K4'),7);assert.equal(number(book.get('RECAP'),'L4'),10);
 assert.ok(book.get('AUTRES CONTENEURS').includes('FALLBACK_6'));assert.match(book.get('RECAP'),/1 conteneur\(s\)/);assert.ok(!book.get('RECAP').includes('r="M4"'));
 r.evpRules=[{size_feet:40,factor:0,effective_from:'1900-01-01'}];assert.throws(()=>stockClassification(reportData(r,window,[],'MSC'),window),/invalid_evp_rule/);
});
test('EVP summary keeps distinct business clients even when they share the same display name',async()=>{
 const r=raw();r.clients.push({id:'client-b',name:'Client A'});r.stock[2].client_id='client-b';r.stock[3].client_id='client-b';
 r.stock=r.stock.filter(row=>row.armateur_id==='MSC');
 const book=sheets(await workbook(reportData(r,window,[]),window,'Consolidé'));
 assert.equal(number(book.get('Synthèse'),'E2'),2);assert.equal(number(book.get('Synthèse'),'E3'),4);
});
test('scheduled worker attachment uses the same classification and sends once with the dedicated armateur filter',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'zenata-evp-worker-')),store=new Store(directory);t.after(()=>{store.close();if(path.dirname(directory)!==path.resolve(os.tmpdir())||!path.basename(directory).startsWith('zenata-evp-worker-'))throw Error('Unexpected temp directory');fs.rmSync(directory,{recursive:true,force:true});});
 store.saveSmtp({version:0,host:'relay.example.invalid',port:25,from:'test@example.invalid',security:'starttls',username:'',password:'',clear_password:true},'admin');
 const due=new Date(Date.now()+60000).toISOString(),job=store.saveJob(null,{name:'MSC auto',enabled:true,recipients:['test@example.invalid'],client_ids:[],line_id:'MSC',layout:'standard',schedule:{kind:'once',at:due,timezone:'Africa/Casablanca'},period:'previous_day'},0,'admin',true);
 // Simulate a job saved by an older version, before dedicated layouts were normalized.
 const saved=JSON.parse(store.db.prepare('SELECT payload FROM jobs WHERE id=?').get(job.id).payload);saved.layout='standard';
 store.db.prepare('UPDATE jobs SET payload=? WHERE id=?').run(JSON.stringify(saved),job.id);
 assert.equal(store.job(job.id).layout,'shift_client');
 assert.equal(store.enqueueDue(new Date(Date.now()+120000)),1);
 let sends=0;const worker=new Worker(store,{configured:true,snapshot:async w=>{const r=raw();r.stock.push({container_number:'UNKNOWN_TYPE',armateur_id:'MSC',iso_code:'22ZZ',arrived_at:w.from});for(const row of r.stock)row.arrived_at=w.from;for(const rule of [...r.isoRules,...r.evpRules])rule.effective_from='1900-01-01';return r;}},{available:true,send:async(config,message)=>{sends++;const book=sheets(message.attachment);assert.equal(number(book.get('RECAP'),'K4'),5);assert.equal(number(book.get('RECAP'),'L4'),7);assert.ok(book.get('AUTRES CONTENEURS').includes('UNKNOWN_TYPE'));assert.ok(!book.get('RECAP').includes('r="M4"'));assert.ok(!message.attachment.includes(Buffer.from('CMACGM')));return {accepted:1,rejected:0};}});
 await worker.tick();await worker.tick();worker.stop();assert.equal(sends,1);assert.equal(store.runs()[0].state,'accepted');assert.equal(store.job(job.id).enabled,false);
});
