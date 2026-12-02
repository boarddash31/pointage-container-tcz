'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {directWebProcess,decide}=require('../deployment/windows/reparer-demarrage.cjs');
const root='C:\\Users\\Administrateur\\Desktop\\ZENATA RUNTIME';
const web=()=>({port:9091,pid:2468,created:'2026-11-24T15:00:00.0000000Z',executablePath:root+'\\node.exe',commandLine:`"${root}\\node.exe" "${root}\\http-runtime.cjs"`});
test('only a direct web process of the exact folder is eligible for orphan recovery',()=>{
 assert.equal(directWebProcess(web(),root),true);assert.equal(decide([web()],root,false).action,'stop_orphan');
 for(const bad of [{...web(),executablePath:'C:\\other\\node.exe'},{...web(),commandLine:web().commandLine+' --eval anything'},
 {...web(),commandLine:`"${root}\\node.exe" "C:\\other\\http-runtime.cjs"`},{...web(),commandLine:`"${root}\\node.exe" --eval "${root}\\http-runtime.cjs"`},
 {...web(),created:''},{...web(),commandLine:null}]){
  assert.equal(directWebProcess(bad,root),false);assert.equal(decide([bad],root,false).action,'refuse');
 }
});
test('active API, another owner, and ambiguous listeners never get killed',()=>{
 assert.equal(decide([web()],root,true).action,'already_running');
 assert.equal(decide([web(),{port:19091,pid:3333}],root,false).action,'refuse');
 assert.equal(decide([web(),{...web(),pid:3333}],root,false).action,'refuse');
 assert.equal(decide([],root,false).action,'start');
 assert.equal(decide([web(),{...web()}],root,false).action,'stop_orphan');
});
test('Windows recovery verifies process identity and frees only its isolated test listener',{skip:process.platform!=='win32',timeout:60000},async t=>{
 const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),http=require('node:http');
 const {queryScript,stopScript,powershell}=require('../deployment/windows/reparer-demarrage.cjs');
 const qa=path.resolve(__dirname,'../.qa'),directory=fs.mkdtempSync(path.join(qa,'runtime-recovery-fixture-'));
 const executable=path.join(directory,'node.exe'),script=path.join(directory,'http-runtime.cjs');
 fs.linkSync(process.execPath,executable);
 fs.writeFileSync(script,"require('node:http').createServer((q,s)=>s.end('fixture')).listen(0,'127.0.0.1',function(){console.log(this.address().port);});");
 const child=cp.spawn(executable,[script],{windowsHide:true,stdio:['ignore','pipe','pipe']});
 const exited=new Promise(resolve=>child.once('exit',resolve));
 let closed=false;const api=http.createServer((q,s)=>s.end('fixture'));
 t.after(async()=>{if(child.exitCode===null&&!child.killed)child.kill();await exited;if(!closed)await new Promise(resolve=>api.close(resolve));
  if(path.dirname(directory)!==qa||!path.basename(directory).startsWith('runtime-recovery-fixture-'))throw Error('Unexpected fixture cleanup target');fs.rmSync(directory,{recursive:true,force:true});});
 const webPort=await new Promise((resolve,reject)=>{let text='';child.stdout.on('data',chunk=>{text+=chunk;if(text.includes('\n'))resolve(Number(text.trim()));});child.once('error',reject);});
 await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));const apiPort=api.address().port;
 const mapPorts=value=>value.replace(/\b19091\b/g,String(apiPort)).replace(/\b9091\b/g,String(webPort));
 const query=()=>JSON.parse(powershell(mapPorts(queryScript))).map(row=>({...row,port:row.port===webPort?9091:row.port===apiPort?19091:row.port}));
 assert.equal(decide(query(),directory,false).action,'refuse');
 await new Promise(resolve=>api.close(resolve));closed=true;
 const candidate=decide(query(),directory,false);assert.equal(candidate.action,'stop_orphan');assert.equal(candidate.process.pid,child.pid);
 const p=candidate.process,env={ZENATA_REPAIR_PID:String(p.pid),ZENATA_REPAIR_CREATED:p.created,ZENATA_REPAIR_COMMAND:p.commandLine,ZENATA_REPAIR_EXE:p.executablePath};
 assert.throws(()=>powershell(mapPorts(stopScript),{...env,ZENATA_REPAIR_CREATED:'wrong-identity'}));
 assert.equal((await fetch('http://127.0.0.1:'+webPort)).status,200);
 powershell(mapPorts(stopScript),env);await exited;
 assert.equal(query().length,0);
});
