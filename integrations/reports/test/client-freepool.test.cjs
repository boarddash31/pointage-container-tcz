'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {reportData,workbook}=require('../workbook.cjs'),{clientFreepool}=require('../client-freepool.cjs');
const {Store}=require('../store.cjs'),{Worker}=require('../worker.cjs');
const reference=require('../../../scripts/generate_sql_freepool_rules.cjs');
const window={from:'2026-11-23T23:00:00Z',to:'2026-11-24T23:00:00Z'};
function raw(){return {clients:[],documents:[],stock:['22G1','45G1','45G1','45G1','22G1'].map((iso,i)=>({container_number:i===4?'FOREIGN_CMA':'FIXTURE'+i,client_id:null,armateur_id:i===4?'CMACGM':'MSC',iso_code:iso,arrived_at:'2026-11-24T08:00:00Z'})),isoRules:reference.iso.map(([iso_code,category,size_feet])=>({iso_code,category,size_feet,effective_from:reference.effectiveFrom})),evpRules:reference.factors.map(([size_feet,factor])=>({size_feet,factor,effective_from:reference.effectiveFrom}))};}
function sheets(bytes){const files=new Map();let offset=0;while(bytes.readUInt32LE(offset)===0x04034b50){
 const size=bytes.readUInt32LE(offset+18),n=bytes.readUInt16LE(offset+26),extra=bytes.readUInt16LE(offset+28),start=offset+30+n+extra;
 files.set(bytes.subarray(offset+30,offset+30+n).toString(),bytes.subarray(start,start+size).toString());offset=start+size;
 }return new Map([...files.get('xl/workbook.xml').matchAll(/<sheet name="([^"]+)" sheetId="(\d+)"/g)].map(m=>[m[1].replaceAll('&amp;','&'),files.get('xl/worksheets/sheet'+m[2]+'.xml')]));}
function value(xml,cell){const body=xml.match(new RegExp('<c r="'+cell+'"[^>]*>(.*?)</c>'))?.[1];assert.ok(body,'missing '+cell);return body.match(/<v>(.*?)<\/v>|<t[^>]*>(.*?)<\/t>/)?.slice(1).find(v=>v!==undefined);}
test('client model matches the eight reference columns, type tabs, Morocco time and horizontal recap',async()=>{
 const bytes=await workbook(reportData(raw(),window,[],'MSC'),window,'MSC','shift_client'),book=sheets(bytes);
 assert.deepEqual([...book.keys()],['20 DV','40 DV ST','40 DV HC','45 DV','FRIGO 20','FRIGO 40','OT&FL&HP&CT20_40_45&PW20_40_45','RECAP']);
 assert.equal(value(book.get('20 DV'),'A2'),'FIXTURE0');assert.equal(value(book.get('20 DV'),'B2'),'MSC');
 assert.equal(value(book.get('20 DV'),'E2'),'20');assert.equal(value(book.get('20 DV'),'F2'),'8.6');
 assert.equal(value(book.get('40 DV HC'),'E2'),'40');assert.equal(value(book.get('40 DV HC'),'F2'),'9.6');
 assert.equal(value(book.get('20 DV'),'G2'),'2026-11-24');assert.equal(value(book.get('20 DV'),'H2'),'09:00:00');
 assert.ok(!book.get('20 DV').includes('r="I2"'));assert.ok(!bytes.includes(Buffer.from('FOREIGN_CMA')));
 const recap=book.get('RECAP');assert.equal(value(recap,'A4'),'1');assert.equal(value(recap,'C4'),'3');assert.equal(value(recap,'K4'),'4');assert.equal(value(recap,'L4'),'7');
 assert.match(recap,/<mergeCell ref="A1:L1"/);assert.match(recap,/<mergeCell ref="D3:E3"/);assert.ok(!recap.includes('<autoFilter'));
 if(process.env.FREEPOOL_FIXTURE_DIR)fs.writeFileSync(path.join(process.env.FREEPOOL_FIXTURE_DIR,'automatic-four-containers-seven-evp.xlsx'),bytes);
});
test('renderer isolates an armateur itself, sorts arrivals and reports custom/missing factors without invented EVP',()=>{
 const rows=[{container:'LATE',line:'MSC',iso:'45G1',time:'2026-11-24T10:12:30Z',category:'40 DV HC',size:40,evp:2.5},
 {container:'EARLY',line:'MSC',iso:'45G1',time:'2026-11-24T00:01:02Z',category:'40 DV HC',size:40,evp:null},
 {container:'UNKNOWN',line:'MSC',iso:'22ZZ',time:'2026-11-24T08:00:00Z',category:'NON CLASSES',size:'',evp:null},
 {container:'FOREIGN',line:'CMA',iso:'22G1',time:'2026-11-24T08:00:00Z',category:'20 DV',size:20,evp:1}];
 const bytes=clientFreepool(rows,new Map([[40,2.5]]),'MSC',window),book=sheets(bytes),recap=book.get('RECAP');
 assert.equal(value(book.get('40 DV HC'),'A2'),'EARLY');assert.equal(value(book.get('40 DV HC'),'H3'),'11:12:30');
 assert.equal(value(recap,'L3'),'EVP connus');assert.equal(value(recap,'L4'),'2.5');assert.ok(!recap.includes('r="M4"'));assert.match(value(recap,'A5'),/^2 conteneur/);
 assert.equal(value(book.get('AUTRES CONTENEURS'),'D2'),'');assert.ok(!bytes.includes(Buffer.from('FOREIGN')));
 assert.throws(()=>clientFreepool([],new Map(),' ',window),/dedicated_line_required/);
 if(process.env.FREEPOOL_FIXTURE_DIR)fs.writeFileSync(path.join(process.env.FREEPOOL_FIXTURE_DIR,'automatic-unknown-equipment.xlsx'),bytes);
});
test('empty dedicated stock stays identified and opens as a normal eight-tab client workbook',()=>{
 const bytes=clientFreepool([],new Map(),'CMACGM',window),book=sheets(bytes);
 assert.equal(book.size,8);assert.equal(value(book.get('RECAP'),'B2'),'CMACGM');assert.equal(value(book.get('RECAP'),'K4'),'0');assert.equal(value(book.get('RECAP'),'L4'),'0');
 if(process.env.FREEPOOL_FIXTURE_DIR)fs.writeFileSync(path.join(process.env.FREEPOOL_FIXTURE_DIR,'automatic-empty-stock.xlsx'),bytes);
});
test('scheduled dedicated job emails the same client model exactly once',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'zenata-client-freepool-')),store=new Store(directory);
 t.after(()=>{store.close();if(path.dirname(directory)!==path.resolve(os.tmpdir())||!path.basename(directory).startsWith('zenata-client-freepool-'))throw Error('Unexpected temp target');fs.rmSync(directory,{recursive:true,force:true});});
 store.saveSmtp({version:0,host:'relay.example.invalid',port:25,from:'test@example.invalid',security:'starttls',username:'',password:'',clear_password:true},'admin');
 store.saveJob(null,{name:'MSC auto',enabled:true,recipients:['test@example.invalid'],client_ids:[],line_id:'MSC',layout:'shift_client',schedule:{kind:'once',at:new Date(Date.now()+60000).toISOString(),timezone:'Africa/Casablanca'},period:'previous_day'},0,'admin',true);
 store.enqueueDue(new Date(Date.now()+120000));let sends=0;
 const worker=new Worker(store,{configured:true,snapshot:async w=>{const r=raw();r.stock.forEach(row=>row.arrived_at=w.from);return r;}},{available:true,send:async(config,message)=>{
  sends++;const book=sheets(message.attachment);assert.equal(value(book.get('RECAP'),'K4'),'4');assert.equal(value(book.get('RECAP'),'L4'),'7');assert.ok(!message.attachment.includes(Buffer.from('FOREIGN_CMA')));return {accepted:1,rejected:0};
 }});t.after(()=>worker.stop());await worker.tick();await worker.tick();assert.equal(sends,1);assert.equal(store.runs()[0].state,'accepted');
});
