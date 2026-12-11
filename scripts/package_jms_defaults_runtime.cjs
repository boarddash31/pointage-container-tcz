'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
async function main(){
 const root=path.resolve(__dirname,'..'),qa=await fs.realpath(path.join(root,'.qa'));
 const previous=JSON.parse(await fs.readFile(path.join(qa,'runtime-v14-jms-stage.json'),'utf8'));
 const base=await fs.realpath(previous.packageRoot);if(path.relative(qa,base).startsWith('..'))throw Error('QA baseline required');
 const m=JSON.parse(await fs.readFile(path.join(base,'_interne/RUNTIME.json'),'utf8'));
 if(m.packagingRevision!=='v14-propre-jms-1')throw Error('Verified V14 JMS baseline required');
 for(const f of m.files){if(f.path.includes('..')||f.path.includes('\\')||path.isAbsolute(f.path))throw Error('Unsafe manifest');
  if(hash(await fs.readFile(path.join(base,f.path)))!==f.sha256)throw Error('Baseline changed: '+f.path);}
 const defaults=await fs.readFile(path.join(root,'integrations/codeco/windows/gateway.defaults.properties'));
 const java=await fs.readFile(path.join(base,'EDI/JMS/source/GatewayLauncher.java'),'utf8');
 const expected=Object.fromEntries([...java.matchAll(/c\.put\("([A-Z_]+)","([^"\r\n]+)"\);/g)].map(v=>[v[1],v[2]]));
 const entries=defaults.toString('utf8').split(/\r?\n/).map(l=>l.trim()).filter(l=>l&&!l.startsWith('#')).map(l=>{const at=l.indexOf('=');return[l.slice(0,at),l.slice(at+1)];});
 if(entries.length!==Object.keys(expected).length||entries.some(([k,v])=>expected[k]!==v)||entries.some(([k])=>/PASSWORD|TOKEN/.test(k)))throw Error('Defaults differ from confirmed Java configuration');
 const stage=await fs.mkdtemp(path.join(qa,'runtime-jms-config-')),packageRoot=path.join(stage,'ZENATA');
 const add=async(name,b)=>{const dest=path.join(packageRoot,name);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,b);};
 for(const f of m.files)await add(f.path,await fs.readFile(path.join(base,f.path)));
 await add('EDI/JMS/gateway.defaults.properties',defaults);
 await add('EDI/DEMARRER-PASSERELLE-JMS.cmd',(await fs.readFile(path.join(root,'deployment/windows/clean/DEMARRER-PASSERELLE-JMS.cmd'),'utf8')).replace(/\r?\n/g,'\r\n'));
 let guide=await fs.readFile(path.join(base,'LIRE-MOI.txt'),'utf8');
 const a=guide.indexOf('UNE SEULE FOIS :'),b=guide.indexOf('ORDRE DE DEMARRAGE :',a);if(a<0||b<0)throw Error('Guide anchor');
 guide=guide.slice(0,a)+
  'CONFIGURATION JMS PRETE - 03/12/2026\r\n'+
  'Vous avez confirme que les parametres sont inchanges. Le lanceur cree\r\n'+
  'EDI\\JMS\\gateway.properties automatiquement s il est absent, a partir des\r\n'+
  'valeurs deja validees. Aucun fichier a retrouver et aucune nouvelle saisie\r\n'+
  'de serveur, factory, topics, client ID ou souscription. Si le fichier existe,\r\n'+
  'il est conserve sans modification. Le modele fourni ne contient aucun secret.\r\n\r\n'+
  'JETON HTTP CODECO : conservez celui utilise jusqu ici et saisissez exactement\r\n'+
  'le meme dans l API HTTP et la passerelle JMS. La valeur n etait pas enregistree\r\n'+
  'dans les versions precedentes et n est pas incluse dans cette archive.\r\n'+
  'Aucun nouveau jeton ni changement du mot de passe JMS n est effectue.\r\n\r\n'+guide.slice(b);
 await add('LIRE-MOI.txt',guide);
 let jmsGuide=await fs.readFile(path.join(base,'EDI/JMS/LIRE-MOI.txt'),'utf8');
 jmsGuide=jmsGuide.replace('   Conserver votre gateway.properties existant ici. Une seule passerelle a la fois.',
  '   Le lanceur EDI\\DEMARRER-PASSERELLE-JMS.cmd cree gateway.properties si absent.\r\n   Les parametres confirmes sont deja inclus ; un fichier existant est conserve.\r\n   Une seule passerelle a la fois.')
  .replace('2. Double-cliquer 1-CONFIGURER-JMS.cmd.','2. Configuration deja prete. 1-CONFIGURER-JMS.cmd reste disponible si besoin.');
 await add('EDI/JMS/LIRE-MOI.txt',jmsGuide);
 const nested=JSON.parse(await fs.readFile(path.join(base,'EDI/JMS/INVENTORY.json'),'utf8'));
 const names=[...nested.files.map(f=>f.path),'gateway.defaults.properties'];
 nested.files=await Promise.all(names.map(async name=>{const bytes=await fs.readFile(path.join(packageRoot,'EDI/JMS',name));return {path:name,bytes:bytes.length,sha256:hash(bytes)};}));
 await add('EDI/JMS/INVENTORY.json',JSON.stringify(nested,null,2));
 const files=[];async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){
  if(e.isSymbolicLink())throw Error('Symlink refused');const p=path.join(dir,e.name),name=path.relative(packageRoot,p).split(path.sep).join('/');
  if(e.isDirectory())await walk(p);else if(name!=='_interne/RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(p))});
 }}await walk(packageRoot);
 if(files.some(f=>/(^|\/)(\.state|logs|node_modules)(\/|$)|gateway\.properties$|appsettings\.(Local|Production)\.json$|\.secret$|\.bak$/i.test(f.path)))throw Error('Private/configured files refused');
 Object.assign(m,{packagingRevision:'v14-propre-jms-2',preparedOn:'2026-12-03',jmsDefaultSettings:true,jmsTokenPersisted:false,files:files.sort((a,b)=>a.path.localeCompare(b.path))});
 await add('_interne/RUNTIME.json',JSON.stringify(m,null,2));
 // Optional direct download for an already installed, unchanged runtime.
 const configFolder=path.join(qa,'jms-config-20261203');await fs.mkdir(configFolder,{recursive:true});await fs.writeFile(path.join(configFolder,'gateway.properties'),defaults);
 const result={stage,packageRoot,release:m.release,packagingRevision:m.packagingRevision,mainHash:m.main_sha256,files:files.length+1,archive:path.join(qa,'zenata-runtime-v14-jms-configure-208-20261203.zip')};
 await fs.writeFile(path.join(qa,'runtime-jms-config-stage.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
module.exports={main};if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
