'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const outputs=['api/Pointage.Api.dll','tools/setup/Pointage.Setup.dll','tools/migration/Pointage.Migration.dll'];
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function sourceFingerprint(root){
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'RUNTIME.json'),'utf8'));
 const entries=manifest.files.filter(file=>file.path.startsWith('backend/')||/^migration\/sqlserver\/[^/]+\.sql$/.test(file.path)).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 if(entries.length===0)throw Error('Runtime source inventory missing');
 return hash(Buffer.from(JSON.stringify(entries.map(entry=>{
  if(entry.path.includes('..')||entry.path.includes('\\')||path.isAbsolute(entry.path))throw Error('Invalid runtime source path');
  const actual=hash(fs.readFileSync(path.join(root,entry.path)));
  if(typeof entry.sha256!=='string'||entry.sha256!==actual)throw Error('Paquet incomplet ou source differente du manifeste : '+entry.path);
  return {path:entry.path,sha256:actual};
 }))));
}
function compiledReady(root){
 try{
  const stamp=JSON.parse(fs.readFileSync(path.join(root,'RUNTIME-COMPILE.json'),'utf8'));
  const release=JSON.parse(fs.readFileSync(path.join(root,'web/release.json'),'utf8'));
  return stamp.compile_strategy==='non-incremental-v1'&&stamp.release===release.release&&stamp.main_sha256===release.main_sha256
   &&hash(fs.readFileSync(path.join(root,'web/main.dart.js')))===release.main_sha256
   &&stamp.source_sha256===sourceFingerprint(root)
   &&outputs.every(file=>stamp.files?.some(entry=>entry.path===file&&entry.sha256===hash(fs.readFileSync(path.join(root,file)))));
 }catch{return false;}
}
module.exports={sourceFingerprint,compiledReady};
if(require.main===module){
 if(process.argv[2]==='--verify-sources'){
  try{sourceFingerprint(__dirname);process.exitCode=0;}catch(error){console.error(error.message);process.exitCode=1;}
 }else process.exitCode=compiledReady(__dirname)?0:1;
}
