'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {prepare}=require('./preparer-codeco-postman.cjs');
const template=JSON.parse(fs.readFileSync(path.join(__dirname,'../../integrations/codeco/config.postman-ZPS.json'),'utf8'));
const qa=path.resolve(__dirname,'../../.qa');
function fixture(t){
 const root=fs.mkdtempSync(path.join(qa,'codeco-preflight-'));
 t.after(()=>{const resolved=path.resolve(root);if(path.dirname(resolved)!==qa||!path.basename(resolved).startsWith('codeco-preflight-'))throw Error('Unsafe temp path');fs.rmSync(resolved,{recursive:true,force:true});});
 for(const file of ['.state/sqlserver/runtime.secret','tools/setup/Pointage.Setup.dll','codeco/server.cjs']){fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});fs.writeFileSync(path.join(root,file),'synthetic fixture only');}
 fs.copyFileSync(path.join(__dirname,'../../integrations/codeco/core.cjs'),path.join(root,'codeco/core.cjs'));
 fs.writeFileSync(path.join(root,'CODECO-CONFIG-TEST-ZPS.json'),JSON.stringify(template));
 return root;
}
test('absent protected configuration identifies the exact path and creates nothing',t=>{
 const root=fixture(t),messages=[];fs.unlinkSync(path.join(root,'.state/sqlserver/runtime.secret'));
 assert.equal(prepare(root,{log:line=>messages.push(line)}),false);
 assert.ok(messages.some(m=>m.includes(path.join(root,'.state/sqlserver/runtime.secret'))));
 assert.equal(fs.existsSync(path.join(root,'.state/codeco/config.json')),false);
});
test('missing config is installed for ZPS without reading or changing the SQL secret',t=>{
 const root=fixture(t),secret=path.join(root,'.state/sqlserver/runtime.secret'),before=fs.readFileSync(secret),read=fs.readFileSync;
 try{fs.readFileSync=function(file,...args){if(path.resolve(String(file))===secret)throw Error('Secret must not be read');return read.call(this,file,...args);};assert.equal(prepare(root,{log:()=>{}}),true);}finally{fs.readFileSync=read;}
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root,'.state/codeco/config.json'),'utf8')),template);
 assert.deepEqual(fs.readFileSync(secret),before);
});
test('existing valid configuration is retained byte for byte',t=>{
 const root=fixture(t),config=path.join(root,'.state/codeco/config.json');fs.mkdirSync(path.dirname(config),{recursive:true});
 const text=JSON.stringify({...template,requestTimeZone:'UTC',movementTimeZone:'UTC'},null,4);fs.writeFileSync(config,text);
 assert.equal(prepare(root,{log:()=>{}}),true);assert.equal(fs.readFileSync(config,'utf8'),text);
});
test('invalid JSON is preserved and its contents never appear in the diagnostic',t=>{
 const root=fixture(t),config=path.join(root,'.state/codeco/config.json'),messages=[];fs.mkdirSync(path.dirname(config),{recursive:true});
 const text='NOT_JSON_DO_NOT_LOG_PRIVATE_VALUE';fs.writeFileSync(config,text);
 assert.equal(prepare(root,{log:m=>messages.push(m)}),false);assert.ok(!messages.join(' ').includes(text));assert.equal(fs.readFileSync(config,'utf8'),text);
});
test('double extension is repaired by a non-destructive validated copy',t=>{
 const root=fixture(t),config=path.join(root,'.state/codeco/config.json');fs.mkdirSync(path.dirname(config),{recursive:true});fs.writeFileSync(config+'.json',JSON.stringify(template));
 assert.equal(prepare(root,{log:()=>{}}),true);assert.deepEqual(JSON.parse(fs.readFileSync(config,'utf8')),template);assert.ok(fs.existsSync(config+'.json'));
});
