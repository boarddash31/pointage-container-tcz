'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const helper=require('../deployment/windows/clean/preparer-runtime.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const uiRevision='zps-freepool-branding-20261211-v14-3';
async function main(){
 const root=path.resolve(__dirname,'..'),qa=await fs.realpath(path.join(root,'.qa'));
 const previous=JSON.parse(await fs.readFile(path.join(qa,'runtime-mail-topic-stage.json'),'utf8'));
 const base=await fs.realpath(previous.packageRoot);
 if(path.relative(qa,base).startsWith('..'))throw Error('QA baseline required');
 const m=helper.verify(base);
 if(m.packagingRevision!=='v14-propre-jms-4-mail-topic-zenata')throw Error('Current SMTP/JMS baseline required');
 for(const [file,proof] of [['freepool-branding-20261211-flutter-tests.log','+42: All tests passed!'],['freepool-branding-20261211-node-tests.log','# pass 44'],['freepool-branding-20261211-build.log','Built build']]){
  const b=await fs.readFile(path.join(qa,file));
  if(!b.toString(b[0]===255?'utf16le':'utf8').includes(proof))throw Error('Validation required: '+file);
 }
 const stage=await fs.mkdtemp(path.join(qa,'runtime-freepool-branding-')),packageRoot=path.join(stage,'ZENATA');
 const add=async(name,b)=>{const file=path.join(packageRoot,name);await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,b);};
 for(const f of m.files.filter(f=>!f.path.startsWith('web/')))await add(f.path,await fs.readFile(path.join(base,f.path)));
 for(const name of ['workbook.cjs','client-freepool.cjs','freepool-template.json'])await add('_interne/reports/'+name,await fs.readFile(path.join(root,'integrations/reports',name)));
 const omitted=new Set(['downloads','_worker.js','_headers','_redirects','web.config','dashboard.html','release.json']);
 await fs.cp(path.join(root,'app/build/web'),path.join(packageRoot,'web'),{recursive:true,filter:file=>!path.basename(file).startsWith('.')&&!omitted.has(path.basename(file))&&!/\.(map|apk)$/i.test(file)});
 const main=await fs.readFile(path.join(packageRoot,'web/main.dart.js')),mainHash=hash(main);
 if(mainHash===m.main_sha256||main.includes(Buffer.from('iparzfqxopcvwqelxlad')))throw Error('New SQL web required');
 for(const text of ['ZENATA_MACAS_EMPTY@marsamaroc.co.ma','172.17.18.57','TC absent dans N4','Zenata Port Sec - Parc de conteneurs vides','AUTRES CONTENEURS'])if(!main.includes(Buffer.from(text)))throw Error('Expected UI missing: '+text);
 let bootstrap=await fs.readFile(path.join(packageRoot,'web/flutter_bootstrap.js'),'utf8');
 if(!bootstrap.includes("const release = 'zps-shift-reports-20261120';")||!bootstrap.includes('"mainJsPath":"main.dart.js"'))throw Error('Unexpected bootstrap');
 const mainName='main.'+mainHash.slice(0,16)+'.dart.js',bootstrapName='flutter_bootstrap.'+uiRevision+'.js';
 bootstrap=bootstrap.replaceAll('zps-shift-reports-20261120',uiRevision).replace('"mainJsPath":"main.dart.js"','"mainJsPath":"'+mainName+'"');
 await add('web/'+mainName,main);for(const name of ['flutter_bootstrap.js',bootstrapName])await add('web/'+name,bootstrap);
 const index=path.join(packageRoot,'web/index.html');await fs.writeFile(index,(await fs.readFile(index,'utf8')).replaceAll('zps-shift-reports-20261120',uiRevision).replaceAll('flutter_bootstrap.js',bootstrapName));
 const web=JSON.parse(await fs.readFile(path.join(base,'web/release.json'),'utf8'));
 Object.assign(web,{uiRevision,preparedOn:'2026-12-11',main_sha256:mainHash,webTestsPassed:42,nodeTestsPassed:44});
 await add('web/release.json',JSON.stringify(web,null,2));
 const instructions=[
  'ZENATA V14 - FREEPOOL ET BONS - 11/12/2026','',
  'Application : http://172.17.18.208:9091/','',
  'INSTALLATION',
  '1. Arreter application, API HTTP CODECO et passerelle JMS. Sauvegarder le dossier actuel.',
  '2. Copier le contenu de ce dossier ZENATA dans le dossier actuel sans le vider.',
  '   Conserver .state, api\\appsettings.Local.json et EDI\\JMS\\gateway.properties.',
  '   Conserver le meme compte Windows, les mots de passe et les jetons existants.',
  '3. Lancer DEMARRER-ZENATA.cmd puis Ctrl+F5 dans le navigateur.',
  '   Aucun nouveau script SQL, aucune importation. Le backend.NET est identique.',
  '   Les donnees, comptes, rapports programmes et historiques sont conserves.','',
  'FREEPOOL ET EXCEL AUTOMATIQUES',
  'La colonne Non classes est supprimee du recapitulatif.',
  'Tous les conteneurs de longueur connue participent au total EVP, meme sans categorie.',
  'Facteurs habituels : 20 pieds = 1 EVP ; 40 pieds = 2 EVP.',
  'Les formats45 sont traites comme40 selon la regle OPS ; les regles datees existantes restent prioritaires.',
  'Les types identifiables rejoignent leur onglet ; les autres restent dans AUTRES CONTENEURS.',
  'Une longueur reellement inconnue reste a verifier, sans inventer un EVP.',
  'Le filtre armateur, les dates et les heures des conteneurs restent presents.',
  'Meme calcul pour Exporter XLSX, Apercu Excel et les pieces jointes automatiques.','',
  'BONS',
  'Logo agrandi sur les bons d entree, de decharge, de charge et de sortie.',
  'Pied de page : Zenata Port Sec - Parc de conteneurs vides.',
  'Formats A5 et nombre d exemplaires conserves.','',
  'BOITE E-MAIL ZENATA',
  'Si la nouvelle boite n a pas encore ete enregistree : Rapports programmes > Configuration e-mail',
  '> Utiliser la boite Zenata. SMTP172.17.18.57 ; port25 ; STARTTLS.',
  'Expediteur : ZENATA_MACAS_EMPTY@marsamaroc.co.ma ; identifiant : Intra\\ZEN_MCS_EMPTY.',
  'Saisir localement le mot de passe recu par SMS, puis Enregistrer et tester vers votre adresse.',
  'Aucun secret fourni dans ce paquet. Les destinataires restent en copie cachee (CCI).','',
  'CODECO',
  '4. Lancer EDI\\DEMARRER-CODECO.cmd avec le jeton HTTP habituel.',
  '5. Lancer EDI\\DEMARRER-PASSERELLE-JMS.cmd avec les identifiants JMS habituels et le meme jeton.',
  '   Garder les consoles ouvertes ; Java17+ deja installe est requis.',
  'Requete : '+m.jmsRequestTopic,
  'Reponse : logistic/containerDepartureConfirmationMessage/xmlContainerDepartureConfirmationMessageTopic',
  'Le topic Zenata et la souscription existante sont conserves si deja configures.',
  'Si ancien topic : migration locale vers le topic Zenata et une souscription dediee.',
  'Aucun ancien abonnement supprime. Traitement du backlog ancien a convenir avec EDI.','',
  'VALIDATION',
  '42 tests Flutter et44 tests Node locaux reussis. Web SQL recompile ; SQL et sources.NET inchanges.',
  'Aucun appel a la production, aucun e-mail et aucun message JMS envoyes par cette preparation.',
  'UI : '+uiRevision,'',
 ].join('\r\n');
 await add('LIRE-MOI.txt',instructions);
 const allowed=new Set(['LIRE-MOI.txt','_interne/reports/workbook.cjs','_interne/reports/client-freepool.cjs','_interne/reports/freepool-template.json']);
 for(const f of m.files.filter(f=>!f.path.startsWith('web/')&&!allowed.has(f.path)))if(hash(await fs.readFile(path.join(packageRoot,f.path)))!==f.sha256)throw Error('Unexpected payload change: '+f.path);
 const files=[];async function walk(dir){for(const entry of await fs.readdir(dir,{withFileTypes:true})){
  if(entry.isSymbolicLink())throw Error('Symlink refused');const file=path.join(dir,entry.name),name=path.relative(packageRoot,file).split(path.sep).join('/');
  if(entry.isDirectory())await walk(file);else if(name!=='_interne/RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(file))});
 }}await walk(packageRoot);
 if(files.some(f=>/(^|\/)(\.state|logs|node_modules)(\/|$)|gateway\.properties$|appsettings\.(Local|Production)\.json$|\.secret$|\.bak$/i.test(f.path)))throw Error('Private file refused');
 Object.assign(m,{uiRevision,preparedOn:'2026-12-11',packagingRevision:'v14-propre-jms-5-freepool-bons',main_sha256:mainHash,webTestsPassed:42,nodeTestsPassed:44,files:files.sort((a,b)=>a.path.localeCompare(b.path))});
 await add('_interne/RUNTIME.json',JSON.stringify(m,null,2));helper.verify(packageRoot);
 if(helper.sourceFingerprint(packageRoot)!==helper.sourceFingerprint(base))throw Error('Unexpected native source change');
 const result={stage,packageRoot,release:m.release,uiRevision,packagingRevision:m.packagingRevision,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-freepool-bons-208-20261211.zip')};
 await fs.writeFile(path.join(qa,'runtime-freepool-branding-stage.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
module.exports={main};if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
