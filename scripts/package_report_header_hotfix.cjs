'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function main(){
 const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
 const base=JSON.parse(await fs.readFile(path.join(qa,'runtime-autonome-208-20261124-armateur-rapports-v8-stage.json'),'utf8'));
 if(path.relative(qa,base.packageRoot).startsWith('..'))throw Error('Base must be the local verified V8 stage');
 const metadata=JSON.parse(await fs.readFile(path.join(base.packageRoot,'RUNTIME.json'),'utf8'));
 if(metadata.release!=='zps-armateur-rapports-20261124-v8')throw Error('This hotfix targets V8 only');
 const original=new Map(metadata.files.map(file=>[file.path,file.sha256]));
 for(const file of metadata.files){
  if(file.path.includes('..')||file.path.includes('\\')||path.isAbsolute(file.path))throw Error('Invalid inventory path');
  if(hash(await fs.readFile(path.join(base.packageRoot,file.path)))!==file.sha256)throw Error('Changed base '+file.path);
 }
 await require('./generate_sql_report_snapshot.cjs').generate();
 const stage=await fs.mkdtemp(path.join(qa,'correctif-v8-entete-'));
 const fullRoot=path.join(stage,'runtime-verifie','ZENATA-RUNTIME-AUTONOME');
 await fs.cp(base.packageRoot,fullRoot,{recursive:true,errorOnExist:true,force:false});
 for(const [source,target] of [
  ['migration/sqlserver/023_report_snapshot_arrays.sql','migration/sqlserver/023_report_snapshot_arrays.sql'],
  ['migration/sqlserver/deployment/23_CORRIGER_SOURCE_RAPPORTS.sql','SQL/23_CORRIGER_SOURCE_RAPPORTS.sql'],
 ])await fs.copyFile(path.join(root,source),path.join(fullRoot,target));
 const guide=`CORRECTIF LEGER V8 - ENTETE DE PROCEDURE SQL - 24/11/2026

Ce dossier est un correctif a copier SUR le runtime V8 existant, dans le
dossier qui contient DEMARRER-ZENATA.cmd. Il ne se lance pas seul.

1. Fermer le lanceur actuel avec Ctrl+C.
2. Copier TOUT le CONTENU de CORRECTIF-V8-ENTETE dans votre dossier habituel
   de l'application sur208. Accepter les remplacements sans vider ce dossier.
3. Lancer DEMARRER-ZENATA.cmd et attendre les controles et la preparation.

Le correctif reconstruit l'entete fixe ALTER PROCEDURE [api].[app_read]
apres verification du premier parametre SQL. Les parametres, options et
autres operations de la procedure sont conserves, quelle que soit la forme
CREATE/ALTER/PROC ou la presence de crochets dans l'ancien entete.
Les cinq listes du rapport et leurs quantites sont toujours verifiees avant
validation de la transaction. En cas d'erreur, la transaction est annulee.

La recompilation/validation automatique peut se relancer apres copie.
Aucun SQL a coller manuellement. Aucune donnee metier ni aucun compte modifie.
Le Freepool par armateur de la V8 est conserve. Les fichiers .state et la
configuration SQL/SMTP ne sont pas inclus dans ce correctif.

Apres demarrage : Rapports > Apercu Excel, puis Envoyer maintenant.
Le journal logs\\backend-*.log doit indiquer REPORT_SOURCE_CHECK: OK.
Cette verification et l'envoi reel restent a confirmer sur208.
`;
 await fs.writeFile(path.join(fullRoot,'LIRE-CORRECTIF-V8.txt'),guide.replaceAll('\n','\r\n'));
 const files=[];
 async function collect(dir){for(const entry of await fs.readdir(dir,{withFileTypes:true})){
  if(entry.isSymbolicLink())throw Error('Symlink refused');
  const file=path.join(dir,entry.name),relative=path.relative(fullRoot,file).split(path.sep).join('/');
  if(entry.isDirectory())await collect(file);else if(relative!=='RUNTIME.json')files.push({path:relative,sha256:hash(await fs.readFile(file))});
 }}
 await collect(fullRoot);files.sort((a,b)=>a.path.localeCompare(b.path));
 const changed=files.filter(file=>original.get(file.path)!==file.sha256);
 const allowed=new Set(['migration/sqlserver/023_report_snapshot_arrays.sql','SQL/23_CORRIGER_SOURCE_RAPPORTS.sql','LIRE-CORRECTIF-V8.txt']);
 if(changed.length!==allowed.size||changed.some(file=>!allowed.has(file.path)))throw Error('Unexpected patch contents');
 metadata.files=files;metadata.hotfix='report-header-20261124-v1';
 await fs.writeFile(path.join(fullRoot,'RUNTIME.json'),JSON.stringify(metadata,null,2));
 const patchRoot=path.join(stage,'CORRECTIF-V8-ENTETE');
 for(const file of [...changed.map(file=>file.path),'RUNTIME.json']){
  const destination=path.join(patchRoot,file);await fs.mkdir(path.dirname(destination),{recursive:true});
  await fs.copyFile(path.join(fullRoot,file),destination);
 }
 // Reproduce the user's overlay and ensure it becomes precisely the verified patched runtime.
 for(const file of files)if(hash(await fs.readFile(path.join(fullRoot,file.path)))!==file.sha256)throw Error('Patched runtime integrity mismatch');
 const pointer={stage,patchRoot,fullRoot,release:metadata.release,hotfix:metadata.hotfix,patchFiles:changed.length+1,
  archive:path.join(qa,'zenata-correctif-v8-entete-procedure-20261124.zip')};
 await fs.writeFile(path.join(qa,'correctif-v8-entete-stage.json'),JSON.stringify(pointer,null,2));
 console.log(JSON.stringify(pointer));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
