'use strict';
// Build the presentation update from the verified V8 runtime INCLUDING its SQL header hotfix.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const release='zps-modele-client-freepool-20261124-v9';
async function main(){
 const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
 const base=JSON.parse((await fs.readFile(path.join(qa,'correctif-v8-entete-stage.json'),'utf8')).replace(/^\uFEFF/,''));
 const source=await fs.realpath(base.fullRoot),relative=path.relative(await fs.realpath(qa),source);
 if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('Verified source must remain inside QA');
 const metadata=JSON.parse(await fs.readFile(path.join(source,'RUNTIME.json'),'utf8'));
 if(metadata.release!=='zps-armateur-rapports-20261124-v8')throw Error('V8 base required');
 for(const file of metadata.files){
  if(file.path.includes('..')||file.path.includes('\\')||path.isAbsolute(file.path))throw Error('Unsafe manifest path');
  if(hash(await fs.readFile(path.join(source,file.path)))!==file.sha256)throw Error('Base inventory mismatch: '+file.path);
 }
 const buildBytes=await fs.readFile(path.join(qa,'freepool-client-v9-build.log'));
 if(!buildBytes.toString(buildBytes[0]===255?'utf16le':'utf8').includes('Built build'))throw Error('Successful web build required');
 const proof=JSON.parse((await fs.readFile(path.join(qa,'freepool-client-v9-excel-validation.json'),'utf8')).replace(/^\uFEFF/,''));
 if(proof.length<6||proof.some(p=>p.normalOpen!==true))throw Error('Manual and automatic Excel validation required');
 for(const name of ['four-containers-seven-evp.xlsx','automatic-four-containers-seven-evp.xlsx']){
  const p=proof.find(p=>p.file===name);if(p?.containers!==4||p.evp!==7)throw Error('Excel totals invalid: '+name);
 }
 const stage=await fs.mkdtemp(path.join(qa,'runtime-autonome-208-20261124-modele-client-v9-')),packageRoot=path.join(stage,'ZENATA-RUNTIME-AUTONOME');
 await fs.cp(source,packageRoot,{recursive:true,errorOnExist:true,force:false,filter:file=>{
  const name=path.relative(source,file).split(path.sep).join('/');return name!=='web'&&!name.startsWith('web/');
 }});
 const refreshed=new Set();
 for(const name of ['xlsx.cjs','workbook.cjs','client-freepool.cjs','freepool-template.json','terminal-zone.cjs','terminal-zone.json']){
  const dest='reports/'+name;await fs.copyFile(path.join(root,'integrations/reports',name),path.join(packageRoot,dest));refreshed.add(dest);
 }
 const omitted=new Set(['downloads','_worker.js','_headers','_redirects','web.config','dashboard.html','release.json']);
 await fs.cp(path.join(root,'app/build/web'),path.join(packageRoot,'web'),{recursive:true,filter:file=>!path.basename(file).startsWith('.')&&!omitted.has(path.basename(file))&&!/\.(map|apk)$/i.test(file)});
 const mainHash=hash(await fs.readFile(path.join(packageRoot,'web/main.dart.js')));
 if(mainHash===metadata.main_sha256)throw Error('Expected updated web build');
 if((await fs.readFile(path.join(packageRoot,'web/main.dart.js'),'utf8')).includes('iparzfqxopcvwqelxlad'))throw Error('SQL web build required');
 let bootstrap=await fs.readFile(path.join(packageRoot,'web/flutter_bootstrap.js'),'utf8');
 if(!bootstrap.includes("const release = 'zps-shift-reports-20261120';")||!bootstrap.includes('"mainJsPath":"main.dart.js"'))throw Error('Unexpected Flutter bootstrap');
 const mainName='main.'+mainHash.slice(0,16)+'.dart.js',bootstrapName='flutter_bootstrap.'+release+'.js';
 bootstrap=bootstrap.replaceAll('zps-shift-reports-20261120',release).replace('"mainJsPath":"main.dart.js"','"mainJsPath":"'+mainName+'"');
 await fs.copyFile(path.join(packageRoot,'web/main.dart.js'),path.join(packageRoot,'web',mainName));
 for(const name of ['flutter_bootstrap.js',bootstrapName])await fs.writeFile(path.join(packageRoot,'web',name),bootstrap);
 const indexFile=path.join(packageRoot,'web/index.html');await fs.writeFile(indexFile,(await fs.readFile(indexFile,'utf8')).replaceAll('zps-shift-reports-20261120',release).replaceAll('flutter_bootstrap.js',bootstrapName));
 const releaseInfo={release,backend:'sqlserver',main_sha256:mainHash,required_schema:6,preparedOn:'2026-11-24',httpEnabled:true,
  report_json_contract:'sql-json-stream-v2',clientFreepoolTemplate:'client-eight-columns-v1',webTestsPassed:21,reportTestsPassed:38,
  excelNormalOpenValidated:true,excelVersion:'16.0',backendCompiledLocally:false,remoteDeployment:false};
 await fs.writeFile(path.join(packageRoot,'web/release.json'),JSON.stringify(releaseInfo,null,2));
 const guide=`ZENATA - MODELE CLIENT FREEPOOL - V9 - 24/11/2026

MISE A JOUR SUR208
1. Fermer DEMARRER-ZENATA.cmd avec Ctrl+C et sauvegarder votre dossier habituel.
2. Copier TOUT le CONTENU de ZENATA-RUNTIME-AUTONOME dans ce meme dossier,
   accepter les remplacements SANS le vider. Conserver .state et
   api\\appsettings.Local.json. Utiliser le meme compte Windows.
3. Lancer DEMARRER-ZENATA.cmd. Attendre la preparation automatique, puis
   ouvrir http://172.17.18.208:9091/ et faire Ctrl+F5.

FREEPOOL MANUEL
Choisir MSC (ou un autre armateur), puis Exporter XLSX. Un seul armateur par
fichier, avec ses seuls conteneurs. Onglets par type, huit colonnes :
CONTENEUR, LIGNE, ISO, TP, LG, HT, DATE D ARRIVEE, HEURE D ARRIVEE.
Les dates/heures sont celles du terminal au Maroc, et les arrivees sont triees.
Le calendrier IANA partage couvre1970-2100 et ne depend pas du fuseau du PC.
L'onglet RECAP reprend les quantites par type et le total EVP horizontalement.

RAPPORTS PROGRAMMES / PIECES JOINTES
Pour chaque rapport existant : Modifier > Presentation Excel >
Modele client Freepool : 20 / 40 pieds + RECAP.
Choisir Armateur destinataire = MSC (ou CMA CGM, etc.), puis Enregistrer.
Verifier Apercu Excel, puis Envoyer maintenant avec votre destinataire test.
Conserver ou parametrer les horaires de shift selon votre besoin.
Le modele consolide entrees/sorties/stock reste un autre choix explicite.
Le nouveau modele client contient le stock a la fin du shift/periode choisi.
Un rapport de la veille ne contient pas une restitution effectuee aujourd'hui.

EVP
Nombre de20 pieds + 2 x nombre de40 pieds (facteurs standards).
Exemple : 1 x20 + 3 x40 = 4 conteneurs et7 EVP.
Les facteurs personnalises et dates d'effet restent prioritaires.
Les ISO sans regle restent NON CLASSES ; les EVP manquants sont signales,
sans fabriquer de total complet. HT8.6 signifie8 pieds6 pouces.

VALIDATION
21 tests Flutter et38 tests de rapports reussis ; ouverture normale de six
classeurs fictifs dans Excel16, dont les deux variantes4 conteneurs /7 EVP.
Aucun nouveau script SQL manuel. Le correctif SQL23 de V8 est inclus.
Stock, regles ISO/EVP, SMTP, comptes et programmations sont conserves.
Aucune donnee metier ni secret dans ce dossier. Aucun e-mail reel envoye
pendant les controles locaux. Aucun deploiement distant effectue.
Version : ${release}
`;
 for(const name of ['00-MISE-A-JOUR.txt','00-ETAPES.txt','LIRE-MOI.txt','COMMENCER-ICI.txt','LIRE-MOI.md'])await fs.writeFile(path.join(packageRoot,name),guide.replaceAll('\n','\r\n'));
 Object.assign(metadata,releaseInfo,{updateGuide:'00-MISE-A-JOUR.txt',manualExcelCompatibilityFix:true,freepoolRequiresSingleOperator:true});
 const files=[];
 async function collect(dir){for(const entry of await fs.readdir(dir,{withFileTypes:true})){
  if(entry.isSymbolicLink())throw Error('Symlink refused');const file=path.join(dir,entry.name),name=path.relative(packageRoot,file).split(path.sep).join('/');
  if(entry.isDirectory())await collect(file);else if(name!=='RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(file))});
 }}await collect(packageRoot);files.sort((a,b)=>a.path.localeCompare(b.path));
 if(files.some(f=>/(^|\/)(\.state|\.env[^/]*|runtime\.env|appsettings\.(Local|Production)\.json)(\/|$)|\.secret$|\.bak$/i.test(f.path)))throw Error('Private file refused');
 for(const old of metadata.files.filter(file=>/^(backend|SQL|migration|reports)\//.test(file.path))){
  if(!refreshed.has(old.path)&&files.find(f=>f.path===old.path)?.sha256!==old.sha256)throw Error('Unexpected component change: '+old.path);
 }
 metadata.files=files;await fs.writeFile(path.join(packageRoot,'RUNTIME.json'),JSON.stringify(metadata,null,2));
 const pointer={stage,packageRoot,release,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-autonome-208-20261124-modele-client-v9.zip')};
 await fs.writeFile(path.join(qa,'runtime-autonome-208-20261124-modele-client-v9-stage.json'),JSON.stringify(pointer,null,2));console.log(JSON.stringify(pointer));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
