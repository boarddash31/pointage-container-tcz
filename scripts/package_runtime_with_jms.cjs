'use strict';
// Bundle verified V14 and its already-built JMS gateway; no build, DB, broker or message emission.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function main(){
 const root=path.resolve(__dirname,'..'),qa=await fs.realpath(path.join(root,'.qa'));
 async function base(pointer,manifest){
  const info=JSON.parse(await fs.readFile(path.join(qa,pointer),'utf8'));
  const folder=await fs.realpath(info.packageRoot);if(path.relative(qa,folder).startsWith('..'))throw Error('QA package required');
  const inventory=JSON.parse(await fs.readFile(path.join(folder,manifest),'utf8'));
  for(const file of inventory.files){
   if(file.path.includes('..')||file.path.includes('\\')||path.isAbsolute(file.path)||file.path.includes(':'))throw Error('Invalid manifest path');
   const bytes=await fs.readFile(path.join(folder,file.path));if(hash(bytes)!==file.sha256)throw Error('Baseline changed: '+file.path);
  }return {folder,inventory};
 }
 const app=await base('runtime-ops-v14-stage.json','_interne/RUNTIME.json'),jms=await base('codeco-jms-stage.json','INVENTORY.json');
 if(app.inventory.release!=='zps-retours-ops-20261202-v14'||app.inventory.layout!=='clean-v1')throw Error('Clean V14 required');
 const build=JSON.parse(await fs.readFile(path.join(jms.folder,'BUILD.json'),'utf8'));
 if(build.javaTarget!==17||build.credentialsIncluded!==false||build.precompiled!==true)throw Error('Verified Java17 kit required');
 const stage=await fs.mkdtemp(path.join(qa,'runtime-v14-jms-')),packageRoot=path.join(stage,'ZENATA');
 // Copy only inventoried payloads: never carry a private configuration, logs or protected state.
 const add=async(name,b)=>{const p=path.join(packageRoot,name);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,b);};
 for(const file of app.inventory.files)await add(file.path,await fs.readFile(path.join(app.folder,file.path)));
 for(const file of jms.inventory.files)await add('EDI/JMS/'+file.path,await fs.readFile(path.join(jms.folder,file.path)));
 await add('EDI/DEMARRER-PASSERELLE-JMS.cmd',(await fs.readFile(path.join(root,'deployment/windows/clean/DEMARRER-PASSERELLE-JMS.cmd'),'utf8')).replace(/\r?\n/g,'\r\n'));
 let guide=await fs.readFile(path.join(jms.folder,'LIRE-MOI.txt'),'utf8');
 guide=guide.replace('Ce dossier est separe du runtime Zenata et du batch Navis.','Ce dossier se trouve maintenant dans ZENATA\\EDI\\JMS. Le batch Navis reste independant.')
  .replace('1. Decompresser CODECO-JMS-ZPS dans un dossier de votre choix sur 208.\r\n   Par exemple C:\\ZENATA\\CODECO-JMS-ZPS. Une seule passerelle a la fois.',
   '1. Utiliser ce dossier ZENATA\\EDI\\JMS sur208.\r\n   Conserver votre gateway.properties existant ici. Une seule passerelle a la fois.')
  .replace('   Utiliser le lanceur CODECO HTTP du runtime deja teste, avec le meme','   Utiliser EDI\\DEMARRER-CODECO.cmd, avec le meme');
 if(guide.includes('dans un dossier de votre choix'))throw Error('JMS guide anchor changed');
 await add('EDI/JMS/LIRE-MOI.txt',guide.replace(/\r?\n/g,'\r\n'));
 const jmsFiles=[];
 for(const file of jms.inventory.files){const bytes=await fs.readFile(path.join(packageRoot,'EDI/JMS',file.path));jmsFiles.push({path:file.path,bytes:bytes.length,sha256:hash(bytes)});}
 await add('EDI/JMS/INVENTORY.json',JSON.stringify({files:jmsFiles},null,2));
 let mainGuide=await fs.readFile(path.join(app.folder,'LIRE-MOI.txt'),'utf8');
 mainGuide=mainGuide.replace('ZENATA V14 - RETOURS OPERATIONS - 02/12/2026','ZENATA V14 - APPLICATION ET EDI JMS INTEGRES - 02/12/2026')
  .replace('5. Relancer EDI\\DEMARRER-CODECO.cmd puis votre passerelle JMS existante.','5. Relancer EDI\\DEMARRER-CODECO.cmd puis EDI\\DEMARRER-PASSERELLE-JMS.cmd.');
 mainGuide+='\r\nPASSERELLE JMS INTEGREE\r\n'+
  'Les trois JAR et les classes Java17 sont inclus dans EDI\\JMS.\r\n'+
  'Aucune recompilation Java et aucun nouveau script SQL pour cette integration.\r\n'+
  'Utiliser le Java17+ deja installe sur208. La passerelle reste un processus distinct.\r\n\r\n'+
  'UNE SEULE FOIS : apres arret de l ancienne passerelle, copier son fichier\r\n'+
  'gateway.properties vers EDI\\JMS\\gateway.properties, pour conserver exactement\r\n'+
  'les client ID, souscription durable, topics et parametres deja utilises.\r\n'+
  'Ce fichier prive n est pas fourni dans l archive et ne sera pas remplace.\r\n'+
  'A defaut de fichier, le nouveau lanceur proposera la configuration interactive.\r\n\r\n'+
  'ORDRE DE DEMARRAGE :\r\n'+
  '1. DEMARRER-ZENATA.cmd (application et backend SQL).\r\n'+
  '2. EDI\\DEMARRER-CODECO.cmd (API HTTP CODECO).\r\n'+
  '3. EDI\\DEMARRER-PASSERELLE-JMS.cmd (connexion et abonnement JMS).\r\n'+
  'Garder les consoles ouvertes. Ne pas relancer l ancienne passerelle en parallele.\r\n'+
  'Saisir le mot de passe JMS et le meme jeton HTTP que celui de l API CODECO.\r\n'+
  'Les secrets ne sont pas inclus, enregistres ni affiches dans les journaux.\r\n'+
  'Le test de connexion facultatif est EDI\\JMS\\2-TESTER-CONNEXION-JMS.cmd.\r\n'+
  'Les journaux JMS se trouvent dans EDI\\JMS\\logs ; application dans logs.\r\n'+
  'La souscription, les topics, le serveur172.17.18.122:9000 et terminalZPS restent\r\n'+
  'ceux de votre configuration. Aucun lancement ni echange JMS par la preparation.\r\n';
 await add('LIRE-MOI.txt',mainGuide);
 const files=[];async function walk(folder){for(const e of await fs.readdir(folder,{withFileTypes:true})){
  if(e.isSymbolicLink())throw Error('Symlink refused');const p=path.join(folder,e.name),name=path.relative(packageRoot,p).split(path.sep).join('/');
  if(e.isDirectory())await walk(p);else if(name!=='_interne/RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(p))});
 }}await walk(packageRoot);
 if(files.some(f=>/(^|\/)(\.state|logs|node_modules)(\/|$)|gateway\.properties$|appsettings\.(Local|Production)\.json$|\.secret$|\.bak$/i.test(f.path)))throw Error('Configured/private data refused');
 const metadata={...app.inventory,packagingRevision:'v14-propre-jms-1',jmsGateway:'EDI/JMS',jmsBundled:true,
  jmsLauncher:'EDI/DEMARRER-PASSERELLE-JMS.cmd',javaTarget:17,jreBundled:false,jmsCredentialsIncluded:false,
  files:files.sort((a,b)=>a.path.localeCompare(b.path))};
 await add('_interne/RUNTIME.json',JSON.stringify(metadata,null,2));
 const result={stage,packageRoot,release:metadata.release,packagingRevision:metadata.packagingRevision,mainHash:metadata.main_sha256,files:files.length+1,archive:path.join(qa,'zenata-runtime-v14-avec-jms-208-20261202.zip')};
 await fs.writeFile(path.join(qa,'runtime-v14-jms-stage.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
module.exports={main};if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
