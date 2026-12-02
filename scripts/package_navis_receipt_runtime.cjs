'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const release='zps-controle-navis-20261125-v10';
async function main(){
 const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
 const pointer=JSON.parse((await fs.readFile(path.join(qa,'runtime-autonome-208-20261124-modele-client-v9-stage.json'),'utf8')).replace(/^\uFEFF/,''));
 const base=await fs.realpath(pointer.packageRoot),relative=path.relative(await fs.realpath(qa),base);
 if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('Source must remain in QA');
 const metadata=JSON.parse(await fs.readFile(path.join(base,'RUNTIME.json'),'utf8'));
 if(metadata.release!=='zps-modele-client-freepool-20261124-v9')throw Error('Verified V9 required');
 for(const file of metadata.files){
  if(file.path.includes('..')||file.path.includes('\\')||path.isAbsolute(file.path))throw Error('Unsafe base path');
  if(hash(await fs.readFile(path.join(base,file.path)))!==file.sha256)throw Error('Base changed: '+file.path);
 }
 const log=await fs.readFile(path.join(qa,'navis-receipt-build.log'));
 if(!log.toString(log[0]===255?'utf16le':'utf8').includes('Built build'))throw Error('Web build required');
 for(const [name,proof] of [['navis-receipt-flutter-tests.log','+31: All tests passed!'],['navis-receipt-node-tests.log','# pass 44']]){
  const bytes=await fs.readFile(path.join(qa,name));
  if(!bytes.toString(bytes[0]===255?'utf16le':'utf8').includes(proof))throw Error('Tests required: '+name);
 }
 const stage=await fs.mkdtemp(path.join(qa,'runtime-controle-navis-v10-')),packageRoot=path.join(stage,'ZENATA-RUNTIME-AUTONOME');
 await fs.cp(base,packageRoot,{recursive:true,errorOnExist:true,force:false,filter:file=>{
  const name=path.relative(base,file).split(path.sep).join('/');return name!=='web'&&!name.startsWith('web/');
 }});
 const refreshed=new Set();
 async function copy(source,dest){await fs.copyFile(path.join(root,source),path.join(packageRoot,dest));refreshed.add(dest);}
 for(const file of ['Pointage.Api/ApplicationEndpoints.cs','Pointage.Api/Program.cs','Pointage.Setup/Program.cs'])await copy('backend/'+file,'backend/'+file);
 await copy('migration/sqlserver/024_navis_receipt.sql','migration/sqlserver/024_navis_receipt.sql');
 await copy('migration/sqlserver/deployment/24_CONTROLER_RESTITUTION_NAVIS.sql','SQL/24_CONTROLER_RESTITUTION_NAVIS.sql');
 for(const file of ['verifier-runtime-sql.cjs','RELANCER-ZENATA.cmd','reparer-demarrage.cjs'])await copy('deployment/windows/'+file,file);
 // Complete the previously requested normalization of legacy dedicated report jobs.
 for(const file of ['calendar.cjs','store.cjs','workbook.cjs'])await copy('integrations/reports/'+file,'reports/'+file);
 const omitted=new Set(['downloads','_worker.js','_headers','_redirects','web.config','dashboard.html','release.json']);
 await fs.cp(path.join(root,'app/build/web'),path.join(packageRoot,'web'),{recursive:true,filter:file=>!path.basename(file).startsWith('.')&&!omitted.has(path.basename(file))&&!/\.(map|apk)$/i.test(file)});
 const mainHash=hash(await fs.readFile(path.join(packageRoot,'web/main.dart.js')));
 if(mainHash===metadata.main_sha256)throw Error('Updated web build required');
 if((await fs.readFile(path.join(packageRoot,'web/main.dart.js'),'utf8')).includes('iparzfqxopcvwqelxlad'))throw Error('SQL build required');
 let bootstrap=await fs.readFile(path.join(packageRoot,'web/flutter_bootstrap.js'),'utf8');
 if(!bootstrap.includes("const release = 'zps-shift-reports-20261120';")||!bootstrap.includes('"mainJsPath":"main.dart.js"'))throw Error('Unexpected Flutter bootstrap');
 const mainName='main.'+mainHash.slice(0,16)+'.dart.js',bootstrapName='flutter_bootstrap.'+release+'.js';
 bootstrap=bootstrap.replaceAll('zps-shift-reports-20261120',release).replace('"mainJsPath":"main.dart.js"','"mainJsPath":"'+mainName+'"');
 await fs.copyFile(path.join(packageRoot,'web/main.dart.js'),path.join(packageRoot,'web',mainName));
 for(const name of ['flutter_bootstrap.js',bootstrapName])await fs.writeFile(path.join(packageRoot,'web',name),bootstrap);
 const indexFile=path.join(packageRoot,'web/index.html');await fs.writeFile(indexFile,(await fs.readFile(indexFile,'utf8')).replaceAll('zps-shift-reports-20261120',release).replaceAll('flutter_bootstrap.js',bootstrapName));
 const info={release,backend:'sqlserver',main_sha256:mainHash,required_schema:6,preparedOn:'2026-11-25',httpEnabled:true,
  navisReceiptCheck:'navis-receipt-check-20261125-v1',navisReferenceSchema:1,navisMissingPolicy:'block',navisUnknownOperatorPolicy:'block',
  report_json_contract:'sql-json-stream-v2',clientFreepoolTemplate:'client-eight-columns-v1',webTestsPassed:31,nodeTestsPassed:44,
  backendCompiledLocally:false,sqlExecutedLocally:false,remoteDeployment:false};
 await fs.writeFile(path.join(packageRoot,'web/release.json'),JSON.stringify(info,null,2));
 const guide=`ZENATA - CONTROLE NAVIS DES RESTITUTIONS - V10 - 25/11/2026

PRE-REQUIS
Le batch Navis distinct doit avoir termine son premier import dans toszps.
Votre import de13278 TC est deja effectue. Garder ce batch pour alimenter
le referentiel ; il n'est pas remplace par cette mise a jour de Zenata.

MISE A JOUR SUR208
1. Arreter l'ancien DEMARRER-ZENATA.cmd avec Ctrl+C. Conserver une copie
   de votre dossier actuel avant les remplacements.
2. Copier TOUT le CONTENU de ZENATA-RUNTIME-AUTONOME dans votre dossier
   habituel en acceptant les remplacements, SANS vider ce dossier.
   Conserver .state, api\\appsettings.Local.json et le meme compte Windows.
3. Lancer DEMARRER-ZENATA.cmd. La compilation .NET et le correctif SQL24
   sont automatiques. Aucun SQL15/16 ni nouvel import Supabase a executer.
   Attendre le message CONTROLE NAVIS VERIFIE, puis ouvrir
   http://172.17.18.208:9091/ et faire Ctrl+F5.

CONTROLE A LA RESTITUTION
- Choisir l'article ERO puis saisir le TC. Le resultat Navis est affiche.
- Le TC doit exister dans dbo.container_reference.
- Le code Line Op Navis doit etre un armateur actif connu et correspondre
  exactement a celui de l'article ERO. Aucun rapprochement sur le prefixe TC.
- La longueur Navis doit correspondre a l'ISO de l'article ERO :
  22G1 =20 pieds ; 42G1 ou45G1 =40 pieds ; L5G1 =45 pieds.
- L'ISO et l'armateur de l'article ERO restent ceux de l'ordre selectionne.
  Le controle porte sur l'armateur et la longueur ; il ne remplace pas l'ISO
  de l'ERO par celui du referentiel et ne modifie aucune ancienne visite.
- Avec deux TC, chacun est controle. Si l'un est invalide, aucune partie
  de la restitution n'est enregistree, aucun stock ni bon n'est cree.
- La verification est refaite en SQL dans la transaction, meme si le
  navigateur contient une ancienne valeur ou si l'API est appelee directement.
- Un TC deja connu reste connu apres sa disparition du dernier lot Navis.
  La date du dernier import ne constitue pas une date d'arrivee au stock.

SI UN TC EST BLOQUE
TC absent : verifier sa presence dans N4 et lancer IMPORTER-UNE-FOIS.cmd
dans le dossier du batch pour actualiser les TC actuellement presents.
Armateur UNK/non reconnu : faire corriger la source ou verifier le code
armateur Zenata avec le responsable. Aucun armateur UNK n'est cree ici.
Armateur/longueur incompatibles : choisir un article ERO correspondant ou
faire corriger l'ordre/la source. Aucun bouton de contournement au guichet.

VALIDATION SUR VOTRE SERVEUR
Tester un TC connu avec un ERO conforme : restitution puis stock et bon.
Tester un ERO d'un autre armateur, puis un article20 pieds pour un TC40 :
les deux essais doivent etre bloques avant enregistrement.
Tester deux TC dont le second est non conforme : aucune restitution creee.
Les livraisons EDO gardent leurs controles existants.

CONTROLES LOCAUX
31 tests Flutter et44 tests Node reussis ; compilation web SQL reussie.
Les controles Node de SQL verifient le contrat et l'ordre des validations.
La compilation .NET et l'analyse de syntaxe SQL sont executees sur208
au premier demarrage ; pas de SDK .NET sur le poste de preparation.
Aucune connexion SQL de production, aucun deploiement distant ni envoi
d'e-mail reel pendant cette preparation. Les essais metier sur208 restent
a faire. Aucun secret ni donnees du referentiel dans ce dossier.

RAPPORTS
Le modele client par armateur, les dates/heures et les EVP de V9 restent
inclus. Les anciennes programmations dediees a un armateur utilisent
egalement ce modele client, sans modifier les destinataires ni horaires.

Version : ${release}
`;
 for(const name of ['00-MISE-A-JOUR.txt','00-ETAPES.txt','LIRE-MOI.txt','COMMENCER-ICI.txt','LIRE-MOI.md'])await fs.writeFile(path.join(packageRoot,name),guide.replaceAll('\n','\r\n'));
 Object.assign(metadata,info,{updateGuide:'00-MISE-A-JOUR.txt'});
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
 const output={stage,packageRoot,release,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-controle-navis-v10-20261125.zip')};
 await fs.writeFile(path.join(qa,'runtime-controle-navis-v10-stage.json'),JSON.stringify(output,null,2));console.log(JSON.stringify(output));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
