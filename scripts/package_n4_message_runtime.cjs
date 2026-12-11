'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),uiRevision='zps-message-n4-20261203-v14-1';
async function main(){
 const root=path.resolve(__dirname,'..'),qa=await fs.realpath(path.join(root,'.qa'));
 const previous=JSON.parse(await fs.readFile(path.join(qa,'runtime-jms-config-stage.json'),'utf8'));
 const base=await fs.realpath(previous.packageRoot);if(path.relative(qa,base).startsWith('..'))throw Error('QA baseline required');
 const m=JSON.parse(await fs.readFile(path.join(base,'_interne/RUNTIME.json'),'utf8'));
 if(m.packagingRevision!=='v14-propre-jms-2')throw Error('Verified configured JMS V14 required');
 for(const f of m.files){if(f.path.includes('..')||f.path.includes('\\')||path.isAbsolute(f.path))throw Error('Invalid manifest');if(hash(await fs.readFile(path.join(base,f.path)))!==f.sha256)throw Error('Baseline modified: '+f.path);}
 for(const [name,proof] of [['n4-red-message-tests.log','+19: All tests passed!'],['n4-red-message-build.log','Built build']]){
  const b=await fs.readFile(path.join(qa,name));if(!b.toString(b[0]===255?'utf16le':'utf8').includes(proof))throw Error('Validation required: '+name);
 }
 const stage=await fs.mkdtemp(path.join(qa,'runtime-n4-message-')),packageRoot=path.join(stage,'ZENATA');
 const add=async(name,b)=>{const p=path.join(packageRoot,name);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,b);};
 for(const f of m.files.filter(f=>!f.path.startsWith('web/')))await add(f.path,await fs.readFile(path.join(base,f.path)));
 const omitted=new Set(['downloads','_worker.js','_headers','_redirects','web.config','dashboard.html','release.json']);
 await fs.cp(path.join(root,'app/build/web'),path.join(packageRoot,'web'),{recursive:true,filter:file=>!path.basename(file).startsWith('.')&&!omitted.has(path.basename(file))&&!/\.(map|apk)$/i.test(file)});
 const main=await fs.readFile(path.join(packageRoot,'web/main.dart.js')),mainHash=hash(main);
 if(mainHash===m.main_sha256||main.includes(Buffer.from('iparzfqxopcvwqelxlad')))throw Error('New SQL web build required');
 if(!main.includes(Buffer.from('TC absent dans N4'))||!main.includes(Buffer.from('Saisissez ligne et ISO')))throw Error('Expected message absent from web build');
 const mainName='main.'+mainHash.slice(0,16)+'.dart.js',bootstrapName='flutter_bootstrap.'+uiRevision+'.js';
 let bootstrap=await fs.readFile(path.join(packageRoot,'web/flutter_bootstrap.js'),'utf8');
 if(!bootstrap.includes("const release = 'zps-shift-reports-20261120';")||!bootstrap.includes('"mainJsPath":"main.dart.js"'))throw Error('Unexpected bootstrap');
 bootstrap=bootstrap.replaceAll('zps-shift-reports-20261120',uiRevision).replace('"mainJsPath":"main.dart.js"','"mainJsPath":"'+mainName+'"');
 await add('web/'+mainName,main);for(const name of ['flutter_bootstrap.js',bootstrapName])await add('web/'+name,bootstrap);
 const index=path.join(packageRoot,'web/index.html');await fs.writeFile(index,(await fs.readFile(index,'utf8')).replaceAll('zps-shift-reports-20261120',uiRevision).replaceAll('flutter_bootstrap.js',bootstrapName));
 const web=JSON.parse(await fs.readFile(path.join(base,'web/release.json'),'utf8'));
 Object.assign(web,{main_sha256:mainHash,uiRevision,preparedOn:'2026-12-03',webTestsPassed:19});await add('web/release.json',JSON.stringify(web,null,2));
 const guide=await fs.readFile(path.join(base,'LIRE-MOI.txt'),'utf8');
 await add('LIRE-MOI.txt',guide+'\r\nMESSAGE TC ABSENT DE N4 - AFFICHAGE03/12/2026\r\n'+
  'La pop-up affiche uniquement deux lignes rouges :\r\nTC absent dans N4\r\nSaisissez ligne et ISO\r\n'+
  'Sans titre Nouveau conteneur ni numero TC dans cette pop-up.\r\n'+
  'Le rappel dans le formulaire reprend le meme texte en rouge.\r\n'+
  'Les autres messages Navis, controles et enregistrements sont conserves.\r\n'+
  '19 tests Flutter cibles reussis. Mise a jour uniquement web, aucun SQL ajoute.\r\n'+
  'Conserver .state, api\\appsettings.Local.json et EDI\\JMS\\gateway.properties.\r\n'+
  'Apres remplacement du runtime et relance, faire Ctrl+F5.\r\n');
 const files=[];async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){
  if(e.isSymbolicLink())throw Error('Symlink refused');const p=path.join(dir,e.name),name=path.relative(packageRoot,p).split(path.sep).join('/');
  if(e.isDirectory())await walk(p);else if(name!=='_interne/RUNTIME.json')files.push({path:name,sha256:hash(await fs.readFile(p))});
 }}await walk(packageRoot);
 if(files.some(f=>/(^|\/)(\.state|logs|node_modules)(\/|$)|gateway\.properties$|appsettings\.(Local|Production)\.json$|\.secret$|\.bak$/i.test(f.path)))throw Error('Private files refused');
 // Backend release/fingerprint stays unchanged: this is a web-only patch, no native rebuild needed.
 Object.assign(m,{packagingRevision:'v14-propre-jms-3-message-n4',uiRevision,preparedOn:'2026-12-03',main_sha256:mainHash,webTestsPassed:19,files:files.sort((a,b)=>a.path.localeCompare(b.path))});
 await add('_interne/RUNTIME.json',JSON.stringify(m,null,2));
 const verify=require('../deployment/windows/clean/preparer-runtime.cjs');verify.verify(packageRoot);
 if(verify.sourceFingerprint(packageRoot)!==verify.sourceFingerprint(base))throw Error('Unexpected native source change');
 for(const f of m.files.filter(f=>!f.path.startsWith('web/')&&f.path!=='LIRE-MOI.txt'))if(hash(await fs.readFile(path.join(base,f.path)))!==f.sha256)throw Error('Unexpected runtime change: '+f.path);
 const result={stage,packageRoot,release:m.release,uiRevision,packagingRevision:m.packagingRevision,mainHash,files:files.length+1,archive:path.join(qa,'zenata-runtime-v14-message-n4-208-20261203.zip')};
 await fs.writeFile(path.join(qa,'runtime-n4-message-stage.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));return result;
}
module.exports={main};if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
