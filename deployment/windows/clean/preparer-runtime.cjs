'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const outputs=['api/Pointage.Api.dll','_interne/tools/setup/Pointage.Setup.dll'];
function manifest(root){
 const value=JSON.parse(fs.readFileSync(path.join(root,'_interne/RUNTIME.json'),'utf8'));
 if(value.layout!=='clean-v1'||value.backend!=='sqlserver'||!Array.isArray(value.files)||value.files.length===0)throw Error('Inventaire du runtime invalide.');
 return value;
}
function safePath(root,name){
 if(typeof name!=='string'||name.includes('\\')||name.split('/').some(s=>!s||s==='.'||s==='..')||path.isAbsolute(name)||name.includes(':'))throw Error('Chemin du paquet invalide.');
 const dest=path.resolve(root,name);if(!dest.startsWith(path.resolve(root)+path.sep))throw Error('Chemin hors du paquet.');
 return dest;
}
function verify(root){
 const m=manifest(root),seen=new Set();
 for(const file of m.files){
  if(seen.has(file.path))throw Error('Inventaire duplique.');seen.add(file.path);
  const dest=safePath(root,file.path);
  if(!fs.statSync(dest).isFile()||hash(fs.readFileSync(dest))!==file.sha256)throw Error('Paquet incomplet ou modifie : '+file.path);
 }
 const web=JSON.parse(fs.readFileSync(path.join(root,'web/release.json'),'utf8'));
 if(web.backend!=='sqlserver'||web.main_sha256!==m.main_sha256||hash(fs.readFileSync(path.join(root,'web/main.dart.js')))!==m.main_sha256)throw Error('Version web SQL differente de l inventaire.');
 return m;
}
function sourceFingerprint(root,m=manifest(root)){
 const sources=m.files.filter(f=>f.path.startsWith('_interne/backend/')||f.path.startsWith('_interne/SQL/')).sort((a,b)=>a.path.localeCompare(b.path));
 if(!sources.length)throw Error('Sources du runtime absentes.');
 return hash(Buffer.from(JSON.stringify(sources.map(f=>{
  const actual=hash(fs.readFileSync(safePath(root,f.path)));if(actual!==f.sha256)throw Error('Source modifiee : '+f.path);
  return {path:f.path,sha256:actual};
 }))));
}
function compiledReady(root){
 try{
  const m=manifest(root),stamp=JSON.parse(fs.readFileSync(path.join(root,'_interne/COMPILE.json'),'utf8'));
  return stamp.release===m.release&&stamp.layout===m.layout&&stamp.source_sha256===sourceFingerprint(root,m)&&
   outputs.every(file=>stamp.files?.some(f=>f.path===file&&f.sha256===hash(fs.readFileSync(path.join(root,file)))));
 }catch{return false;}
}
function stamp(root){
 const m=manifest(root),api=fs.readFileSync(path.join(root,outputs[0])),setup=fs.readFileSync(path.join(root,outputs[1]));
 for(const value of ['sql-json-stream-v2','console-file','api.update_order_deadline','container-reference'])
  if(!api.includes(Buffer.from(value,'utf16le')))throw Error('API compilee incomplete : '+value);
 if(m.manualReceiptWithoutN4&&!api.includes(Buffer.from('api.reference_catalog','utf16le')))throw Error('API compilee incomplete : saisie directe Agent Gate.');
 if(m.opsUsability&&!api.includes(Buffer.from('api.account_delete','utf16le')))throw Error('API compilee incomplete : gestion comptes V14.');
 for(const f of m.files.filter(f=>f.path.startsWith('_interne/SQL/')))
  if(!setup.includes(Buffer.from(path.basename(f.path),'utf16le')))throw Error('Outil SQL compile incomplet : '+path.basename(f.path));
 fs.writeFileSync(path.join(root,'_interne/COMPILE.json'),JSON.stringify({release:m.release,layout:m.layout,source_sha256:sourceFingerprint(root,m),
  compiledAtUtc:new Date().toISOString(),files:outputs.map(file=>({path:file,sha256:hash(fs.readFileSync(path.join(root,file)))}))},null,2));
}
function compile(root,{run=cp.spawnSync,log=console.log}={}){
 const directory=path.join(root,'logs');fs.mkdirSync(directory,{recursive:true});
 const file=path.join(directory,'compilation-'+Date.now()+'-'+process.pid+'.log'),fd=fs.openSync(file,'wx');
 const cwd=path.join(root,'_interne/backend'),env={...process.env,DOTNET_CLI_TELEMETRY_OPTOUT:'1',DOTNET_NOLOGO:'1'};
 const commands=[
  ['build','Pointage.Checks','-c','Release','--no-incremental','--disable-build-servers','--nologo'],
  ['run','--project','Pointage.Checks','-c','Release','--no-build'],
 ];
 for(const [project,dest] of [['Pointage.Api','api'],['Pointage.Setup','_interne/tools/setup']]){
  commands.push(['build',project,'-c','Release','-r','win-x64','--no-self-contained','--no-incremental','--disable-build-servers','--nologo']);
  commands.push(['publish',project,'-c','Release','-r','win-x64','--self-contained','false','--no-build','--nologo','-o',path.join(root,dest)]);
 }
 log('Premier lancement de cette version : compilation et controles locaux.');log('Journal : '+file);
 try{
  for(const args of commands){
   fs.writeSync(fd,'dotnet '+args.join(' ')+'\n');
   const result=run('dotnet.exe',args,{cwd,env,windowsHide:true,stdio:['ignore',fd,fd]});
   if(result.error||result.status!==0)throw Error('Compilation non terminee. Consulter '+file);
  }
 }finally{fs.closeSync(fd);}
 stamp(root);log('COMPILATION REUSSIE. Aucun appel SQL ni import par la compilation.');
}
function prepare(root,{run,log=console.log}={}){
 if(!fs.existsSync(path.join(root,'.state/sqlserver/runtime.secret')))
  throw Error('Configuration existante absente. Apres arret de l ancienne application, copier uniquement son dossier .state et api/appsettings.Local.json ici, avec le meme compte Windows.');
 verify(root);
 if(!compiledReady(root))compile(root,{run,log});
 else log('Runtime deja compile et controle pour cette version.');
}
module.exports={verify,sourceFingerprint,compiledReady,stamp,compile,prepare,outputs};
if(require.main===module){
 try{
  const root=path.resolve(__dirname,'..');
  if(process.argv[2]==='--verify'){verify(root);console.log('Paquet allege et dependances verifies. Aucun lancement ni acces SQL.');}
  else if(process.argv[2]==='--prepare'){
   if(process.platform!=='win32')throw Error('Lancer sur le serveur Windows208.');prepare(root);
  }else throw Error('Utiliser DEMARRER-ZENATA.cmd.');
 }catch(error){console.error(error.message);process.exitCode=1;}
}
