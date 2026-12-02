'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const activeSql=['17_INITIALISER_ARMATEURS_DBEAVER.sql','18_AJUSTEMENTS_OPS_DBEAVER.sql','20_RAPPORTS_RESTITUTION_AUTOMATIQUE.sql',
 '21_INITIALISER_REGLES_FREEPOOL.sql','23_CORRIGER_SOURCE_RAPPORTS.sql','24_CONTROLER_RESTITUTION_NAVIS.sql',
 '25_CONTROLER_ORDRES_ISO_ECHEANCE.sql','26_POLITIQUE_ORDRES_OPS.sql'];
function replace(text,before,after,count){
 const occurrences=text.split(before).length-1;if(occurrences!==count)throw Error('Layout source changed: '+before+' ('+occurrences+')');
 return text.split(before).join(after);
}
function relocateSetup(text){
 text=replace(text,'Path.Combine(root,"node.exe")','Path.Combine(root,"_interne","node.exe")',3);
 text=replace(text,'Path.Combine(root,"SQL/17_INITIALISER_ARMATEURS_DBEAVER.sql")','Path.Combine(root,"_interne/SQL/17_INITIALISER_ARMATEURS_DBEAVER.sql")',1);
 text=replace(text,'Path.Combine(root,"SQL",name)','Path.Combine(root,"_interne","SQL",name)',1);
 return replace(text,'Path.Combine(root,"codeco/server.cjs")','Path.Combine(root,"_interne/codeco/server.cjs")',1);
}
function relocateNodeHost(text){
 text=replace(text,'Path.Combine(root,"node.exe")','Path.Combine(root,"_interne","node.exe")',1);
 return replace(text,'Path.Combine(root,"http-runtime.cjs")','Path.Combine(root,"_interne","http-runtime.cjs")',1);
}
function relocateChecks(text){return replace(text,'"migration/sqlserver"','"SQL"',2);}
function relocateWebHost(text){
 if(!text.includes('path=require(\'node:path\')'))throw Error('Unexpected web host source');
 const header="const runtimeRoot=path.resolve(__dirname,'..');\n";
 // Imports stay relative to _interne; only app data/web/logs use the application root.
 const index=text.indexOf("const crypto=require('node:crypto');");
 if(index<0)throw Error('Unexpected web host imports');
 return text.slice(0,index)+header+text.slice(index).replaceAll('__dirname','runtimeRoot');
}
async function main(){
 const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
 const info=JSON.parse((await fs.readFile(path.join(qa,'runtime-ops-v12-stage.json'),'utf8')).replace(/^\uFEFF/,''));
 const base=await fs.realpath(info.packageRoot);
 if(path.relative(await fs.realpath(qa),base).startsWith('..'))throw Error('QA base required');
 const metadata=JSON.parse(await fs.readFile(path.join(base,'RUNTIME.json'),'utf8'));
 if(metadata.release!=='zps-politique-ops-20261127-v12')throw Error('Verified V12 required');
 for(const f of metadata.files){if(f.path.includes('..')||f.path.includes('\\')||path.isAbsolute(f.path))throw Error('Invalid base path');
  if(hash(await fs.readFile(path.join(base,f.path)))!==f.sha256)throw Error('V12 base changed: '+f.path);}
 const stage=await fs.mkdtemp(path.join(qa,'runtime-v12-propre-')),packageRoot=path.join(stage,'ZENATA');
 await fs.mkdir(packageRoot);
 const add=async(name,b)=>{await fs.mkdir(path.dirname(path.join(packageRoot,name)),{recursive:true});await fs.writeFile(path.join(packageRoot,name),b);};
 const copy=async(from,to)=>add(to,await fs.readFile(path.join(base,from)));
 await fs.cp(path.join(base,'web'),path.join(packageRoot,'web'),{recursive:true});
 for(const folder of ['reports','codeco'])await fs.cp(path.join(base,folder),path.join(packageRoot,'_interne',folder),{recursive:true});
 await copy('node.exe','_interne/node.exe');await copy('NODE-LICENSE.txt','_interne/NOTICE-NODE.txt');
 await copy('runtime-logs.cjs','_interne/runtime-logs.cjs');await copy('sql-api-proxy.cjs','_interne/sql-api-proxy.cjs');
 await add('_interne/http-runtime.cjs',relocateWebHost(await fs.readFile(path.join(base,'http-runtime.cjs'),'utf8')));
 await copy('backend/global.json','_interne/backend/global.json');
 for(const name of ['Pointage.Api','Pointage.Setup','Pointage.Checks']){
  const source=path.join(base,'backend',name);for(const entry of await fs.readdir(source,{withFileTypes:true})){
   if(!entry.isFile()||!(/\.(cs|csproj)$/.test(entry.name)||entry.name==='appsettings.json'))throw Error('Unexpected backend file');
   let bytes=await fs.readFile(path.join(source,entry.name));
   if(name==='Pointage.Api'&&entry.name==='NodeRuntimeService.cs')bytes=Buffer.from(relocateNodeHost(bytes.toString('utf8')));
   if(name==='Pointage.Setup'&&entry.name==='Program.cs')bytes=Buffer.from(relocateSetup(bytes.toString('utf8')));
   if(name==='Pointage.Checks'&&entry.name==='Program.cs')bytes=Buffer.from(relocateChecks(bytes.toString('utf8')));
   await add('_interne/backend/'+name+'/'+entry.name,bytes);
  }
 }
 for(const file of activeSql)await copy('SQL/'+file,'_interne/SQL/'+file);
 const helperRoot=path.join(root,'deployment/windows/clean');
 for(const [from,to] of [['DEMARRER-ZENATA.cmd','DEMARRER-ZENATA.cmd'],['DEMARRER-CODECO.cmd','EDI/DEMARRER-CODECO.cmd'],
  ['preparer-runtime.cjs','_interne/preparer-runtime.cjs'],['codeco-probe.cjs','_interne/codeco-probe.cjs']]){
  let b=await fs.readFile(path.join(helperRoot,from));if(from.endsWith('.cmd'))b=Buffer.from(b.toString('utf8').replace(/\r?\n/g,'\r\n'));await add(to,b);
 }
 const guide=`ZENATA - VERSION12 - DOSSIER ALLEGE - 27/11/2026

POUR L'INSTALLATION208 EXISTANTE
Le seul lanceur a utiliser au quotidien : DEMARRER-ZENATA.cmd.
Application : http://172.17.18.208:9091/
Les composants techniques utiles sont dans _interne. Les journaux vont dans logs.
Les anciennes notices, correctifs manuels, import/export, tests de migration,
pilotes PostgreSQL et lanceurs de configuration historiques ne sont pas inclus.
Les mises a jour SQL encore necessaires restent internes et automatiques.

INSTALLATION DANS UN NOUVEAU DOSSIER
1. Arreter l'application actuelle, l'API HTTP CODECO et la passerelle JMS.
   Garder l'ancien dossier comme sauvegarde et conserver une sauvegarde SQL.
2. Extraire le nouveau dossier ZENATA, par exemple C:\\ZENATA.
3. Depuis l'ancien dossier, copier UNIQUEMENT :
   - le dossier .state complet vers C:\\ZENATA\\.state ;
   - api\\appsettings.Local.json vers C:\\ZENATA\\api\\appsettings.Local.json.
   Creer le dossier api si necessaire. Aucune nouvelle saisie de mot de passe SQL.
   Faire la copie apres arret : .state contient aussi la programmation des rapports.
   Utiliser le meme compte Windows sur208 (configuration chiffree par Windows).
4. Double-cliquer DEMARRER-ZENATA.cmd. Le premier lancement compile et controle
   la V12 avec le SDK .NET10 deja present sur208, puis applique les mises a jour.
   Les demarrages suivants reutilisent la compilation. Garder la console ouverte.
5. Ouvrir l'adresse de l'application et faire Ctrl+F5.

EDI / CODECO
Le lanceur HTTP utile est dans EDI\\DEMARRER-CODECO.cmd.
Le lancer une fois Zenata actif, puis saisir le jeton HTTP existant.
Si l'API est deja active sur8794, le lanceur le signale avant de demander un jeton.
La passerelle JMS et le batch Navis restent dans leurs dossiers actuels.
Le terminalZPS, les topics et les identifiants ne changent pas.

FONCTIONS V12
ERO : Date de restitution limite. EDO : Date d'enlevement.
Dates modifiables transitoirement par les agents entree/sortie, avec historique.
Quantites restantes utilisables ; identites des articles utilises protegees.
Catalogue OPS13 ISO, erreurs precises et controle des informations N4.
Les formats55G1/L5G1 sont groupes comme40 pieds/2EVP dans les rapports a partir
du27/11/2026 ; leur longueur physique N4 est conservee pour le controle.
Les rapports automatiques et les exports Freepool utilisent les memes regles.
Le delai24h reste suspendu. Le bon de decharge alimente directement le stock.

En cas d'echec : conserver le message et le journal indique dans logs.
La compilation .NET et les essais SQL natifs restent a effectuer sur208.
Ce dossier ne contient aucune donnee metier, configuration privee ou mot de passe.
`;
 await add('LIRE-MOI.txt',guide.replaceAll('\n','\r\n'));
 const files=[];
 async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){
  if(e.isSymbolicLink())throw Error('Symlink refused');const p=path.join(dir,e.name),name=path.relative(packageRoot,p).split(path.sep).join('/');
  if(e.isDirectory())await walk(p);else files.push({path:name,sha256:hash(await fs.readFile(p))});
 }}await walk(packageRoot);
 if(files.some(f=>/(^|\/)(\.state|\.env[^/]*|node_modules|SOURCE|TESTS-FICTIFS|migration)(\/|$)|appsettings\.(Local|Production)\.json$|\.secret$|\.bak$/i.test(f.path)))throw Error('Unexpected legacy/private file');
 const m={release:metadata.release,layout:'clean-v1',packagingRevision:'v12-propre-1',preparedOn:'2026-11-27',backend:'sqlserver',
  main_sha256:metadata.main_sha256,requiredSchema:6,nodeVersion:metadata.nodeVersion,existingConfigurationRequired:true,
  applicationUrl:'http://172.17.18.208:9091/',smtpTransport:'dotnet',jmsGateway:'separate-existing-folder',
  codecoUrl:'http://127.0.0.1:8794/',activeSql,backendCompiledLocally:false,remoteDeployment:false,
  files:files.sort((a,b)=>a.path.localeCompare(b.path))};
 await add('_interne/RUNTIME.json',JSON.stringify(m,null,2));
 const out={stage,packageRoot,release:metadata.release,layout:m.layout,files:files.length+1,archive:path.join(qa,'zenata-runtime-v12-propre-208-20261127.zip')};
 await fs.writeFile(path.join(qa,'runtime-v12-propre-stage.json'),JSON.stringify(out,null,2));console.log(JSON.stringify(out));
 return out;
}
module.exports={replace,relocateSetup,relocateNodeHost,relocateChecks,relocateWebHost,activeSql,main};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
