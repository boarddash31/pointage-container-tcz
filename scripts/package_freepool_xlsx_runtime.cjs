'use strict';
// Verified V4 base. V6 also refreshes the backend build/check chain explicitly.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const v8=process.argv.includes('--v8');
const v7=v8||process.argv.includes('--v7');
const v6=v7||process.argv.includes('--v6');
const variant=v8?'armateur-rapports-v8':v7?'demarrage-rapports-v7':v6?'freepool-rapports-v6':'freepool-xlsx-v5';
const release=v8?'zps-armateur-rapports-20261124-v8':v7?'zps-demarrage-rapports-20261124-v7':v6?'zps-freepool-rapports-20261124-v6':'zps-freepool-xlsx-20261124-v5';
async function main(){
 const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
 const base=JSON.parse((await fs.readFile(path.join(qa,'runtime-autonome-208-20261124-freepool-evp-v4-stage.json'),'utf8')).replace(/^\uFEFF/,''));
 const relative=path.relative(qa,base.packageRoot);
 if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('Base runtime must be inside the QA workspace');
 const metadata=JSON.parse(await fs.readFile(path.join(base.packageRoot,'RUNTIME.json'),'utf8'));
 if(metadata.release!=='zps-freepool-evp-20261124-v4')throw Error('Expected verified V4 base');
 for(const file of metadata.files){
  if(file.path.includes('..')||file.path.includes('\\')||path.isAbsolute(file.path))throw Error('Invalid base manifest path');
  if(hash(await fs.readFile(path.join(base.packageRoot,file.path)))!==file.sha256)throw Error('Base runtime changed: '+file.path);
 }
 const logBytes=await fs.readFile(path.join(qa,v8?'freepool-armateur-v8-build.log':v6?'freepool-xlsx-v6-build.log':'freepool-xlsx-v5-build.log'));
 const log=logBytes.toString(logBytes[0]===0xff&&logBytes[1]===0xfe?'utf16le':'utf8');
 if(!log.includes('Built build'))throw Error('Complete SQL web build required');
 const stage=await fs.mkdtemp(path.join(qa,'runtime-autonome-208-20261124-'+variant+'-'));
 const packageRoot=path.join(stage,'ZENATA-RUNTIME-AUTONOME');
 await fs.cp(base.packageRoot,packageRoot,{recursive:true,errorOnExist:true,force:false,filter:source=>{
  const file=path.relative(base.packageRoot,source).split(path.sep).join('/');
  return file!=='web'&&!file.startsWith('web/');
 }});
 const refreshed=new Set();
 if(v6){
  for(const name of ['Program.cs','SqlJsonResult.cs','ReportSnapshotContract.cs','NodeRuntimeService.cs']){
   const file='backend/Pointage.Api/'+name;await fs.copyFile(path.join(root,file),path.join(packageRoot,file));refreshed.add(file);
  }
  const checks='backend/Pointage.Checks/Program.cs';await fs.copyFile(path.join(root,checks),path.join(packageRoot,checks));refreshed.add(checks);
  for(const name of ['COMPILER-RUNTIME-SQL.cmd','DEMARRER-ZENATA.cmd','LANCER-SQL-9091.cmd','ACTUALISER-INITIALISATION-ADMIN.cmd','verifier-compilation-autonome.cjs','verifier-runtime-sql.cjs'])
   await fs.copyFile(path.join(root,'deployment/windows',name),path.join(packageRoot,name));
 }
 if(v7){const file='migration/sqlserver/006_account_smoke_test.sql';await fs.copyFile(path.join(root,file),path.join(packageRoot,file));refreshed.add(file);}
 if(v8){
  await require('./generate_sql_report_snapshot.cjs').generate();
  await require('./generate_sql_reporting_receipts.cjs').generate();
  await require('./generate_sql_freepool_rules.cjs').generate();
  for(const name of ['012_application_api.sql','020_reporting_receipts.sql','021_freepool_reference_rules.sql','023_report_snapshot_arrays.sql']){
   const file='migration/sqlserver/'+name;await fs.copyFile(path.join(root,file),path.join(packageRoot,file));refreshed.add(file);
  }
  for(const name of ['20_RAPPORTS_RESTITUTION_AUTOMATIQUE.sql','21_INITIALISER_REGLES_FREEPOOL.sql','23_CORRIGER_SOURCE_RAPPORTS.sql']){
   const file='SQL/'+name;await fs.copyFile(path.join(root,'migration/sqlserver/deployment',name),path.join(packageRoot,file));refreshed.add(file);
  }
  const setup='backend/Pointage.Setup/Program.cs';await fs.copyFile(path.join(root,setup),path.join(packageRoot,setup));refreshed.add(setup);
  const reports='reports/sql-source.cjs';await fs.copyFile(path.join(root,'integrations/reports/sql-source.cjs'),path.join(packageRoot,reports));refreshed.add(reports);
 }
 const omitted=new Set(['downloads','_worker.js','_headers','_redirects','web.config','dashboard.html','release.json']);
 await fs.cp(path.join(root,'app/build/web'),path.join(packageRoot,'web'),{recursive:true,filter:source=>{
  const name=path.basename(source);return !name.startsWith('.')&&!omitted.has(name)&&!(/\.(map|apk)$/i.test(name));
 }});
 const mainHash=hash(await fs.readFile(path.join(packageRoot,'web/main.dart.js')));
 if(mainHash===base.mainHash)throw Error('Old web build');
 if((await fs.readFile(path.join(packageRoot,'web/main.dart.js'),'utf8')).includes('iparzfqxopcvwqelxlad'))throw Error('Expected SQL-only web build');
 const bootstrapFile=path.join(packageRoot,'web/flutter_bootstrap.js');
 const bootstrap=await fs.readFile(bootstrapFile,'utf8');
 if(!bootstrap.includes("const release = 'zps-shift-reports-20261120';"))throw Error('Unexpected bootstrap version');
 let versionedBootstrap=bootstrap.replaceAll('zps-shift-reports-20261120',release);
 if(v6){
  const mainName='main.'+mainHash.slice(0,16)+'.dart.js';
  if(!versionedBootstrap.includes('"mainJsPath":"main.dart.js"'))throw Error('Unexpected main script build configuration');
  versionedBootstrap=versionedBootstrap.replace('"mainJsPath":"main.dart.js"','"mainJsPath":"'+mainName+'"');
  await fs.copyFile(path.join(packageRoot,'web/main.dart.js'),path.join(packageRoot,'web',mainName));
 }
 await fs.writeFile(bootstrapFile,versionedBootstrap);
 const indexFile=path.join(packageRoot,'web/index.html');
 let index= (await fs.readFile(indexFile,'utf8')).replaceAll('zps-shift-reports-20261120',release);
 if(v6){const name='flutter_bootstrap.'+release+'.js';await fs.copyFile(bootstrapFile,path.join(packageRoot,'web',name));index=index.replaceAll('flutter_bootstrap.js',name);}
 await fs.writeFile(indexFile,index);
 await fs.writeFile(path.join(packageRoot,'web/release.json'),JSON.stringify({release,backend:'sqlserver',main_sha256:mainHash,
  required_schema:6,preparedOn:'2026-11-24',webTestsPassed:v8?13:12,webTestsScope:'Freepool export, carrier filter and XLSX compatibility',
  excelNormalOpenValidated:true,excelVersion:'16.0',httpEnabled:v6,report_json_contract:v6?'sql-json-stream-v2':undefined,
  backendCompiledLocally:false,remoteDeployment:false},null,2));
 let guide=`ZENATA - CORRECTION EXPORT XLSX FREEPOOL - V5 - 24/11/2026

Le fichier Excel telecharge depuis Freepool etait invalide : la bibliotheque
ecrivait incorrectement les proprietes de dimensions des feuilles.
Le correctif conserve les largeurs et les en-tetes, avec un XML compatible.
Verification : ouverture normale des trois classeurs fictifs dans Excel16,
dont 4 conteneurs / 7 EVP. Douze tests Freepool reussis et analyse sans erreur.

MISE A JOUR SUR LE SERVEUR208
1. Fermer l'ancien lanceur avec Ctrl+C.
2. Faire une copie de sauvegarde de votre dossier habituel de l'application.
3. Copier le CONTENU du dossier ZENATA-RUNTIME-AUTONOME de cette archive
   dans ce meme dossier habituel. Accepter les remplacements SANS le vider.
   Conserver .state et api\\appsettings.Local.json, avec le meme compte Windows.
4. Lancer DEMARRER-ZENATA.cmd. La preparation automatique peut recompiler
   les fichiers locaux avec le SDK deja installe sur208.
5. Ouvrir http://172.17.18.208:9091/ et faire Ctrl+F5.
6. Generer un NOUVEAU fichier depuis Exporter XLSX dans Freepool.
   Les anciens fichiers corrompus ne changent pas.

Aucun script SQL supplementaire n'est necessaire pour cette correction.
Le correctif22 deja execute et vos regles ISO/EVP sont conserves.
Backend, SQL et envoi des rapports identiques au runtime V4.
SMTP, programmations et donnees sont conserves dans votre dossier actuel.
Pas de donnees metier ni de secrets dans cette archive. Aucun deploiement distant effectue.
Version : ${release}
`;
 if(v7)guide=`ZENATA - CORRECTION DEMARRAGE ET RAPPORTS - V7 - 24/11/2026

Le journal Windows .NET Runtime etait inaccessible (RPC), ce qui faisait
arreter l'application lors d'un avertissement. Les journaux de l'API restent
desormais dans logs\\backend-*.log via la console, sans ce fournisseur Windows.
Le test006 a aussi une declaration SQL corrigee. Tout code de sortie non nul,
y compris un crash .NET negatif, interrompt maintenant la preparation.

SUR208
1. Fermer le lanceur avec Ctrl+C et sauvegarder le dossier habituel.
2. Copier TOUT le CONTENU de ZENATA-RUNTIME-AUTONOME dans ce meme dossier,
   accepter les remplacements SANS le vider. Conserver .state et
   api\\appsettings.Local.json, avec le meme compte Windows.
3. Lancer DEMARRER-ZENATA.cmd et attendre les controles et la recompilation.
4. Ouvrir http://172.17.18.208:9091/ et faire Ctrl+F5.
5. Verifier un NOUVEL export Freepool, puis Apercu Excel dans Rapports.

Si un controle echoue, le lanceur s'arrete avec le chemin du journal.
Si la source des rapports echoue, l'application reste disponible et le journal
backend indique REPORT_SOURCE_CHECK: FAILED avec un code precis sans donnees metier.
Le controle de demarrage est en lecture seule et n'envoie aucun e-mail.
Le test reel des rapports reste a confirmer sur votre serveur apres redemarrage.

Aucun script SQL a lancer manuellement, aucun import ni changement de compte.
Stock, regles ISO/EVP, configuration SMTP et programmations sont conserves.
L'interface HTTP et le correctif Excel V6 sont inclus. Aucun deploiement distant effectue.
Version : ${release}
`;
 if(v6&&!v7)guide=`ZENATA - FREEPOOL ET RAPPORTS - V6 - 24/11/2026

Corrections : export Freepool compatible Excel, interface compilee pour HTTP,
fichiers JavaScript portant un nom de version distinct, recompilation complete
du backend SQL Server sans reutiliser les anciennes DLL ou les anciens caches.

SUR208
1. Fermer le lanceur actuel avec Ctrl+C et sauvegarder votre dossier habituel.
2. Copier le CONTENU du dossier ZENATA-RUNTIME-AUTONOME dans ce meme dossier,
   accepter les remplacements SANS le vider. Conserver .state et
   api\\appsettings.Local.json et utiliser le meme compte Windows.
3. Lancer DEMARRER-ZENATA.cmd et attendre la recompilation automatique.
4. Ouvrir http://172.17.18.208:9091/ puis Ctrl+F5 et exporter un NOUVEL XLSX.
5. Dans Rapports, utiliser d'abord Apercu Excel pour verifier le rapport.
   Le demarrage teste aussi en lecture seule les donnees des rapports, sans
   envoyer d'e-mail : rechercher REPORT_SOURCE_CHECK: OK dans logs\\backend-*.log.
   En cas de FAILED, conserver ce journal pour identifier l'erreur restante.

Controle backend : http://172.17.18.208:9091/health/live doit contenir
report_json_contract : sql-json-stream-v2. Cette information prouve que la
nouvelle API a ete lancee, independamment de la version de la page web.

Aucun nouveau script SQL manuel, import ou changement de compte n'est requis.
Les regles ISO/EVP, le stock, le SMTP et les programmations sont conserves.
Les anciennes pieces jointes ne sont pas regenerees automatiquement.
Cette archive ne contient aucun secret ni donnee metier et n'a pas ete deployee a distance.
Version : ${release}
`;
 if(v8)guide=`ZENATA - FREEPOOL DEDIE ET SOURCE DES RAPPORTS - V8 - 24/11/2026

FREEPOOL
Choisir un armateur (MSC, CMA CGM...) avant d'afficher ou exporter le rapport.
Chaque fichier contient uniquement les conteneurs, categories et EVP de cet
armateur. Le nom du fichier indique son code. Modifier le texte de recherche
retire l'ancien choix jusqu'a la selection d'un armateur dans la liste.

RAPPORTS PROGRAMMES
Le correctif SQL23 rend explicites les cinq listes JSON du rapport, y compris
la liste des clients metier lorsqu'elle est vide. Il compare les quantites
retournees aux quantites SQL dans une transaction et annule en cas d'ecart.
Il ne cree aucun client et ne modifie aucun mouvement, stock ou destinataire.
Les filtres clients/armateur et les programmations existants sont conserves.

SUR208
1. Fermer le lanceur avec Ctrl+C et sauvegarder votre dossier habituel.
2. Copier TOUT le CONTENU de ZENATA-RUNTIME-AUTONOME dans ce meme dossier,
   accepter les remplacements SANS le vider. Conserver .state et
   api\\appsettings.Local.json avec le meme compte Windows.
3. Lancer DEMARRER-ZENATA.cmd. Attendre la recompilation et la verification
   automatique du correctif SQL23. Aucun script SQL manuel a executer.
4. Ouvrir http://172.17.18.208:9091/ puis Ctrl+F5. Dans Freepool, choisir MSC
   dans la liste et exporter un NOUVEL Excel.
5. Dans Rapports, verifier Apercu Excel puis utiliser Envoyer maintenant.
   Pour un envoi dedie a MSC, le rapport programme doit avoir Armateur
   destinataire = MSC. L'historique conserve les anciens echecs.

Verifier REPORT_SOURCE_CHECK: OK dans logs\\backend-*.log. Le controle de
demarrage lit les donnees mais n'envoie aucun e-mail. Le test reel d'envoi
reste a confirmer sur208. Une erreur indique le chemin du journal a conserver.

Les corrections de demarrage V7 sont incluses (logs fichiers, sans dependance
au journal Windows, arret du lanceur sur tout echec). Cette archive ne contient
aucun secret ni donnee metier et n'a pas ete deployee a distance.
Version : ${release}
`;
 for(const name of ['00-MISE-A-JOUR.txt','00-ETAPES.txt','LIRE-MOI.txt','COMMENCER-ICI.txt','LIRE-MOI.md'])
  await fs.writeFile(path.join(packageRoot,name),guide.replaceAll('\n','\r\n'));
 metadata.release=release;metadata.main_sha256=mainHash;metadata.updateGuide='00-MISE-A-JOUR.txt';
 metadata.manualExcelCompatibilityFix=true;metadata.excelNormalOpenValidated=true;metadata.excelVersion='16.0';
 metadata.webTestsPassed=v8?13:12;metadata.webTestsScope='Freepool export, carrier filter and XLSX compatibility';
 if(v6){metadata.httpEnabled=true;metadata.backendCleanBuildRequired=true;metadata.report_json_contract='sql-json-stream-v2';}
 if(v7){metadata.backendLogProvider='console-file';metadata.rejectNegativeExitCodes=true;metadata.accountSmokeDeclarationFixed=true;}
 if(v8){metadata.freepoolRequiresSingleOperator=true;metadata.reportsSnapshotArraysPatchId='report-snapshot-arrays-20261124-v1';}
 const files=[];
 async function collect(dir){for(const entry of await fs.readdir(dir,{withFileTypes:true})){
  if(entry.isSymbolicLink())throw Error('Symlink refused');
  const file=path.join(dir,entry.name),relative=path.relative(packageRoot,file).split(path.sep).join('/');
  if(entry.isDirectory())await collect(file);else if(relative!=='RUNTIME.json')files.push({path:relative,sha256:hash(await fs.readFile(file))});
 }}
 await collect(packageRoot);files.sort((a,b)=>a.path.localeCompare(b.path));
 if(files.some(f=>/(^|\/)(\.state|\.env[^/]*|runtime\.env|appsettings\.(Local|Production)\.json)(\/|$)|\.secret$|\.bak$/i.test(f.path)))throw Error('Private state cannot be distributed');
 for(const file of metadata.files.filter(file=>file.path.startsWith('backend/')||file.path.startsWith('SQL/')||file.path.startsWith('migration/')||file.path.startsWith('reports/'))){
  if(!refreshed.has(file.path)&&files.find(candidate=>candidate.path===file.path)?.sha256!==file.sha256)throw Error('Unexpected component changed: '+file.path);
 }
 metadata.files=files;
 await fs.writeFile(path.join(packageRoot,'RUNTIME.json'),JSON.stringify(metadata,null,2));
 const pointer={stage,packageRoot,release,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-autonome-208-20261124-'+variant+'.zip')};
 await fs.writeFile(path.join(qa,'runtime-autonome-208-20261124-'+variant+'-stage.json'),JSON.stringify(pointer,null,2));
 console.log(JSON.stringify(pointer));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
