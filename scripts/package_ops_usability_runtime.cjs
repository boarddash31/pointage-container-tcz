'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {relocateSetup,relocateNodeHost,relocateChecks}=require('./package_clean_runtime.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),release='zps-retours-ops-20261202-v14';
async function main(){
 const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
 const previous=JSON.parse(await fs.readFile(path.join(qa,'runtime-gate-v13-stage.json'),'utf8'));
 const base=await fs.realpath(previous.packageRoot);if(path.relative(await fs.realpath(qa),base).startsWith('..'))throw Error('QA base required');
 const metadata=JSON.parse(await fs.readFile(path.join(base,'_interne/RUNTIME.json'),'utf8'));
 if(metadata.layout!=='clean-v1'||metadata.release!=='zps-agent-gate-saisie-20261130-v13')throw Error('Verified clean V13 required');
 for(const file of metadata.files){if(file.path.includes('..')||file.path.includes('\\')||path.isAbsolute(file.path))throw Error('Invalid manifest');
  if(hash(await fs.readFile(path.join(base,file.path)))!==file.sha256)throw Error('Baseline modified: '+file.path);}
 for(const [file,proof] of [['ops-v14-flutter-tests.log','+64: All tests passed!'],['ops-v14-node-tests.log','# pass 50'],['ops-v14-build.log','Built build']]){
  const b=await fs.readFile(path.join(qa,file));if(!b.toString(b[0]===255?'utf16le':'utf8').includes(proof))throw Error('Validation required: '+file);
 }
 const stage=await fs.mkdtemp(path.join(qa,'runtime-ops-v14-')),packageRoot=path.join(stage,'ZENATA');
 await fs.cp(base,packageRoot,{recursive:true,filter:file=>path.relative(base,file).split(path.sep)[0]!=='web'});
 const add=async(name,b)=>{await fs.mkdir(path.dirname(path.join(packageRoot,name)),{recursive:true});await fs.writeFile(path.join(packageRoot,name),b);};
 const copy=async(from,to)=>add(to,await fs.readFile(path.join(root,from)));
 const launcher=await fs.readFile(path.join(packageRoot,'DEMARRER-ZENATA.cmd'),'utf8');if(!launcher.includes('echo ZENATA - Version13'))throw Error('Unexpected launcher');
 await add('DEMARRER-ZENATA.cmd',launcher.replace('echo ZENATA - Version13','echo ZENATA - Version14'));
 for(const project of ['Pointage.Api','Pointage.Setup','Pointage.Checks'])for(const entry of await fs.readdir(path.join(root,'backend',project),{withFileTypes:true})){
  if(!entry.isFile()||!(/\.(cs|csproj)$/.test(entry.name)||entry.name==='appsettings.json'))continue;
  let b=await fs.readFile(path.join(root,'backend',project,entry.name));
  if(project==='Pointage.Setup'&&entry.name==='Program.cs')b=Buffer.from(relocateSetup(b.toString('utf8')));
  if(project==='Pointage.Api'&&entry.name==='NodeRuntimeService.cs')b=Buffer.from(relocateNodeHost(b.toString('utf8')));
  if(project==='Pointage.Checks'&&entry.name==='Program.cs')b=Buffer.from(relocateChecks(b.toString('utf8')));
  await add('_interne/backend/'+project+'/'+entry.name,b);
 }
 await copy('deployment/windows/clean/preparer-runtime.cjs','_interne/preparer-runtime.cjs');
 await copy('migration/sqlserver/deployment/28_AJUSTEMENTS_OPS.sql','_interne/SQL/28_AJUSTEMENTS_OPS.sql');
 const omitted=new Set(['downloads','_worker.js','_headers','_redirects','web.config','dashboard.html','release.json']);
 await fs.cp(path.join(root,'app/build/web'),path.join(packageRoot,'web'),{recursive:true,filter:file=>!path.basename(file).startsWith('.')&&!omitted.has(path.basename(file))&&!/\.(map|apk)$/i.test(file)});
 const mainHash=hash(await fs.readFile(path.join(packageRoot,'web/main.dart.js')));if(mainHash===metadata.main_sha256)throw Error('Rebuild web first');
 if((await fs.readFile(path.join(packageRoot,'web/main.dart.js'),'utf8')).includes('iparzfqxopcvwqelxlad'))throw Error('SQL web required');
 let bootstrap=await fs.readFile(path.join(packageRoot,'web/flutter_bootstrap.js'),'utf8');
 if(!bootstrap.includes("const release = 'zps-shift-reports-20261120';")||!bootstrap.includes('"mainJsPath":"main.dart.js"'))throw Error('Unexpected bootstrap');
 const mainName='main.'+mainHash.slice(0,16)+'.dart.js',bootstrapName='flutter_bootstrap.'+release+'.js';
 bootstrap=bootstrap.replaceAll('zps-shift-reports-20261120',release).replace('"mainJsPath":"main.dart.js"','"mainJsPath":"'+mainName+'"');
 await fs.copyFile(path.join(packageRoot,'web/main.dart.js'),path.join(packageRoot,'web',mainName));
 for(const name of ['flutter_bootstrap.js',bootstrapName])await add('web/'+name,bootstrap);
 const index=path.join(packageRoot,'web/index.html');await fs.writeFile(index,(await fs.readFile(index,'utf8')).replaceAll('zps-shift-reports-20261120',release).replaceAll('flutter_bootstrap.js',bootstrapName));
 const info={release,backend:'sqlserver',main_sha256:mainHash,preparedOn:'2026-12-02',manualReceiptWithoutN4:true,
  inlineReferences:true,newUiSections:false,gateProfile:'entry-and-exit',opsUsability:true,webTestsPassed:64,nodeTestsPassed:50,nativeBackendValidation:'on208-first-start'};
 await add('web/release.json',JSON.stringify(info,null,2));
 const guide=`ZENATA V14 - RETOURS OPERATIONS - 02/12/2026

Adresse : http://172.17.18.208:9091/
Un seul lanceur principal : DEMARRER-ZENATA.cmd.

INSTALLATION SUR208
1. Arreter Zenata, l'API HTTP CODECO et la passerelle JMS. Garder une sauvegarde
   du dossier actuel et une sauvegarde SQL de toszps.
2. Copier le contenu du dossier ZENATA fourni dans votre dossier ZENATA actuel.
   Remplacer les fichiers sans vider le dossier. Conserver .state et
   api\\appsettings.Local.json. Utiliser le meme compte Windows sur208.
   Dans un dossier neuf, recopier uniquement ces deux elements prives.
3. Lancer DEMARRER-ZENATA.cmd. Compilation et controles.NET/SQL automatiques
   avec le SDK10 deja installe sur208. SQL28 est applique automatiquement.
   Aucun script manuel15/16 et aucun import Supabase.
4. Garder la console ouverte. Dans le navigateur, faire Ctrl+F5.
5. Relancer EDI\\DEMARRER-CODECO.cmd puis votre passerelle JMS existante.
   Jeton, topics, relais SMTP et terminalZPS conserves.

CHANGEMENTS
- Un seul champ par numero de conteneur. Selection par curseur, Ctrl+A,
  effacement de la selection et Ctrl+C/X/V. Les deux TC restent independants.
- A la saisie d'un numero valide, pop-up Navis : compatible, incompatible,
  connu sans ERO selectionne, ou TC absent. Pour un absent, la fiche n'est
  effectivement creee qu'apres validation de la restitution.
- ISO et ligne restent coherents avec l'ERO ; saisie directe des nouvelles
  references et controles N4 connus conserves. Aucun nouvel ecran.
- Apres enregistrement, la confirmation apparait AVANT toute impression ou
  ouverture de fichier. Deux actions : Lancer l'impression, Telecharger le PDF.
  Annuler une impression ne lance pas un telechargement de remplacement.
- Historique : identifiant de connexion de l'agent, avec son nom en repli.
  Bon de sortie : agent lisible et donnees conteneurs sans prefixe TC1/TC2.
- Profil manutention retire des formulaires et permissions. Anciens comptes
  manutention convertis en Agent Gate, avec audit ; aucun mot de passe change.
- Admin : bouton Supprimer sur chaque compte, avec confirmation. Le compte
  disparait de la liste et perd son acces ; ses operations, nom et identifiant
  restent conserves pour l'historique. Il ne peut pas etre reactive par erreur.
  Votre propre compte et le dernier administrateur actif sont proteges.
- Les services de rapports/CODECO selectionnent un administrateur actif si
  l'ancien compte technique de reference a ete supprime. Cle technique inchangee.
- Creer un ERO/EDO est place a cote de la recherche. Cliquer la carte ou
  l'article le selectionne. Si plusieurs articles sont disponibles, choisir
  l'article dans la liste proposee. Les articles expires/epuises restent bloques.

VERIFICATION METIER
1. TC N4 conforme puis TC absent : verifier les pop-ups et les donnees ERO.
2. Coller un numero complet, selectionner une partie, effacer ; tester Twin.
3. Enregistrer une restitution : seule la confirmation doit s'ouvrir.
   Imprimer depuis cette fenetre puis verifier nom agent et stock immediat.
4. Livrer un TC du stock : verifier le bon sansTC1 et le nom de connexion.
5. Choisir un ERO par sa carte et creer un ordre a cote de la recherche.
6. Depuis un admin, supprimer un compte d'essai. Verifier refus de connexion,
   disparition de la liste et maintien de son nom dans l'historique.

64 tests Flutter et50 tests Node reussis localement. Web SQL compile.
Les controles de compilation.NET et syntaxe SQL seront executes sur208 au
premier lancement ; aucun SDK.NET local. Les parcours SQL natifs restent
a verifier sur208. Aucune modification de production par la preparation.
Version : ${release}
`;
 await add('LIRE-MOI.txt',guide.replaceAll('\n','\r\n'));
 const files=[];async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){if(e.isSymbolicLink())throw Error('Symlink refused');
  const p=path.join(dir,e.name),name=path.relative(packageRoot,p).split(path.sep).join('/');if(e.isDirectory())await walk(p);else if(name!=='_interne/RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(p))});}}
 await walk(packageRoot);if(files.some(f=>/(^|\/)(\.state|node_modules|SOURCE|TESTS-FICTIFS)(\/|$)|appsettings\.(Local|Production)\.json$|\.secret$|\.bak$/i.test(f.path)))throw Error('Private/legacy file refused');
 Object.assign(metadata,info,{layout:'clean-v1',packagingRevision:'v14-propre-1',activeSql:[...metadata.activeSql,'28_AJUSTEMENTS_OPS.sql'],files:files.sort((a,b)=>a.path.localeCompare(b.path))});
 await add('_interne/RUNTIME.json',JSON.stringify(metadata,null,2));
 const result={stage,packageRoot,release,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-v14-propre-208-20261202.zip')};
 await fs.writeFile(path.join(qa,'runtime-ops-v14-stage.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});module.exports={main};
