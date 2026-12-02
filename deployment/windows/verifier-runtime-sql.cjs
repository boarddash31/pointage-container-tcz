'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=__dirname;
const release=JSON.parse(fs.readFileSync(path.join(root,'web/release.json'),'utf8'));
const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'web/main.dart.js'))).digest('hex');
if(release.backend!=='sqlserver'||hash!==release.main_sha256)throw Error('SQL web build/integrity mismatch.');
for(const file of ['api/Pointage.Api.dll','api/Pointage.Api.runtimeconfig.json','tools/setup/Pointage.Setup.dll','tools/migration/Pointage.Migration.dll','sql-api-proxy.cjs','reports/sql-source.cjs'])if(!fs.existsSync(path.join(root,file)))throw Error('Runtime file missing: '+file);
const bootstrap=fs.readFileSync(path.join(root,'web/flutter_bootstrap.js'),'utf8');
if(!bootstrap.includes(release.release))throw Error('SQL release cache marker mismatch.');
if(!process.versions.sqlite)throw Error('The bundled Node runtime with SQLite support is required.');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'RUNTIME.json'),'utf8'));
if(manifest.report_json_contract==='sql-json-stream-v2'&&fs.readFileSync(path.join(root,'api/Pointage.Api.dll')).indexOf(Buffer.from('sql-json-stream-v2','utf16le'))<0)
 throw Error('Ancienne API compilee : lecteur JSON des rapports a reconstruire.');
if(manifest.backendLogProvider==='console-file'&&fs.readFileSync(path.join(root,'api/Pointage.Api.dll')).indexOf(Buffer.from('console-file','utf16le'))<0)
 throw Error('Ancienne API compilee : correction du journal Windows absente.');
const setup=fs.readFileSync(path.join(root,'tools/setup/Pointage.Setup.dll'));
for(const script of ['20_RAPPORTS_RESTITUTION_AUTOMATIQUE.sql','21_INITIALISER_REGLES_FREEPOOL.sql','23_CORRIGER_SOURCE_RAPPORTS.sql','24_CONTROLER_RESTITUTION_NAVIS.sql','25_CONTROLER_ORDRES_ISO_ECHEANCE.sql','26_POLITIQUE_ORDRES_OPS.sql']){
 if(manifest.files.some(file=>file.path==='SQL/'+script)&&setup.indexOf(Buffer.from(script,'utf16le'))<0)throw Error('Ancien outil Setup compile : mise a jour obligatoire manquante '+script);
}
if(manifest.navisReceiptCheck==='navis-receipt-check-20261125-v1'&&fs.readFileSync(path.join(root,'api/Pointage.Api.dll')).indexOf(Buffer.from('container-reference','utf16le'))<0)
 throw Error('Ancienne API compilee : controle Navis a reconstruire.');
if(manifest.orderControls==='order-controls-20261125-v11'&&fs.readFileSync(path.join(root,'api/Pointage.Api.dll')).indexOf(Buffer.from('@ValidUntil','utf16le'))<0)
 throw Error('Ancienne API compilee : date limite et controles EDO/ERO a reconstruire.');
if(manifest.opsOrderPolicy==='ops-order-policy-20261127-v12'&&fs.readFileSync(path.join(root,'api/Pointage.Api.dll')).indexOf(Buffer.from('api.update_order_deadline','utf16le'))<0)
 throw Error('Ancienne API compilee : modification transitoire des dates a reconstruire.');
fs.writeFileSync(path.join(root,'RUNTIME-COMPILE.json'),JSON.stringify({release:release.release,compiledAtUtc:new Date().toISOString(),compile_strategy:'non-incremental-v1',main_sha256:hash,
 source_sha256:require('./verifier-compilation-autonome.cjs').sourceFingerprint(root),
 files:['api/Pointage.Api.dll','tools/setup/Pointage.Setup.dll','tools/migration/Pointage.Migration.dll'].map(file=>({path:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')})),databaseConnectionTested:false},null,2));
console.log('PASS: SQL web hash, cache version, API/tool outputs and required local runtime files. No database connected.');
