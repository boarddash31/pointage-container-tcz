'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const helper=require('../deployment/windows/clean/preparer-runtime.cjs'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function main(){
 const root=path.resolve(__dirname,'..'),qa=await fs.realpath(path.join(root,'.qa'));
 const previous=JSON.parse(await fs.readFile(path.join(qa,'runtime-freepool-branding-stage.json'),'utf8'));
 const base=await fs.realpath(previous.packageRoot),m=helper.verify(base);
 if(path.relative(qa,base).startsWith('..')||m.packagingRevision!=='v14-propre-jms-5-freepool-bons')throw Error('Current verified Freepool runtime required');
 const proof=await fs.readFile(path.join(qa,'codeco-trace-20261211-tests.log'));
 if(!proof.toString(proof[0]===255?'utf16le':'utf8').includes('# pass 21'))throw Error('CODECO21 checks required');
 const build=JSON.parse(await fs.readFile(path.join(qa,'codeco-trace-build.json'),'utf8'));
 if(path.relative(qa,await fs.realpath(build.classes)).startsWith('..'))throw Error('Local Java build required');
 const stage=await fs.mkdtemp(path.join(qa,'runtime-codeco-trace-')),packageRoot=path.join(stage,'ZENATA');
 const add=async(name,b)=>{const target=path.join(packageRoot,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,b);};
 for(const file of m.files)await add(file.path,await fs.readFile(path.join(base,file.path)));
 const changed=new Set(['LIRE-MOI.txt','_interne/codeco/server.cjs','_interne/codeco/service.cjs','EDI/JMS/source/CodecoGateway.java','EDI/JMS/BUILD.json','EDI/JMS/INVENTORY.json']);
 for(const name of ['server.cjs','service.cjs'])await add('_interne/codeco/'+name,await fs.readFile(path.join(root,'integrations/codeco',name)));
 await add('EDI/JMS/source/CodecoGateway.java',await fs.readFile(path.join(root,'integrations/codeco/java/CodecoGateway.java')));
 const classes=(await fs.readdir(build.classes)).filter(name=>/^CodecoGateway(?:\$[A-Za-z0-9_]+)?\.class$/.test(name));
 if(!classes.includes('CodecoGateway.class'))throw Error('Gateway build missing');
 for(const name of classes){const b=await fs.readFile(path.join(build.classes,name));if(b.readUInt16BE(6)!==61)throw Error('Java17 required');await add('EDI/JMS/classes/'+name,b);changed.add('EDI/JMS/classes/'+name);}
 const metadata=JSON.parse(await fs.readFile(path.join(base,'EDI/JMS/BUILD.json'),'utf8'));
 Object.assign(metadata,{release:'zps-codeco-trace-20261211-v1',preparedOn:'2026-12-11',traceVersion:'zps-codeco-trace-20261211-v1',traceChecksPassed:21,brokerContacted:false,mscDeliveryValidated:false});
 await add('EDI/JMS/BUILD.json',JSON.stringify(metadata,null,2));
 const nested=JSON.parse(await fs.readFile(path.join(base,'EDI/JMS/INVENTORY.json'),'utf8'));
 nested.files=await Promise.all(nested.files.map(async file=>{const b=await fs.readFile(path.join(packageRoot,'EDI/JMS',file.path));return {path:file.path,bytes:b.length,sha256:hash(b)};}));
 await add('EDI/JMS/INVENTORY.json',JSON.stringify(nested,null,2));
 const guide=await fs.readFile(path.join(base,'LIRE-MOI.txt'),'utf8');
 await add('LIRE-MOI.txt',guide+'\r\n'+[
  'JOURNALISATION CODECO - 11/12/2026','',
  'Ce paquet contient aussi les traces de reception et de routage CODECO.',
  'Meme interface, Freepool, bons, SMTP, SQL, comptes et configuration JMS.',
  'Arreter JMS, API HTTP CODECO8794 et application avant de recopier le dossier.',
  'Un ancien processus node sur8794 peut encore verrouiller _interne.',
  'Conserver .state, api\\appsettings.Local.json, EDI\\JMS\\gateway.properties et le meme compte Windows.',
  'Puis DEMARRER-ZENATA.cmd, EDI\\DEMARRER-CODECO.cmd, EDI\\DEMARRER-PASSERELLE-JMS.cmd.',
  'Conserver le jeton HTTP, les identifiants JMS et l abonnement durable actuels.',
  'Aucun script SQL ou nouvelle compilation Java sur208. Java17+ deja installe requis.','',
  'La console doit afficher : CODECO tracing enabled: zps-codeco-trace-20261211-v1.',
  'Journal de la passerelle : EDI\\JMS\\logs\\passerelle-....log.',
  'CODECO_REQUEST_RECEIVED : message livre a cette passerelle.',
  'CODECO_REQUEST_ROUTING : clientId, terminalId et messageType effectivement recus.',
  'CODECO_API_RESPONSE : statut HTTP, nombre de mouvements et code erreur si present.',
  'CODECO_REQUEST_IGNORED : message acquitte hors perimetre, motif affiche.',
  'CODECO_RESPONSE_COMMITTED : reponse acceptee par le broker dans la transaction JMS.',
  'CODECO_REQUEST_FAILED : echec, phase et type ; rollback demande puis passerelle arretee.',
  'Une meme trace UUID relie la passerelle et la console HTTP CODECO. Horodatage UTC (Z).',
  'Aucun XML, conteneur, mot de passe, jeton ni en-tete Authorization dans ces traces.',
  'La preparation du paquet n a publie aucun message de test. Au demarrage, les requetes en attente seront traitees normalement.',
  'Si aucune ligne REQUEST_RECEIVED apres un nouvel envoi, verifier la livraison a notre abonnement cote EDI.',
  'Un commit JMS ne confirme pas la reception MSC : ce suivi reste chez webMethods.',
  'Tests :21 controles CODECO locaux dont6 scenarios Java/HTTP avec JMS fictif. Aucun broker contacte.','',
 ].join('\r\n'));
 for(const file of m.files.filter(file=>!changed.has(file.path)))if(hash(await fs.readFile(path.join(packageRoot,file.path)))!==file.sha256)throw Error('Unexpected payload change: '+file.path);
 const files=[];async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){
  if(e.isSymbolicLink())throw Error('Symlink refused');const file=path.join(dir,e.name),name=path.relative(packageRoot,file).split(path.sep).join('/');
  if(e.isDirectory())await walk(file);else if(name!=='_interne/RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(file))});
 }}await walk(packageRoot);
 if(files.some(f=>/(^|\/)(\.state|logs|fixture-classes|node_modules)(\/|$)|NirvanaContextFactory|gateway\.properties$|appsettings\.(Local|Production)\.json$|\.secret$/i.test(f.path)))throw Error('Private/test payload refused');
 Object.assign(m,{packagingRevision:'v14-propre-jms-6-codeco-traces',preparedOn:'2026-12-11',codecoTraceVersion:'zps-codeco-trace-20261211-v1',codecoTraceTestsPassed:21,files:files.sort((a,b)=>a.path.localeCompare(b.path))});
 await add('_interne/RUNTIME.json',JSON.stringify(m,null,2));helper.verify(packageRoot);
 if(helper.sourceFingerprint(packageRoot)!==helper.sourceFingerprint(base))throw Error('Native source changed');
 const result={stage,packageRoot,release:m.release,uiRevision:m.uiRevision,packagingRevision:m.packagingRevision,mainHash:m.main_sha256,files:files.length+1,archive:path.join(qa,'zenata-runtime-codeco-traces-208-20261211.zip')};
 await fs.writeFile(path.join(qa,'runtime-codeco-trace-stage.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});module.exports={main};
