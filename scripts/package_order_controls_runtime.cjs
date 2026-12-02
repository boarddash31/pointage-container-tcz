'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const release='zps-ordres-n4-echeance-20261125-v11';
async function main(){
 const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
 const sourceInfo=JSON.parse((await fs.readFile(path.join(qa,'runtime-controle-navis-v10-stage.json'),'utf8')).replace(/^\uFEFF/,''));
 const source=await fs.realpath(sourceInfo.packageRoot),relative=path.relative(await fs.realpath(qa),source);
 if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('QA source required');
 const metadata=JSON.parse(await fs.readFile(path.join(source,'RUNTIME.json'),'utf8'));
 if(metadata.release!=='zps-controle-navis-20261125-v10')throw Error('Verified V10 required');
 for(const entry of metadata.files){
  if(entry.path.includes('..')||entry.path.includes('\\')||path.isAbsolute(entry.path))throw Error('Invalid base manifest path');
  if(hash(await fs.readFile(path.join(source,entry.path)))!==entry.sha256)throw Error('Base changed: '+entry.path);
 }
 for(const [file,proof] of [['order-controls-v11-tests.log','+47: All tests passed!'],['order-controls-v11-node-tests.log','# pass 47'],['order-controls-v11-build.log','Built build']]){
  const bytes=await fs.readFile(path.join(qa,file));if(!bytes.toString(bytes[0]===255?'utf16le':'utf8').includes(proof))throw Error('Validation required: '+file);
 }
 const stage=await fs.mkdtemp(path.join(qa,'runtime-ordres-n4-v11-')),packageRoot=path.join(stage,'ZENATA-RUNTIME-AUTONOME');
 await fs.cp(source,packageRoot,{recursive:true,errorOnExist:true,force:false,filter:file=>{
  const name=path.relative(source,file).split(path.sep).join('/');return name!=='web'&&!name.startsWith('web/');
 }});
 const refreshed=new Set();
 async function copy(file,dest){await fs.mkdir(path.dirname(path.join(packageRoot,dest)),{recursive:true});await fs.copyFile(path.join(root,file),path.join(packageRoot,dest));refreshed.add(dest);}
 for(const file of ['Pointage.Api/OrderEndpoints.cs','Pointage.Api/OrderIso.cs','Pointage.Api/Program.cs','Pointage.Setup/Program.cs','Pointage.Checks/Program.cs'])await copy('backend/'+file,'backend/'+file);
 await copy('migration/sqlserver/025_order_controls.sql','migration/sqlserver/025_order_controls.sql');
 await copy('migration/sqlserver/deployment/25_CONTROLER_ORDRES_ISO_ECHEANCE.sql','SQL/25_CONTROLER_ORDRES_ISO_ECHEANCE.sql');
 await copy('integrations/reference/order-iso.json','REFERENCE/order-iso.json');
 await copy('deployment/windows/verifier-runtime-sql.cjs','verifier-runtime-sql.cjs');
 const omitted=new Set(['downloads','_worker.js','_headers','_redirects','web.config','dashboard.html','release.json']);
 await fs.cp(path.join(root,'app/build/web'),path.join(packageRoot,'web'),{recursive:true,filter:file=>!path.basename(file).startsWith('.')&&!omitted.has(path.basename(file))&&!/\.(map|apk)$/i.test(file)});
 const mainHash=hash(await fs.readFile(path.join(packageRoot,'web/main.dart.js')));
 if(mainHash===metadata.main_sha256)throw Error('Updated web build required');
 if((await fs.readFile(path.join(packageRoot,'web/main.dart.js'),'utf8')).includes('iparzfqxopcvwqelxlad'))throw Error('SQL web build required');
 let bootstrap=await fs.readFile(path.join(packageRoot,'web/flutter_bootstrap.js'),'utf8');
 if(!bootstrap.includes("const release = 'zps-shift-reports-20261120';")||!bootstrap.includes('"mainJsPath":"main.dart.js"'))throw Error('Unexpected Flutter bootstrap');
 const mainName='main.'+mainHash.slice(0,16)+'.dart.js',bootstrapName='flutter_bootstrap.'+release+'.js';
 bootstrap=bootstrap.replaceAll('zps-shift-reports-20261120',release).replace('"mainJsPath":"main.dart.js"','"mainJsPath":"'+mainName+'"');
 await fs.copyFile(path.join(packageRoot,'web/main.dart.js'),path.join(packageRoot,'web',mainName));
 for(const name of ['flutter_bootstrap.js',bootstrapName])await fs.writeFile(path.join(packageRoot,'web',name),bootstrap);
 const indexFile=path.join(packageRoot,'web/index.html');await fs.writeFile(indexFile,(await fs.readFile(indexFile,'utf8')).replaceAll('zps-shift-reports-20261120',release).replaceAll('flutter_bootstrap.js',bootstrapName));
 const info={release,backend:'sqlserver',main_sha256:mainHash,required_schema:6,preparedOn:'2026-11-25',httpEnabled:true,
  navisReceiptCheck:'navis-receipt-check-20261125-v1',orderControls:'order-controls-20261125-v11',navisIsoPolicy:'exact-order-match',
  isoCatalogueVersion:'zenata-order-iso-v1',orderDeadline:'inclusive-Morocco-calendar-day',newOrderDeadlineRequired:true,legacyOrderDateBackfill:false,
  report_json_contract:'sql-json-stream-v2',clientFreepoolTemplate:'client-eight-columns-v1',webTestsPassed:47,nodeTestsPassed:47,
  backendCompiledLocally:false,sqlExecutedLocally:false,remoteDeployment:false};
 await fs.writeFile(path.join(packageRoot,'web/release.json'),JSON.stringify(info,null,2));
 const guide=`ZENATA - ORDRES, DATE LIMITE ET N4 - V11 - 25/11/2026

CE DOSSIER COMPLET REMPLACE LA V10
Le batch Navis distinct reste necessaire. Votre premier import est deja
effectue. Cette mise a jour n'importe aucune donnee Supabase.

MISE A JOUR SUR208
1. Arreter l'ancien lanceur avec Ctrl+C et conserver une copie du dossier
   actuel avant les remplacements.
2. Copier TOUT le CONTENU de ZENATA-RUNTIME-AUTONOME dans votre dossier
   habituel, accepter les remplacements SANS vider le dossier.
   Conserver .state, api\\appsettings.Local.json et le meme compte Windows.
3. Lancer DEMARRER-ZENATA.cmd. La compilation .NET et les correctifs SQL24
   et25 sont automatiques. Aucun script SQL15/16 a rejouer manuellement.
4. Ouvrir http://172.17.18.208:9091/ et faire Ctrl+F5.

CREER UN EDO OU UN ERO
- Reference unique, armateur commun, date limite, puis articles ISO/quantite.
- Un seul armateur pour tous les articles. Il se choisit au niveau de
  l'ordre, plus sur chaque article. Changer cet armateur avant utilisation
  actualise tous les articles ; apres utilisation, la ligne est verrouillee.
- La date limite est OBLIGATOIRE pour creer un EDO comme un ERO.
  Elle se choisit dans le calendrier, et reste modifiable via Modifier.
  Un nouvel ordre ne peut pas etre cree avec une date deja depassee.
- L'ordre reste utilisable jusqu'a la fin du jour choisi, heure du Maroc.
  Le serveur bloque ensuite les nouvelles restitutions/livraisons, ainsi
  que la prise et la sortie chargee d'une visite deja ouverte.
  Annulation et sortie a vide restent possibles.
- Les anciens ordres gardent leur date vide lors de l'installation.
  Renseigner leur date lors de leur prochaine modification dans le formulaire.
- Les anciens ordres multi-armateurs ne sont pas reecrits. Leurs lignes
  et leurs identites deja utilisees sont conservees. Aucun nouvel article
  n'y est ajoute ; creer un nouvel ordre par armateur si necessaire.

CATALOGUE ISO FERME
22G0,22G1,42G0,42G1,45G0,45G1,L2G1,L5G1,22R1,42R1,45R1.
Ce sont les references deja couvertes par le parametrage Freepool livre.
Choisir une valeur de la liste ; taper45H1 ou une valeur libre ne permet
pas l'enregistrement. Une extension du catalogue doit etre validee par
l'IT et livree dans une mise a jour ; les codes reconnus par N4 ne sont
pas automatiquement ajoutes a la liste autorisee Zenata.
Les ISO historiques deja utilises restent archives ; ils ne peuvent pas
etre utilises pour creer de nouvelles entrees hors du catalogue autorise.

RESTITUTION : PRE-REMPLISSAGE N4
- Choisir l'article ERO puis saisir le TC, ou saisir le TC avant de choisir
  son ERO. Pour un TC connu du referentiel importe, la ligne ET l'ISO N4
  renseignent automatiquement les champs de restitution, en lecture seule.
- L'ERO choisi n'est pas modifie automatiquement. Si sa ligne ou son ISO
  ne correspondent pas au TC N4, choisir un article ERO correspondant.
- Le controle porte sur l'armateur, la longueur ET le code ISO complet.
  Exemple : N4=45G1 contre ERO=42G1 est bloque, meme si tous deux font40 pieds.
- TC absent, armateur UNK/inactif, ISO non autorise ou ecart avec l'ERO :
  aucune restitution, aucun stock ni bon de decharge ne sont crees.
- Les deux TC d'une restitution double sont verifies independamment et
  enregistres ensemble. Un refus du second bloque toute l'operation.
- Le serveur refait les controles dans la transaction SQL, y compris si
  l'utilisateur a garde une ancienne page ou appelle l'API directement.
- Un TC connu est conserve dans le referentiel accumule apres sa sortie
  de N4. L'import ne definit pas sa date d'arrivee au stock Zenata.

MOTIFS DE REFUS
Les messages distinguent expiration, quantite epuisee, type d'ordre,
taille Twin, TC absent, TC deja en stock/visite active, armateur/ISO N4,
armateur/ISO du stock et visite deja cloturee. Un blocage administratif
de livraison affiche aussi le motif saisi par l'administrateur.

ESSAIS SUR208
Creer un EDO puis un ERO avec une date valide et deux ISO differents :
les deux articles doivent partager le meme armateur.
Verifier qu'une saisie libre45H1 et une date de creation passee sont refusees.
Renseigner un TC N4 : ses ligne/ISO doivent apparaitre ; verifier le bon ERO.
Tester un mauvais armateur/ISO, un ordre expire et un second TC invalide :
aucun mouvement ne doit etre cree. Tester ensuite une restitution conforme.

VALIDATION LOCALE
47 tests Flutter et47 tests Node reussis ; compilation web SQL reussie.
Les tests Node des scripts SQL verifient le contrat et les protections.
Le SDK .NET n'est pas present sur le poste de preparation : compilation
.NET et analyse de syntaxe SQL sont faites sur208 au premier lancement.
Les essais metier natifs SQL restent a faire sur votre serveur.
Aucun deploiement distant, appel SQL de production ou e-mail reel effectue.
Les rapports Freepool, programmations, SMTP, comptes et donnees existants
sont conserves. Aucun secret ni ligne du referentiel Navis dans ce dossier.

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
 const output={stage,packageRoot,release,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-ordres-n4-v11-20261125.zip')};
 await fs.writeFile(path.join(qa,'runtime-ordres-n4-v11-stage.json'),JSON.stringify(output,null,2));console.log(JSON.stringify(output));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
