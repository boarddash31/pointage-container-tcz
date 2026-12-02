'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const release='zps-politique-ops-20261127-v12';
async function main(){
 const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
 const sourceInfo=JSON.parse((await fs.readFile(path.join(qa,'runtime-ordres-n4-v11-stage.json'),'utf8')).replace(/^\uFEFF/,''));
 const source=await fs.realpath(sourceInfo.packageRoot),relative=path.relative(await fs.realpath(qa),source);
 if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('QA source required');
 const metadata=JSON.parse(await fs.readFile(path.join(source,'RUNTIME.json'),'utf8'));
 if(metadata.release!=='zps-ordres-n4-echeance-20261125-v11')throw Error('Verified V11 required');
 for(const entry of metadata.files){
  if(entry.path.includes('..')||entry.path.includes('\\')||path.isAbsolute(entry.path))throw Error('Invalid base path');
  if(hash(await fs.readFile(path.join(source,entry.path)))!==entry.sha256)throw Error('Base changed: '+entry.path);
 }
 for(const [file,proof] of [['ops-v12-flutter-tests.log','+59: All tests passed!'],['ops-v12-freepool-tests.log','All tests passed!'],['ops-v12-node-tests.log','# pass 50'],['ops-v12-build.log','Built build']]){
  const bytes=await fs.readFile(path.join(qa,file));if(!bytes.toString(bytes[0]===255?'utf16le':'utf8').includes(proof))throw Error('Validation required: '+file);
 }
 const stage=await fs.mkdtemp(path.join(qa,'runtime-ops-v12-')),packageRoot=path.join(stage,'ZENATA-RUNTIME-AUTONOME');
 await fs.cp(source,packageRoot,{recursive:true,errorOnExist:true,force:false,filter:file=>{
  const name=path.relative(source,file).split(path.sep).join('/');return name!=='web'&&!name.startsWith('web/');
 }});
 const refreshed=new Set();
 async function copy(file,dest){await fs.mkdir(path.dirname(path.join(packageRoot,dest)),{recursive:true});await fs.copyFile(path.join(root,file),path.join(packageRoot,dest));refreshed.add(dest);}
 for(const file of ['Pointage.Api/OrderEndpoints.cs','Pointage.Api/OrderIso.cs','Pointage.Api/Program.cs','Pointage.Setup/Program.cs','Pointage.Checks/Program.cs'])await copy('backend/'+file,'backend/'+file);
 await copy('migration/sqlserver/026_ops_order_policy.sql','migration/sqlserver/026_ops_order_policy.sql');
 await copy('migration/sqlserver/deployment/26_POLITIQUE_ORDRES_OPS.sql','SQL/26_POLITIQUE_ORDRES_OPS.sql');
 await copy('integrations/reference/order-iso.json','REFERENCE/order-iso.json');
 await copy('integrations/reference/order-iso-v1.json','REFERENCE/order-iso-v1.json');
 await copy('deployment/windows/verifier-runtime-sql.cjs','verifier-runtime-sql.cjs');
 await copy('integrations/reports/freepool-template.json','reports/freepool-template.json');
 for(const name of ['TESTER-CODECO-POSTMAN.cmd','preparer-codeco-postman.cjs','GENERER-XML-CODECO-ZPS.cmd','tester-api-codeco.cjs'])await copy('deployment/windows/'+name,name);
 await copy('integrations/codeco/config.postman-ZPS.json','CODECO-CONFIG-TEST-ZPS.json');
 await copy('integrations/codeco/request.test-ZPS.json','REQUETE-CODECO-ZPS.json');
 const omitted=new Set(['downloads','_worker.js','_headers','_redirects','web.config','dashboard.html','release.json']);
 await fs.cp(path.join(root,'app/build/web'),path.join(packageRoot,'web'),{recursive:true,filter:file=>!path.basename(file).startsWith('.')&&!omitted.has(path.basename(file))&&!/\.(map|apk)$/i.test(file)});
 const mainHash=hash(await fs.readFile(path.join(packageRoot,'web/main.dart.js')));
 if(mainHash===metadata.main_sha256)throw Error('Updated web build required');
 if((await fs.readFile(path.join(packageRoot,'web/main.dart.js'),'utf8')).includes('iparzfqxopcvwqelxlad'))throw Error('SQL web build required');
 let bootstrap=await fs.readFile(path.join(packageRoot,'web/flutter_bootstrap.js'),'utf8');
 if(!bootstrap.includes("const release = 'zps-shift-reports-20261120';")||!bootstrap.includes('"mainJsPath":"main.dart.js"'))throw Error('Unexpected bootstrap');
 const mainName='main.'+mainHash.slice(0,16)+'.dart.js',bootstrapName='flutter_bootstrap.'+release+'.js';
 bootstrap=bootstrap.replaceAll('zps-shift-reports-20261120',release).replace('"mainJsPath":"main.dart.js"','"mainJsPath":"'+mainName+'"');
 await fs.copyFile(path.join(packageRoot,'web/main.dart.js'),path.join(packageRoot,'web',mainName));
 for(const name of ['flutter_bootstrap.js',bootstrapName])await fs.writeFile(path.join(packageRoot,'web',name),bootstrap);
 const index=path.join(packageRoot,'web/index.html');await fs.writeFile(index,(await fs.readFile(index,'utf8')).replaceAll('zps-shift-reports-20261120',release).replaceAll('flutter_bootstrap.js',bootstrapName));
 const info={release,backend:'sqlserver',main_sha256:mainHash,required_schema:6,preparedOn:'2026-11-27',httpEnabled:true,
  navisReceiptCheck:'navis-receipt-check-20261125-v1',orderControls:'order-controls-20261125-v11',opsOrderPolicy:'ops-order-policy-20261127-v12',
  isoCatalogueVersion:'zenata-ops-iso-20261127-v2',isoCatalogueCount:13,physical45ReportedAs40:true,reportPolicyEffectiveFrom:'2026-11-27',
  orderDeadline:'inclusive-Morocco-calendar-day',deadlineOnlyEdits:true,manualDateRoles:['admin','entree','sortie'],
  report_json_contract:'sql-json-stream-v2',clientFreepoolTemplate:'client-eight-columns-v1',
  webTestsPassed:60,nodeTestsPassed:50,backendCompiledLocally:false,sqlExecutedLocally:false,remoteDeployment:false};
 await fs.writeFile(path.join(packageRoot,'web/release.json'),JSON.stringify(info,null,2));
 const guide=`ZENATA - REMARQUES OPERATIONS - V12 - 27/11/2026

DOSSIER COMPLET POUR208 - SQL SERVER
Ce dossier remplace la V11 et conserve les fonctions comptes, stock, bons,
rapports, SMTP, controle N4 et API HTTP CODECO.
La passerelle JMS et le batch Navis restent dans leurs dossiers separes.

MISE A JOUR
1. Arreter les lanceurs JMS, API HTTP CODECO et Zenata avec Ctrl+C.
   Conserver une copie du dossier actuel et une sauvegarde SQL toszps.
2. Copier TOUT le CONTENU de ZENATA-RUNTIME-AUTONOME dans votre dossier
   habituel sur208. Accepter les remplacements SANS vider ce dossier.
   Conserver .state, api\\appsettings.Local.json et le meme compte Windows.
3. Lancer DEMARRER-ZENATA.cmd. Compilation .NET et installation SQL26
   automatiques. Aucun script SQL15/16 a rejouer, aucun import Supabase.
4. Ouvrir http://172.17.18.208:9091/ puis Ctrl+F5.
5. Relancer l'API HTTP CODECO puis la passerelle JMS avec les secrets
   existants. Les formats, topics et terminal ZPS ne changent pas.

EDO / ERO
- ERO : Date de restitution limite. EDO : Date d'enlevement.
- Une date reste utilisable jusqu'a la fin du jour indique, heure du Maroc.
- Les agents entree/sortie et les administrateurs peuvent modifier la date
  depuis Modifier la date, sans modifier les articles ni les quantites.
- Chaque modification est historisee avec acteur, ancienne/nouvelle date.
- Date anterieure a la creation refusee ; un ordre expire actif peut etre
  prolonge. Une modification concurrente impose une actualisation.
- Un ordre utilise garde sa quantite restante utilisable. La reference et
  l'identite des articles utilises restent protegees. Une hausse de quantite
  passe toujours par Modifier ; aucun bouton d'ajout direct sur la liste.
- Les changements de date du formulaire complet passent par les memes
  controles SQL que le bouton dedie.

CATALOGUE OPS
45G1,22G1,55G1,45R1,L5G1,22R1,22P3,45P3,42P3,22U1,45U1,42U1,22K2.
La liste est geree dans REFERENCE/order-iso.json et peut evoluer par mise
a jour IT. Les codes retires restent dans l'historique ; ils ne peuvent
plus etre utilises pour une nouvelle operation sans approbation.
Les formats55G1/L5G1 gardent leur longueur physique45 pour le controle N4,
mais sont groupes comme40 pieds (2 EVP) dans les rapports Zenata.
45R1 est un40 pieds.22K2 apparait commeTK.
Cette regle de rapport s'applique aux dates de reference a partir du
27/11/2026. Les anciennes regles datees sont conservees pour l'historique.
Le Freepool manuel et les pieces jointes automatiques utilisent les memes
regles SQL ISO/EVP. Les valeurs de stock et les dates d'arrivee ne changent pas.

REFUS EXPLICITES
Booking inconnu / annule ou cloture ; quantite atteinte ; ISO non autorise ;
TC absent de N4 ; armateur, longueur ou ISO incompatible ; operation active
similaire ; conteneur deja sorti sans nouvelle entree ; blocage operationnel ;
date de restitution ou d'enlevement depassee ; date anterieure a la creation ;
identite d'article utilise protegee ; quantite inferieure aux allocations.
Une nouvelle restitution conforme apres une ancienne sortie reste possible.
Le delai24h reste suspendu. Le bon de decharge alimente le stock directement.

ESSAIS SUR208
1. Agent entree/sortie : prolonger un ERO puis un EDO utilise, verifier que
   quantites et articles restent identiques et que le reliquat est utilisable.
2. Refuser une date avant creation et verifier le message ERO/EDO expire.
3. Creer plusieurs articles avec un seul armateur, tester22K2 et55G1/L5G1.
   Controler un TC N4 conforme puis des armateur/ISO/longueur incompatibles.
4. Exporter Freepool pour MSC au27/11 ou apres ; verifier les formats45
   dans40 et leur total2 EVP. Tester aussi un apercu de rapport programme.
5. Verifier les autres motifs et qu'un double clic ne reserve pas deux fois.

FIN DE PHASE TRANSITOIRE - IT
Lors de l'activation de la gestion des dates par EDI, un administrateur SQL
peut desactiver les modifications manuelles des agents :
USE [toszps]; UPDATE internal.order_deadline_policy SET manual_edits_enabled=0 WHERE singleton=1;
Les administrateurs applicatifs conservent la correction de date.
La desactivation est preservee lors des redemarrages et mises a jour.
L'alimentation EDI des dates elle-meme n'est pas installee par ce lot.

VALIDATION
60 tests Flutter et50 tests Node reussis ; compilation web SQL reussie.
Pas de SDK.NET sur le poste de preparation : compilation/analyse syntaxe
SQL sur208 au lancement. Les tests metier natifs SQL restent a effectuer
sur votre serveur. Aucun deploiement distant, appel SQL de production ou
envoi reel d'e-mail/JMS effectue par cette preparation. Aucun secret inclus.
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
 const output={stage,packageRoot,release,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-ops-v12-20261127.zip')};
 await fs.writeFile(path.join(qa,'runtime-ops-v12-stage.json'),JSON.stringify(output,null,2));console.log(JSON.stringify(output));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
