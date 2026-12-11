'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),http=require('node:http');
const helper=require('../deployment/windows/clean/preparer-runtime.cjs');
const {relocateSetup,relocateNodeHost,relocateChecks,activeSql}=require('../scripts/package_clean_runtime.cjs');
const qa=path.resolve(__dirname,'../.qa'),info=JSON.parse(fs.readFileSync(path.join(qa,process.env.POINTAGE_CLEAN_STAGE||'runtime-v12-propre-stage.json'),'utf8'));
const packageRoot=info.packageRoot,hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const request=url=>new Promise((resolve,reject)=>http.get(url,res=>{let body='';res.on('data',b=>body+=b);res.on('end',()=>resolve({status:res.statusCode,body}));}).on('error',reject));
function fixture(t){
 const root=fs.mkdtempSync(path.join(qa,'runtime-clean-test-'));
 t.after(()=>{const resolved=fs.realpathSync(root);if(path.dirname(resolved)!==fs.realpathSync(qa)||!path.basename(resolved).startsWith('runtime-clean-test-'))throw Error('Fixture cleanup escaped QA');fs.rmSync(resolved,{recursive:true,force:true});});
 function add(name,b){const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,b);}
 add('web/main.dart.js','synthetic web fixture');const main=hash(fs.readFileSync(path.join(root,'web/main.dart.js')));
 add('web/release.json',JSON.stringify({backend:'sqlserver',main_sha256:main}));
 add('_interne/backend/Fake.cs','synthetic backend fixture');add('_interne/SQL/26_POLICY.sql','synthetic SQL fixture');
 const files=['web/main.dart.js','web/release.json','_interne/backend/Fake.cs','_interne/SQL/26_POLICY.sql'].map(name=>({path:name,sha256:hash(fs.readFileSync(path.join(root,name)))}));
 add('_interne/RUNTIME.json',JSON.stringify({layout:'clean-v1',release:'fixture',backend:'sqlserver',main_sha256:main,files}));
 return {root,add};
}
test('only the main launcher and a single guide remain at root; legacy tools and PG dependencies are absent',()=>{
 assert.deepEqual(fs.readdirSync(packageRoot).sort(),['DEMARRER-ZENATA.cmd','EDI','LIRE-MOI.txt','_interne','web'].sort());
 const m=helper.verify(packageRoot);
 assert.deepEqual(fs.readdirSync(path.join(packageRoot,'EDI')).sort(),(m.jmsBundled?['DEMARRER-CODECO.cmd','DEMARRER-PASSERELLE-JMS.cmd','JMS']:['DEMARRER-CODECO.cmd']).sort());
 assert.ok(m.files.length<150);
 assert.ok(!m.files.some(f=>/(^|\/)(SOURCE|TESTS-FICTIFS|node_modules|Pointage\.Migration)(\/|$)|IMPORTER|EXPORTER|CORRECTIF/.test(f.path)));
 assert.ok(activeSql.every(name=>m.files.some(f=>f.path==='_interne/SQL/'+name)));
 assert.ok(!m.files.some(f=>/15_APPLICATION|16_AUTORISER|19_REACTIVER/.test(f.path)));
});
test('relocated C# hosts keep app/state root while resolving Node and active SQL internally',()=>{
 const original=path.join(qa,'runtime-ops-v12-kaoyNq/ZENATA-RUNTIME-AUTONOME/backend');
 const setup=relocateSetup(fs.readFileSync(path.join(original,'Pointage.Setup/Program.cs'),'utf8'));
 assert.ok(setup.includes('Path.Combine(root,".state/sqlserver/runtime.secret")'));
 assert.ok(setup.includes('Path.Combine(root,"api/appsettings.Local.json")'));
 assert.ok(setup.includes('Path.Combine(root,"_interne","SQL",name)'));
 assert.ok(setup.includes('Path.Combine(root,"_interne/codeco/server.cjs")'));
 const host=relocateNodeHost(fs.readFileSync(path.join(original,'Pointage.Api/NodeRuntimeService.cs'),'utf8'));
 assert.ok(host.includes('Path.Combine(root,"_interne","http-runtime.cjs")'));assert.ok(host.includes('WorkingDirectory=root'));
 const checks=relocateChecks(fs.readFileSync(path.join(original,'Pointage.Checks/Program.cs'),'utf8'));
 assert.ok(!checks.includes('migration/sqlserver'));assert.ok(checks.includes('Path.Combine(root.FullName, "SQL")'));
 assert.throws(()=>relocateSetup('unknown source'),/Layout source changed/);
});
test('application, SQL report source, native SMTP and CODECO load without PostgreSQL/node_modules',()=>{
 const root=path.join(packageRoot,'_interne');
 assert.equal(typeof require(path.join(root,'http-runtime.cjs')).createServer,'function');
 assert.equal(typeof require(path.join(root,'reports/feature.cjs')).createReports,'function');
 assert.equal(typeof require(path.join(root,'codeco/server.cjs')).createServer,'function');
 const source=new (require(path.join(root,'codeco/sql-source.cjs')).SqlCodecoSource)({key:'x'.repeat(43)});assert.equal(source.configured,true);
 const mailer=require(path.join(root,'reports/dotnet-mailer.cjs')).createDotnetMailer({key:'x'.repeat(43)});assert.equal(mailer.available,true);assert.equal(mailer.transport,'dotnet');
 const beforeBackend=process.env.POINTAGE_BACKEND,beforeKey=process.env.POINTAGE_INTEGRATION_KEY;
 try{process.env.POINTAGE_BACKEND='sqlserver';process.env.POINTAGE_INTEGRATION_KEY='x'.repeat(43);
  const selected=require(path.join(root,'reports/mailer.cjs')).createMailer();assert.equal(selected.transport,'dotnet');assert.equal(selected.available,true);
 }finally{if(beforeBackend===undefined)delete process.env.POINTAGE_BACKEND;else process.env.POINTAGE_BACKEND=beforeBackend;
  if(beforeKey===undefined)delete process.env.POINTAGE_INTEGRATION_KEY;else process.env.POINTAGE_INTEGRATION_KEY=beforeKey;}
});
test('the clean web host serves the selected release and never exposes private/internal paths',async t=>{
 const server=require(path.join(packageRoot,'_interne/http-runtime.cjs')).createServer(path.join(packageRoot,'web'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const result=await request(base+'/release.json');assert.equal(result.status,200);assert.equal(JSON.parse(result.body).release,info.release);
 assert.equal((await request(base+'/_interne/RUNTIME.json')).status,404);assert.equal((await request(base+'/.state/sqlserver/runtime.secret')).status,403);
});
test('verification never opens protected state and missing configuration never starts a compilation',t=>{
 const {root,add}=fixture(t);let calls=0;
 assert.throws(()=>helper.prepare(root,{run:()=>{calls++;},log:()=>{}}),/Configuration existante absente/);assert.equal(calls,0);
 add('.state/sqlserver/runtime.secret','synthetic-encrypted-fixture');const read=fs.readFileSync;
 try{fs.readFileSync=function(file,...args){if(String(file).endsWith('runtime.secret'))throw Error('Secret must not be read');return read.call(this,file,...args);};helper.verify(root);}finally{fs.readFileSync=read;}
});
test('the minimal build publishes only API/setup and reuses a stamp only until a source/output changes',t=>{
 const {root,add}=fixture(t),commands=[];
 const run=(exe,args)=>{commands.push(args);assert.equal(exe,'dotnet.exe');
  if(args[0]==='publish'){
   if(args[1]==='Pointage.Api')add('api/Pointage.Api.dll',Buffer.from('sql-json-stream-v2 console-file api.update_order_deadline container-reference','utf16le'));
   else add('_interne/tools/setup/Pointage.Setup.dll',Buffer.from('26_POLICY.sql','utf16le'));
  }return {status:0};
 };
 helper.verify(root);helper.compile(root,{run,log:()=>{}});assert.equal(commands.length,6);assert.equal(helper.compiledReady(root),true);
 assert.ok(!commands.flat().some(a=>String(a).includes('Migration')||String(a).includes('--import')));
 add('api/Pointage.Api.dll','different assembly');assert.equal(helper.compiledReady(root),false);
});
test('build failure creates no success stamp and immutable-payload tampering is refused',t=>{
 const {root,add}=fixture(t);assert.throws(()=>helper.compile(root,{run:()=>({status:1}),log:()=>{}}),/Compilation non terminee/);
 assert.equal(fs.existsSync(path.join(root,'_interne/COMPILE.json')),false);
 add('web/main.dart.js','different payload');assert.throws(()=>helper.verify(root),/Paquet incomplet ou modifie/);
});
test('CODECO probe identifies a running HTTP API before any new token prompt',async t=>{
 const server=http.createServer((req,res)=>res.writeHead(200,{'Content-Type':'application/json'}).end('{"service":"pointage-codeco"}'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 assert.equal(await require('../deployment/windows/clean/codeco-probe.cjs').probe({port:server.address().port}),'alive');
});

test('a Gate release refuses stale compiled APIs lacking its authenticated catalogue endpoint',t=>{
 const {root,add}=fixture(t),manifest=JSON.parse(fs.readFileSync(path.join(root,'_interne/RUNTIME.json'),'utf8'));
 manifest.manualReceiptWithoutN4=true;add('_interne/RUNTIME.json',JSON.stringify(manifest));
 add('api/Pointage.Api.dll',Buffer.from('sql-json-stream-v2 console-file api.update_order_deadline container-reference','utf16le'));
 add('_interne/tools/setup/Pointage.Setup.dll',Buffer.from('26_POLICY.sql','utf16le'));
 assert.throws(()=>helper.stamp(root),/saisie directe Agent Gate/);
 assert.equal(fs.existsSync(path.join(root,'_interne/COMPILE.json')),false);
 add('api/Pointage.Api.dll',Buffer.from('sql-json-stream-v2 console-file api.update_order_deadline container-reference api.reference_catalog','utf16le'));
 helper.stamp(root);assert.equal(helper.compiledReady(root),true);
});

test('a Gate package includes the new SQL/API while retaining the minimal existing screen layout',()=>{
 const m=helper.verify(packageRoot);if(!m.manualReceiptWithoutN4)return;
 assert.ok(fs.readFileSync(path.join(packageRoot,'DEMARRER-ZENATA.cmd'),'utf8').includes('echo ZENATA - Version'+(m.opsUsability?'14':'13')));
 assert.equal(m.newUiSections,false);assert.equal(m.inlineReferences,true);
 assert.ok(m.activeSql.includes('27_AGENT_GATE_SAISIE_DIRECTE.sql'));
 const setup=fs.readFileSync(path.join(packageRoot,'_interne/backend/Pointage.Setup/Program.cs'),'utf8');
 assert.ok(setup.includes('27_AGENT_GATE_SAISIE_DIRECTE.sql'));
 assert.ok(setup.includes('Path.Combine(root,"_interne","SQL",name)'));
 const endpoint=fs.readFileSync(path.join(packageRoot,'_interne/backend/Pointage.Api/ReferenceEndpoints.cs'),'utf8');
 assert.ok(endpoint.includes('api.reference_catalog'));assert.ok(!endpoint.includes('MapPost'));
 const ddl=fs.readFileSync(path.join(packageRoot,'_interne/SQL/27_AGENT_GATE_SAISIE_DIRECTE.sql'),'utf8');
 assert.ok(ddl.includes('GATE_REFERENCES_V13'));assert.ok(ddl.includes('PROFIL_AGENT_GATE'));
 assert.ok(!ddl.includes('THROW 51211'));assert.ok(ddl.includes('THROW 51213'));
 assert.equal(fs.existsSync(path.join(packageRoot,'.state')),false);
});

test('V14 cannot reuse a compiled API without account deletion or omit SQL28 from its upgrade',t=>{
 const {root,add}=fixture(t),m=JSON.parse(fs.readFileSync(path.join(root,'_interne/RUNTIME.json'),'utf8'));
 m.opsUsability=true;add('_interne/RUNTIME.json',JSON.stringify(m));
 add('api/Pointage.Api.dll',Buffer.from('sql-json-stream-v2 console-file api.update_order_deadline container-reference','utf16le'));
 add('_interne/tools/setup/Pointage.Setup.dll',Buffer.from('26_POLICY.sql','utf16le'));
 assert.throws(()=>helper.stamp(root),/gestion comptes V14/);
 add('api/Pointage.Api.dll',Buffer.from('sql-json-stream-v2 console-file api.update_order_deadline container-reference api.account_delete','utf16le'));
 helper.stamp(root);assert.equal(helper.compiledReady(root),true);
 const actual=helper.verify(packageRoot);if(!actual.opsUsability)return;
 assert.ok(actual.activeSql.includes('28_AJUSTEMENTS_OPS.sql'));
 const setup=fs.readFileSync(path.join(packageRoot,'_interne/backend/Pointage.Setup/Program.cs'),'utf8');assert.ok(setup.includes('28_AJUSTEMENTS_OPS.sql'));
 const endpoints=fs.readFileSync(path.join(packageRoot,'_interne/backend/Pointage.Api/AccountEndpoints.cs'),'utf8');assert.ok(endpoints.includes('api.account_delete'));
});
