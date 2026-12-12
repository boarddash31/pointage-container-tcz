'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const helper=require('../deployment/windows/clean/preparer-runtime.cjs'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function main(){
 const root=path.resolve(__dirname,'..'),qa=await fs.realpath(path.join(root,'.qa'));
 const previous=JSON.parse(await fs.readFile(path.join(qa,'runtime-codeco-trace-stage.json'),'utf8'));
 const base=await fs.realpath(previous.packageRoot),m=helper.verify(base);
 if(path.relative(qa,base).startsWith('..')||m.packagingRevision!=='v14-propre-jms-6-codeco-traces')throw Error('Verified CODECO trace runtime required');
 const proof=await fs.readFile(path.join(qa,'codeco-xml-20261211-tests.log'));
 if(!proof.toString(proof[0]===255?'utf16le':'utf8').includes('# pass 26'))throw Error('26 CODECO checks required');
 const build=JSON.parse(await fs.readFile(path.join(qa,'codeco-trace-build.json'),'utf8'));
 if(path.relative(qa,await fs.realpath(build.classes)).startsWith('..'))throw Error('Local Java build required');
 const stage=await fs.mkdtemp(path.join(qa,'runtime-codeco-xml-')),packageRoot=path.join(stage,'ZENATA');
 const add=async(name,b)=>{const target=path.join(packageRoot,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,b);};
 for(const f of m.files)await add(f.path,await fs.readFile(path.join(base,f.path)));
 const changed=new Set(['LIRE-MOI.txt','_interne/codeco/core.cjs','EDI/JMS/source/RequestParser.java','EDI/JMS/source/CodecoGateway.java','EDI/JMS/BUILD.json','EDI/JMS/INVENTORY.json']);
 await add('_interne/codeco/core.cjs',await fs.readFile(path.join(root,'integrations/codeco/core.cjs')));
 for(const stem of ['CodecoGateway','RequestParser']){
  await add('EDI/JMS/source/'+stem+'.java',await fs.readFile(path.join(root,'integrations/codeco/java',stem+'.java')));
  const classes=(await fs.readdir(build.classes)).filter(name=>name===stem+'.class'||name.startsWith(stem+'$')&&name.endsWith('.class'));
  if(!classes.includes(stem+'.class'))throw Error('Build missing: '+stem);
  for(const name of classes){const b=await fs.readFile(path.join(build.classes,name));if(b.readUInt16BE(6)!==61)throw Error('Java17 required');await add('EDI/JMS/classes/'+name,b);changed.add('EDI/JMS/classes/'+name);}
 }
 if(!(await fs.readFile(path.join(packageRoot,'EDI/JMS/classes/CodecoGateway.class'))).includes(Buffer.from('zps-codeco-xml-20261211-v2')))throw Error('New XML version marker missing');
 const metadata=JSON.parse(await fs.readFile(path.join(base,'EDI/JMS/BUILD.json'),'utf8'));
 Object.assign(metadata,{release:'zps-codeco-xml-20261211-v2',preparedOn:'2026-12-11',xmlVersion:'zps-codeco-xml-20261211-v2',optionalRequestFields:['schema','documentType'],codecoChecksPassed:26,brokerContacted:false,mscDeliveryValidated:false});
 await add('EDI/JMS/BUILD.json',JSON.stringify(metadata,null,2));
 const nested=JSON.parse(await fs.readFile(path.join(base,'EDI/JMS/INVENTORY.json'),'utf8'));
 nested.files=await Promise.all(nested.files.map(async f=>{const b=await fs.readFile(path.join(packageRoot,'EDI/JMS',f.path));return {path:f.path,bytes:b.length,sha256:hash(b)};}));
 await add('EDI/JMS/INVENTORY.json',JSON.stringify(nested,null,2));
 await add('LIRE-MOI.txt',[
  'ZENATA - COMPATIBILITE XML WEBMETHODS - 11/12/2026','',
  'CORRECTION',
  'Le XML reel de webMethods omet schema et documentType.',
  'Ces deux champs sont facultatifs sur les requetes ; leur absence est completee par une valeur vide.',
  'Les valeurs canoniques attendues restent generees dans la reponse CODECO.',
  'ClientMSCMAR, terminalZPS, dates, tous les autres champs et controles XML restent verifies.',
  'Une requete avec champs absents et la meme requete avec ces deux champs vides ont la meme cle de cache.',
  'Aucune normalisation des valeurs metier ni modification des dates demandees.',
  'Les traces CODECO, Freepool, bons, SMTP et donnees sont conserves.','',
  'MISE A JOUR SUR208',
  '1. Arreter la passerelle JMS, l API HTTP CODECO8794 et Zenata. Sauvegarder le dossier actuel.',
  '2. Copier tout le contenu de ce dossier ZENATA dans le dossier actuel sans le vider.',
  '   Conserver .state, api\\appsettings.Local.json et EDI\\JMS\\gateway.properties.',
  '   Garder le meme compte Windows et les identifiants/jetons existants.',
  '3. DEMARRER-ZENATA.cmd, puis EDI\\DEMARRER-CODECO.cmd, puis EDI\\DEMARRER-PASSERELLE-JMS.cmd.',
  '   Java17+ deja installe utilise ; aucune compilation Java ni nouveau SQL a executer.',
  '4. La console JMS doit afficher : CODECO XML compatibility: zps-codeco-xml-20261211-v2.',
  '5. Controler le journal EDI\\JMS\\logs\\passerelle-....log.',
  '   REQUEST_RECEIVED puis REQUEST_ROUTING puis API_RESPONSE indiquent la progression.',
  '   RESPONSE_COMMITTED confirme la publication de la reponse au broker, pas la livraison MSC.',
  '   Une requete encore en attente dans le meme abonnement peut etre reprise au redemarrage.',
  '   Verifier ce resultat avec EDI avant de republier manuellement la meme requete.',
  '   Si un autre controle refuse la requete, conserver le code/phase dans le journal.','',
  'VALIDATION LOCALE',
  '26 tests CODECO passes, dont le XML exact recu, les champs obligatoires et les protections XML.',
  'Simulation de la passerelle Java/HTTP avec JMS fictif ; aucun broker, SQL, e-mail ou MSC contacte.',
  'Web, SQL, sources.NET, SMTP, topic et identite de souscription inchanges.','',
  'GUIDE DU RUNTIME ET TRACES',
  await fs.readFile(path.join(base,'LIRE-MOI.txt'),'utf8'),
 ].join('\r\n'));
 for(const f of m.files.filter(f=>!changed.has(f.path)))if(hash(await fs.readFile(path.join(packageRoot,f.path)))!==f.sha256)throw Error('Unexpected change: '+f.path);
 const files=[];async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){
  if(e.isSymbolicLink())throw Error('Symlink refused');const file=path.join(dir,e.name),name=path.relative(packageRoot,file).split(path.sep).join('/');
  if(e.isDirectory())await walk(file);else if(name!=='_interne/RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(file))});
 }}await walk(packageRoot);
 if(files.some(f=>/(^|\/)(\.state|logs|fixture-classes|node_modules)(\/|$)|NirvanaContextFactory|gateway\.properties$|appsettings\.(Local|Production)\.json$|\.secret$/i.test(f.path)))throw Error('Private/test payload refused');
 Object.assign(m,{packagingRevision:'v14-propre-jms-7-codeco-xml',preparedOn:'2026-12-11',codecoXmlVersion:'zps-codeco-xml-20261211-v2',codecoTestsPassed:26,files:files.sort((a,b)=>a.path.localeCompare(b.path))});
 await add('_interne/RUNTIME.json',JSON.stringify(m,null,2));helper.verify(packageRoot);
 if(helper.sourceFingerprint(packageRoot)!==helper.sourceFingerprint(base))throw Error('Native source changed');
 const result={stage,packageRoot,release:m.release,uiRevision:m.uiRevision,packagingRevision:m.packagingRevision,mainHash:m.main_sha256,files:files.length+1,archive:path.join(qa,'zenata-runtime-codeco-xml-208-20261211.zip')};
 await fs.writeFile(path.join(qa,'runtime-codeco-xml-stage.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});module.exports={main};
