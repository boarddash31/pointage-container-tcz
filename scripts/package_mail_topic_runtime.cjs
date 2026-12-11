'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),uiRevision='zps-mail-topic-20261210-v14-2';
const {requestTopic,defaultSubscription}=require('../deployment/windows/clean/preparer-jms.cjs');
async function main(){
 const root=path.resolve(__dirname,'..'),qa=await fs.realpath(path.join(root,'.qa'));
 const previous=JSON.parse(await fs.readFile(path.join(qa,'runtime-n4-message-stage.json'),'utf8'));
 const base=await fs.realpath(previous.packageRoot);if(path.relative(qa,base).startsWith('..'))throw Error('QA baseline required');
 const m=JSON.parse(await fs.readFile(path.join(base,'_interne/RUNTIME.json'),'utf8'));
 if(m.packagingRevision!=='v14-propre-jms-3-message-n4')throw Error('Verified current V14 required');
 for(const f of m.files){if(f.path.includes('..')||f.path.includes('\\')||path.isAbsolute(f.path))throw Error('Invalid manifest');if(hash(await fs.readFile(path.join(base,f.path)))!==f.sha256)throw Error('Baseline modified: '+f.path);}
 for(const [file,proof] of [['mail-topic-20261210-flutter-tests.log','+7: All tests passed!'],['mail-topic-20261210-node-tests.log','# pass 43'],['mail-topic-20261210-build.log','Built build']]){
  const b=await fs.readFile(path.join(qa,file));if(!b.toString(b[0]===255?'utf16le':'utf8').includes(proof))throw Error('Validation required: '+file);
 }
 const stage=await fs.mkdtemp(path.join(qa,'runtime-mail-topic-')),packageRoot=path.join(stage,'ZENATA');
 const add=async(name,b)=>{const p=path.join(packageRoot,name);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,b);};
 const copy=async(from,to)=>add(to,await fs.readFile(path.join(root,from)));
 for(const f of m.files.filter(f=>!f.path.startsWith('web/')))await add(f.path,await fs.readFile(path.join(base,f.path)));
 await copy('integrations/reports/store.cjs','_interne/reports/store.cjs');
 await copy('deployment/windows/clean/preparer-jms.cjs','_interne/preparer-jms.cjs');
 for(const [from,to] of [['deployment/windows/clean/DEMARRER-PASSERELLE-JMS.cmd','EDI/DEMARRER-PASSERELLE-JMS.cmd'],['integrations/codeco/windows/_JAVA.cmd','EDI/JMS/_JAVA.cmd'],['integrations/codeco/windows/1-CONFIGURER-JMS.cmd','EDI/JMS/1-CONFIGURER-JMS.cmd']]){
  await add(to,(await fs.readFile(path.join(root,from),'utf8')).replace(/\r?\n/g,'\r\n'));
 }
 await copy('integrations/codeco/windows/gateway.defaults.properties','EDI/JMS/gateway.defaults.properties');
 await add('EDI/JMS/LIRE-MOI.txt',[
  'ZENATA - CODECO JMS - CONFIGURATION10/12/2026','',
  'Demarrer l application, EDI\\DEMARRER-CODECO.cmd, puis EDI\\DEMARRER-PASSERELLE-JMS.cmd.',
  'Java17+ deja installe sur208 est requis. JAR et classes compiles sont inclus.',
  'Serveur : nsp://172.17.18.122:9000 ; ConnectionFactory : local_um.',
  'Topic requete : '+requestTopic,
  'Topic reponse : logistic/containerDepartureConfirmationMessage/xmlContainerDepartureConfirmationMessageTopic','',
  'Le lanceur cree gateway.properties si absent et met a jour un fichier existant.',
  'Seuls le topic de requete et, lors du changement de topic, le nom de souscription changent.',
  'Souscription par defaut : '+defaultSubscription,
  'L ancien abonnement durable reste sur le serveur ; le backlog ancien reste a traiter avec EDI.',
  'Aucun unsubscribe, consommation ou publication par la preparation de configuration.',
  'Parametres propres au serveur, compte JMS, client ID et topic de reponse conserves.',
  'Si le nouveau topic est deja configure, son abonnement existant est reutilise.','',
  'Arreter l ancienne passerelle avant la mise a jour. Une seule instance par client ID.',
  'Le nouveau topic doit etre publie/configure par EDI et accessible via JNDI.',
  'Test facultatif : 2-TESTER-CONNEXION-JMS.cmd ; aucun message consomme ou publie par ce test.',
  '3-DEMARRER-PASSERELLE-JMS.cmd demande LANCER et les secrets masques comme auparavant.',
  'Conserver le mot de passe JMS actuel et le meme jeton HTTP CODECO que l API.',
  'Le nouveau mot de passe de la boite e-mail ne concerne PAS le compte JMS.',
  'Journaux : EDI\\JMS\\logs. Garder la console ouverte. Ctrl+C arrete la passerelle.',
  'Gateway ready indique une connexion et un abonnement actifs ; commit confirme la publication au broker.',
  'webMethods doit ensuite confirmer conversion CODECO et reception MSC.','',
  'Reference JMS : https://javaee.github.io/javaee-spec/javadocs/javax/jms/Session.html','',
 ].join('\r\n'));
 const nested=JSON.parse(await fs.readFile(path.join(base,'EDI/JMS/INVENTORY.json'),'utf8'));
 nested.files=await Promise.all(nested.files.map(async f=>{const b=await fs.readFile(path.join(packageRoot,'EDI/JMS',f.path));return {path:f.path,bytes:b.length,sha256:hash(b)};}));
 await add('EDI/JMS/INVENTORY.json',JSON.stringify(nested,null,2));
 const omitted=new Set(['downloads','_worker.js','_headers','_redirects','web.config','dashboard.html','release.json']);
 await fs.cp(path.join(root,'app/build/web'),path.join(packageRoot,'web'),{recursive:true,filter:file=>!path.basename(file).startsWith('.')&&!omitted.has(path.basename(file))&&!/\.(map|apk)$/i.test(file)});
 const main=await fs.readFile(path.join(packageRoot,'web/main.dart.js')),mainHash=hash(main);
 if(mainHash===m.main_sha256||main.includes(Buffer.from('iparzfqxopcvwqelxlad')))throw Error('New SQL web required');
 for(const text of ['ZENATA_MACAS_EMPTY@marsamaroc.co.ma','ZEN_MCS_EMPTY','172.17.18.57','TC absent dans N4'])if(!main.includes(Buffer.from(text)))throw Error('Expected UI missing: '+text);
 let bootstrap=await fs.readFile(path.join(packageRoot,'web/flutter_bootstrap.js'),'utf8');
 if(!bootstrap.includes("const release = 'zps-shift-reports-20261120';")||!bootstrap.includes('"mainJsPath":"main.dart.js"'))throw Error('Unexpected bootstrap');
 const mainName='main.'+mainHash.slice(0,16)+'.dart.js',bootstrapName='flutter_bootstrap.'+uiRevision+'.js';
 bootstrap=bootstrap.replaceAll('zps-shift-reports-20261120',uiRevision).replace('"mainJsPath":"main.dart.js"','"mainJsPath":"'+mainName+'"');
 await add('web/'+mainName,main);for(const file of ['flutter_bootstrap.js',bootstrapName])await add('web/'+file,bootstrap);
 const index=path.join(packageRoot,'web/index.html');await fs.writeFile(index,(await fs.readFile(index,'utf8')).replaceAll('zps-shift-reports-20261120',uiRevision).replaceAll('flutter_bootstrap.js',bootstrapName));
 const smtp={host:'172.17.18.57',port:25,from:'ZENATA_MACAS_EMPTY@marsamaroc.co.ma',username:'Intra\\ZEN_MCS_EMPTY',security:'starttls',passwordIncluded:false,saveInApplicationRequired:true};
 const web=JSON.parse(await fs.readFile(path.join(base,'web/release.json'),'utf8'));
 Object.assign(web,{uiRevision,preparedOn:'2026-12-10',main_sha256:mainHash,webTestsPassed:7,nodeTestsPassed:43});await add('web/release.json',JSON.stringify(web,null,2));
 await add('LIRE-MOI.txt',[
  'ZENATA V14 - BOITE MAIL ET TOPIC CODECO ZENATA - 10/12/2026','',
  'Application : http://172.17.18.208:9091/','',
  'INSTALLATION',
  '1. Arreter application, API HTTP CODECO et passerelle JMS. Sauvegarder le dossier.',
  '2. Copier le contenu de ZENATA dans le dossier actuel sans le vider.',
  '   Conserver .state, api\\appsettings.Local.json et EDI\\JMS\\gateway.properties.',
  '   Conserver le meme compte Windows et les mots de passe/jetons actuels.',
  '3. Lancer DEMARRER-ZENATA.cmd puis Ctrl+F5 dans le navigateur.',
  '   Aucun nouveau script SQL, aucune importation, backend.NET inchange.',
  '   Les donnees, comptes, rapports programmes et historiques sont conserves.','',
  'ACTIVER LA NOUVELLE BOITE E-MAIL',
  '4. Rapports programmes > Configuration e-mail > Utiliser la boite Zenata.',
  '   Serveur SMTP : 172.17.18.57 ; port25 ; STARTTLS confirme.',
  '   Expediteur : ZENATA_MACAS_EMPTY@marsamaroc.co.ma',
  '   Identifiant : Intra\\ZEN_MCS_EMPTY',
  '   Saisir localement le mot de passe recu par SMS puis Enregistrer.',
  '   Aucun mot de passe fourni dans ce paquet, ni demande dans le chat.',
  '   Une ancienne configuration reste utilisee jusqu a cet enregistrement.',
  '   Un mot de passe existant est conserve seulement pour la meme identite SMTP.',
  '5. Utiliser Envoyer un e-mail de test vers votre propre adresse.',
  '   Verifier expedition et reception du fichier Excel avant les envois metier.',
  '   Les destinataires et leurs horaires restent ceux des rapports enregistres.',
  '   La diffusion reste en copie cachee (CCI), comme auparavant.','',
  'DEMARRER CODECO',
  '6. EDI\\DEMARRER-CODECO.cmd, avec le jeton HTTP habituel.',
  '7. EDI\\DEMARRER-PASSERELLE-JMS.cmd, avec le compte/mot de passe JMS habituels',
  '   et exactement le meme jeton HTTP. Garder les consoles ouvertes.',
  '   Le lanceur met automatiquement a jour le gateway.properties conserve.',
  '   Requete : '+requestTopic,
  '   Reponse : logistic/containerDepartureConfirmationMessage/xmlContainerDepartureConfirmationMessageTopic',
  '   Nouveau topic = nouvelle souscription durable dediee. L ancienne reste intacte.',
  '   Souscription initiale : '+defaultSubscription,
  '   Si le topic Zenata est deja configure, sa souscription est conservee.',
  '   Le serveur JMS172.17.18.122:9000, local_um et le terminalZPS restent identiques.',
  '   Le nouveau topic doit exister cote EDI avec les droits de lecture requis.',
  '   Les messages en attente sur l ancien topic sont a traiter avec EDI.',
  '   Aucun abonnement supprime et aucun message publie par la preparation locale.','',
  'VALIDATION',
  '7 tests Flutter et43 tests Node reussis localement, web SQL compile.',
  'Le SMTP et le nouveau topic doivent etre testes sur208. Aucun test distant par agent.',
  'Un commit JMS valide la publication au broker ; webMethods confirme l acheminement MSC.',
  'UI : '+uiRevision,'',
 ].join('\r\n'));
 const files=[];async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){
  if(e.isSymbolicLink())throw Error('Symlink refused');const p=path.join(dir,e.name),name=path.relative(packageRoot,p).split(path.sep).join('/');
  if(e.isDirectory())await walk(p);else if(name!=='_interne/RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(p))});
 }}await walk(packageRoot);
 if(files.some(f=>/(^|\/)(\.state|logs|node_modules)(\/|$)|gateway\.properties$|appsettings\.(Local|Production)\.json$|\.secret$|\.bak$/i.test(f.path)))throw Error('Private file refused');
 Object.assign(m,{uiRevision,preparedOn:'2026-12-10',packagingRevision:'v14-propre-jms-4-mail-topic-zenata',main_sha256:mainHash,smtpProfile:smtp,jmsRequestTopic:requestTopic,jmsDedicatedSubscription:defaultSubscription,jmsSubscriptionPolicy:'dedicated-on-topic-change',webTestsPassed:7,nodeTestsPassed:43,files:files.sort((a,b)=>a.path.localeCompare(b.path))});
 await add('_interne/RUNTIME.json',JSON.stringify(m,null,2));
 const helper=require('../deployment/windows/clean/preparer-runtime.cjs');helper.verify(packageRoot);
 if(helper.sourceFingerprint(packageRoot)!==helper.sourceFingerprint(base))throw Error('Unexpected native source change');
 const result={stage,packageRoot,release:m.release,uiRevision,packagingRevision:m.packagingRevision,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-mail-codeco-zenata-208-20261210.zip')};
 await fs.writeFile(path.join(qa,'runtime-mail-topic-stage.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
module.exports={main};if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
