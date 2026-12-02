'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {relocateSetup,relocateNodeHost,relocateChecks}=require('./package_clean_runtime.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),release='zps-agent-gate-saisie-20261130-v13';
async function main(){
 const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
 const previous=JSON.parse(await fs.readFile(path.join(qa,'runtime-v12-propre-stage.json'),'utf8'));
 const base=await fs.realpath(previous.packageRoot);if(path.relative(await fs.realpath(qa),base).startsWith('..'))throw Error('QA base required');
 const metadata=JSON.parse(await fs.readFile(path.join(base,'_interne/RUNTIME.json'),'utf8'));
 if(metadata.layout!=='clean-v1'||metadata.release!=='zps-politique-ops-20261127-v12')throw Error('Verified clean V12 required');
 for(const f of metadata.files){if(f.path.includes('..')||f.path.includes('\\')||path.isAbsolute(f.path))throw Error('Invalid manifest path');
  if(hash(await fs.readFile(path.join(base,f.path)))!==f.sha256)throw Error('Base changed: '+f.path);}
 for(const [file,proof] of [['gate-v13-flutter-tests.log','+62: All tests passed!'],['gate-v13-manual-ui-tests.log','All tests passed!'],['gate-v13-node-tests.log','# pass 44'],['gate-v13-build.log','Built build']]){
  const bytes=await fs.readFile(path.join(qa,file));if(!bytes.toString(bytes[0]===255?'utf16le':'utf8').includes(proof))throw Error('Validation required: '+file);
 }
 const stage=await fs.mkdtemp(path.join(qa,'runtime-gate-v13-')),packageRoot=path.join(stage,'ZENATA');
 await fs.cp(base,packageRoot,{recursive:true,filter:file=>path.relative(base,file).split(path.sep)[0]!=='web'});
 const add=async(name,b)=>{await fs.mkdir(path.dirname(path.join(packageRoot,name)),{recursive:true});await fs.writeFile(path.join(packageRoot,name),b);};
 const copy=async(from,to)=>add(to,await fs.readFile(path.join(root,from)));
 const launcher=await fs.readFile(path.join(packageRoot,'DEMARRER-ZENATA.cmd'),'utf8');
 if(!launcher.includes('echo ZENATA - Version12'))throw Error('Unexpected launcher version');
 await add('DEMARRER-ZENATA.cmd',launcher.replace('echo ZENATA - Version12','echo ZENATA - Version13'));
 for(const project of ['Pointage.Api','Pointage.Setup','Pointage.Checks'])for(const entry of await fs.readdir(path.join(root,'backend',project),{withFileTypes:true})){
  if(!entry.isFile()||!(/\.(cs|csproj)$/.test(entry.name)||entry.name==='appsettings.json'))continue;
  let b=await fs.readFile(path.join(root,'backend',project,entry.name));
  if(project==='Pointage.Setup'&&entry.name==='Program.cs')b=Buffer.from(relocateSetup(b.toString('utf8')));
  if(project==='Pointage.Api'&&entry.name==='NodeRuntimeService.cs')b=Buffer.from(relocateNodeHost(b.toString('utf8')));
  if(project==='Pointage.Checks'&&entry.name==='Program.cs')b=Buffer.from(relocateChecks(b.toString('utf8')));
  await add('_interne/backend/'+project+'/'+entry.name,b);
 }
 await copy('deployment/windows/clean/preparer-runtime.cjs','_interne/preparer-runtime.cjs');
 await copy('migration/sqlserver/deployment/27_AGENT_GATE_SAISIE_DIRECTE.sql','_interne/SQL/27_AGENT_GATE_SAISIE_DIRECTE.sql');
 for(const file of ['workbook.cjs','client-freepool.cjs'])await copy('integrations/reports/'+file,'_interne/reports/'+file);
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
 const info={release,backend:'sqlserver',main_sha256:mainHash,preparedOn:'2026-11-30',manualReceiptWithoutN4:true,
  inlineReferences:true,newUiSections:false,gateProfile:'entry-and-exit',webTestsPassed:63,nodeTestsPassed:44,nativeBackendValidation:'on208-first-start'};
 await add('web/release.json',JSON.stringify(info,null,2));
 const guide=`ZENATA V13 - AGENT GATE ET SAISIE DIRECTE - 30/11/2026

Une seule application, un seul lanceur : DEMARRER-ZENATA.cmd.
Adresse : http://172.17.18.208:9091/
Aucune nouvelle rubrique dans l'application.

MISE A JOUR DE L'INSTALLATION EXISTANTE
1. Arreter Zenata, l'API HTTP CODECO et la passerelle JMS. Conserver une
   sauvegarde du dossier actuel et une sauvegarde SQL toszps.
2. Copier le CONTENU de ce dossier ZENATA dans votre dossier ZENATA actuel.
   Accepter les remplacements sans vider le dossier. Conserver .state,
   api\\appsettings.Local.json et le meme compte Windows sur208.
   Si vous utilisez un nouveau dossier, recopier seulement ces elements prives.
3. Lancer DEMARRER-ZENATA.cmd. Compilation et installation SQL27 automatiques
   avec le SDK.NET10 deja present sur208. Garder la console ouverte.
4. Ctrl+F5 dans le navigateur pour charger la V13 et les nouveaux droits.
5. Relancer EDI\\DEMARRER-CODECO.cmd puis la passerelle JMS existante.
   Les identifiants, topics et terminalZPS ne changent pas.

SAISIE DU CONTENEUR
- Restitution d'un TC absent de N4 : ISO et ligne maritime sont saisissables
  directement dans les champs existants. La fiche TC est creee lors de la
  restitution validee. Aucun nouvel ecran de referentiels.
- Les champs restent coherents avec l'article ERO selectionne. Une saisie
  differente de l'ERO est refusee ; choisir ou creer l'ERO correspondant.
- Pour une nouvelle ligne ou un nouveau code ISO, les formulaires ERO/EDO
  existants acceptent aussi la saisie directe. Les references manquantes sont
  creees dans la meme transaction que l'ordre ; pas de creation partielle en echec.
- La ligne est un code de2 a64 lettres/chiffres/tirets/underscore. Son nom
  initial reprend ce code. Un code ISO comprend4 caracteres ; la longueur et
  le type doivent etre identifiables (20/40/45 pieds, DV/RE/CF/OT/TK).
  Par exemple42G1 et45H1 peuvent etre saisis sans mise a jour du catalogue web.
- Si le TC est connu dans N4, ses informations restent reprises et controlees.
  Si N4 n'a pas le TC mais qu'une fiche locale existe, son identite est controlee.
- Quotas, dates, doublons, conteneurs en stock et blocages restent controles.
  Les deux conteneurs sont controles dans la meme transaction.

PROFIL AGENT GATE
- Agent Gate remplace les profils separes Entree et Sortie dans les formulaires.
- Les comptes existants ayant un des deux droits recoivent automatiquement
  les deux. Comptes, mots de passe, identites et historiques sont conserves.
- Aucune attribution automatique du role Administrateur.
- Creation des comptes toujours reservee a l'administrateur.

STOCK ET RAPPORTS
La creation d'un ordre ou d'un ISO n'ajoute aucun conteneur au stock.
Le stock commence avec la restitution et son bon de decharge. La livraison
reste reservee aux TC disponibles au stock Zenata.
Les nouveaux ISO sont classes aussi dans les exports Freepool et les pieces
jointes automatiques, avec leur type et leur longueur. Les formats45 pieds
restent groupes comme40 pieds/2EVP selon votre regle.
Le delai24h reste suspendu et la modification transitoire des dates est conservee.

ESSAIS SUR208
1. Compte auparavant Entree ou Sortie : verifier les deux onglets et le profilGate.
2. Dans un ERO, saisir un nouveau code de ligne et un ISO reconnu42G1/45H1.
3. Restituer un TC valide absent de N4, avec les memes ISO/ligne que l'ERO.
   Verifier fiche TC, bon de decharge et stock immediat.
4. Verifier qu'un TC N4 avec mauvais ISO/armateur et une seconde restitution
   du meme TC sont toujours refuses. Tester aussi un second TC invalide enTwin.
5. Verifier le classement des nouveaux ISO dans le Freepool et un apercu programme.

63 tests Flutter et44 tests Node reussis localement. Web SQL compile.
Compilation.NET, analyse syntaxe SQL et essais metier natifs a effectuer
sur208. Aucun appel SQL de production ni envoi e-mail/JMS par la preparation.
Version : ${release}
`;
 await add('LIRE-MOI.txt',guide.replaceAll('\n','\r\n'));
 const files=[];async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){if(e.isSymbolicLink())throw Error('Symlink refused');
  const p=path.join(dir,e.name),name=path.relative(packageRoot,p).split(path.sep).join('/');if(e.isDirectory())await walk(p);else if(name!=='_interne/RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(p))});}}
 await walk(packageRoot);if(files.some(f=>/(^|\/)(\.state|node_modules|SOURCE|TESTS-FICTIFS)(\/|$)|appsettings\.(Local|Production)\.json$|\.secret$|\.bak$/i.test(f.path)))throw Error('Private/legacy file refused');
 Object.assign(metadata,info,{layout:'clean-v1',packagingRevision:'v13-propre-1',activeSql:[...metadata.activeSql,'27_AGENT_GATE_SAISIE_DIRECTE.sql'],files:files.sort((a,b)=>a.path.localeCompare(b.path))});
 await add('_interne/RUNTIME.json',JSON.stringify(metadata,null,2));
 const result={stage,packageRoot,release,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-v13-propre-208-20261130.zip')};
 await fs.writeFile(path.join(qa,'runtime-gate-v13-stage.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});module.exports={main};
