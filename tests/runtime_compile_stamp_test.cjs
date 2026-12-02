'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {sourceFingerprint,compiledReady}=require('../deployment/windows/verifier-compilation-autonome.cjs');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function fixture(t){
 const parent=fs.realpathSync(path.join(__dirname,'../.qa'));
 const root=fs.mkdtempSync(path.join(parent,'compile-stamp-test-'));
 const files={'backend/fixture.cs':'source','migration/sqlserver/fixture.sql':'SELECT 1;',
  'api/Pointage.Api.dll':'synthetic-api','tools/setup/Pointage.Setup.dll':'synthetic-setup','tools/migration/Pointage.Migration.dll':'synthetic-migration','web/main.dart.js':'synthetic-web'};
 for(const [file,value] of Object.entries(files)){const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,value);}
 fs.writeFileSync(path.join(root,'RUNTIME.json'),JSON.stringify({files:Object.keys(files).filter(p=>p.startsWith('backend/')||p.startsWith('migration/')).map(p=>({path:p,sha256:hash(files[p])}))}));
 const release={release:'fixture-version',main_sha256:hash(files['web/main.dart.js'])};
 fs.writeFileSync(path.join(root,'web/release.json'),JSON.stringify(release));
 const stamp={...release,compile_strategy:'non-incremental-v1',source_sha256:sourceFingerprint(root),files:Object.entries(files).filter(([file])=>file.endsWith('.dll')).map(([file,value])=>({path:file,sha256:hash(value)}))};
 fs.writeFileSync(path.join(root,'RUNTIME-COMPILE.json'),JSON.stringify(stamp));
 t.after(()=>{const resolved=fs.realpathSync(root);if(path.dirname(resolved)!==parent||!path.basename(resolved).startsWith('compile-stamp-test-'))throw Error('Unsafe test cleanup');fs.rmSync(resolved,{recursive:true,force:true});});
 return root;
}
test('unchanged compiled runtime is reused',t=>assert.equal(compiledReady(fixture(t)),true));
for(const file of ['backend/fixture.cs','migration/sqlserver/fixture.sql','web/main.dart.js','api/Pointage.Api.dll'])
 test('changed '+file+' forces validation/recompile',t=>{const root=fixture(t);fs.appendFileSync(path.join(root,file),'changed');assert.equal(compiledReady(root),false);});
test('new web release cannot run with the old backend stamp',t=>{const root=fixture(t);fs.writeFileSync(path.join(root,'web/release.json'),JSON.stringify({release:'next',main_sha256:'next'}));assert.equal(compiledReady(root),false);});
test('old incremental stamp cannot attest a clean rebuild',t=>{const root=fixture(t),file=path.join(root,'RUNTIME-COMPILE.json'),stamp=JSON.parse(fs.readFileSync(file,'utf8'));delete stamp.compile_strategy;fs.writeFileSync(file,JSON.stringify(stamp));assert.equal(compiledReady(root),false);});
test('mixed package cannot validate sources against a different manifest',t=>{const root=fixture(t);fs.writeFileSync(path.join(root,'backend/fixture.cs'),'old source from another package');assert.throws(()=>sourceFingerprint(root),/Paquet incomplet/);});
test('new valid sources with old timestamps still force recompilation',t=>{const root=fixture(t),file=path.join(root,'backend/fixture.cs'),source='new source with older timestamp';fs.writeFileSync(file,source);fs.utimesSync(file,new Date('2000-01-01'),new Date('2000-01-01'));const manifest=JSON.parse(fs.readFileSync(path.join(root,'RUNTIME.json'),'utf8'));manifest.files.find(entry=>entry.path==='backend/fixture.cs').sha256=hash(source);fs.writeFileSync(path.join(root,'RUNTIME.json'),JSON.stringify(manifest));assert.equal(compiledReady(root),false);});
