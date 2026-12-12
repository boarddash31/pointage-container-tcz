'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {CodecoService,FileCache}=require('../service.cjs');
const {createServer}=require('../server.cjs');
const {config,request,row}=require('./fixtures.cjs');
const memory=()=>{const values=new Map();return {get:async k=>values.get(k),put:async(k,v)=>{values.set(k,v);return v;}};};
test('simultaneous requests share extraction and replays use the first completed snapshot',async()=>{
  let calls=0;const source={fetch:async()=>{calls++;return [row()];}},service=new CodecoService(config,source,memory());
  const [first,parallel]=await Promise.all([service.process(request),service.process(request)]);
  assert.equal(first.xml,parallel.xml);assert.equal(calls,1);
  source.fetch=async()=>{throw Error('must not query a changing source for a replay');};
  assert.equal((await service.process(request)).cached,true);
  assert.equal((await service.process({...request,messageType:'COARRI'})).ignored,true);
});
test('HTTP request without optional metadata and equivalent explicit fields share one prepared response',async t=>{
  let calls=0;const service=new CodecoService(config,{fetch:async()=>{calls++;return [row()];}},memory()),token='OPTIONAL_METADATA_TEST_'.repeat(3);
  const server=createServer(service,token);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
  const post=body=>fetch('http://127.0.0.1:'+server.address().port+'/internal/codeco/responses',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',connection:'close'},body:JSON.stringify(body)});
  const omitted={...request};delete omitted.schema;delete omitted.documentType;
  const first=await post(omitted),second=await post(request);
  assert.equal(first.status,200);assert.equal(second.status,200);assert.equal(first.headers.get('X-Codeco-Request-Key'),second.headers.get('X-Codeco-Request-Key'));
  const body=await first.text();assert.equal(body,await second.text());assert.match(body,/<schema>marsa\.canonicals\.departureConfirmation\.validation:ContainerDepartureConfirmationSchema<\/schema>/);assert.equal(calls,1);
});
test('private cache survives service restart and detects changed configuration or tampered XML',async()=>{
  const directory=await fs.mkdtemp(path.resolve(__dirname,'../../../.qa/codeco-cache-'));
  const cache=new FileCache(directory),service=new CodecoService(config,{fetch:async()=>[row()]},cache);
  const prepared=await service.process(request);
  const restarted=new CodecoService(config,{fetch:async()=>{throw Error('no requery');}},cache);
  assert.equal((await restarted.process(request)).xml,prepared.xml);
  const changed=new CodecoService({...config,requireWeights:false},{fetch:async()=>[]},cache);
  await assert.rejects(changed.process(request),/cached_response_mismatch/);
  const file=path.join(directory,prepared.key+'.json'),value=JSON.parse(await fs.readFile(file,'utf8'));
  value.xml='tampered';await fs.writeFile(file,JSON.stringify(value));
  await assert.rejects(restarted.process(request),/cached_response_mismatch/);
});
test('internal HTTP API authenticates, refuses unrelated requests and never publishes JMS itself',async t=>{
  const records=[],service=new CodecoService(config,{fetch:async()=>[row()]},memory()),token='TEST_ONLY_'.repeat(5);
  const server=createServer(service,token,record=>records.push(record));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const post=(body,secret=token)=>fetch(base+'/internal/codeco/responses',{method:'POST',headers:{authorization:'Bearer '+secret,'content-type':'application/json',connection:'close'},body:JSON.stringify(body)});
  assert.equal((await post(request,'WRONG')).status,401);
  const response=await post(request);assert.equal(response.status,200);assert.equal(response.headers.get('X-Codeco-Movement-Count'),'1');assert.ok((await response.text()).includes('<ContainerDepartureConfirmations>'));
  for(const [change,reason] of [[{clientId:'OTHER'},'client_id_mismatch'],[{terminalId:'OTHER'},'terminal_id_mismatch'],[{messageType:'COARRI'},'message_type_mismatch']]){
    const ignored=await post({...request,...change});assert.equal(ignored.status,204);assert.equal(ignored.headers.get('X-Codeco-Ignore-Reason'),reason);
    assert.ok(records.some(r=>r.event==='request_ignored'&&r.reason===reason));
  }
  const invalid=await post({...request,rangeFrom:'invalid'});assert.equal(invalid.status,422);assert.equal(invalid.headers.get('X-Codeco-Error-Code'),'invalid_date_range');
  assert.ok(records.some(r=>r.event==='response_prepared'&&r.count===1));
  assert.ok(!JSON.stringify(records).includes(token));assert.ok(!JSON.stringify(records).includes('CSQU3054383'));
  const received=records.find(r=>r.event==='request_received');assert.equal(received.clientId,'MSCMAR');assert.equal(received.terminalId,config.terminalId);
  assert.ok(Number.isFinite(Date.parse(received.timestamp)));assert.equal(received.trace,response.headers.get('X-Codeco-Trace-Id'));
  await post({...request,clientId:'bad\nFORGED_EVENT'});assert.equal(records.find(r=>r.event==='request_received'&&r.clientId==='invalid').messageType,'CODECO');
  assert.ok(!JSON.stringify(records).includes('FORGED_EVENT'));
});
test('empty reply policy and missing weights cause a visible failure, without a partial XML response',async()=>{
  const empty=new CodecoService({...config,emptyResponsePolicy:'reject'},{fetch:async()=>[]},memory());
  await assert.rejects(empty.process(request),/empty_response_contract_unconfirmed/);
  const bad=row();bad.metadata={};
  const service=new CodecoService(config,{fetch:async()=>[row(),{...bad,event_id:'2'}]},memory());
  await assert.rejects(service.process(request),/booking_reference_required/);
});
