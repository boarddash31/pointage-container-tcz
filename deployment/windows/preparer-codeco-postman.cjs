'use strict';
const fs=require('node:fs'),path=require('node:path');
function prepare(root,{log=console.log}={}){
 root=path.resolve(root);log('DOSSIER DU RUNTIME : '+root);
 const present=name=>{try{return fs.statSync(path.join(root,name)).isFile();}catch{return false;}};
 for(const name of ['.state/sqlserver/runtime.secret','tools/setup/Pointage.Setup.dll','codeco/server.cjs','codeco/core.cjs']){
  if(!present(name)){
   log('FICHIER ABSENT OU INACCESSIBLE : '+path.join(root,name));
   log(name==='.state/sqlserver/runtime.secret'?
    'Utiliser le dossier de DEMARRER-ZENATA.cmd actuellement configure sur208. Ne pas recreer la connexion SQL pour ce test.':
    'Utiliser le runtime complet deja configure sur208.');return false;
  }
 }
 log('Configuration SQL protegee presente ; aucun contenu lu ou affiche par ce controle.');
 const config=path.join(root,'.state/codeco/config.json');
 let source=config,existing=present('.state/codeco/config.json');
 if(!existing){
  const candidates=['.state/codeco/config.json.json','.state/codeco/config-test-ZPS.json','config-test-ZPS.json','CODECO-CONFIG-TEST-ZPS.json'];
  const candidate=candidates.find(present);
  if(!candidate){log('CONFIGURATION CODECO ABSENTE : '+config);log('Copier le correctif complet, dont CODECO-CONFIG-TEST-ZPS.json, dans ce dossier.');return false;}
  source=path.join(root,candidate);
 }
 let value;
 try{value=JSON.parse(fs.readFileSync(source,'utf8'));}
 catch{log('JSON CODECO INVALIDE OU INACCESSIBLE : '+source);return false;}
 try{
  require(path.join(root,'codeco/core.cjs')).configCheck(value);
  if(value.terminalId!=='ZPS'){log('TERMINAL CODECO A VERIFIER : ce lanceur Postman attend ZPS. Configuration conservee : '+source);return false;}
 }catch(error){
  const code=typeof error.code==='string'&&/^[a-z_]{1,80}$/.test(error.code)?error.code:'configuration_invalide';
  log('CONFIGURATION CODECO A CORRIGER : '+code+' ; fichier '+source);return false;
 }
 if(!existing){
  try{fs.mkdirSync(path.dirname(config),{recursive:true});fs.copyFileSync(source,config,fs.constants.COPYFILE_EXCL);}
  catch{log('COPIE NON EFFECTUEE : '+config+'. Verifier les droits et relancer. Aucun fichier existant remplace.');return false;}
  log('CONFIGURATION ZPS COPIEE : '+source+' -> '+config);
  log('Modele de test Postman ; confirmer les fuseaux avec EDI avant les echanges JMS reels.');
 }else log('CONFIGURATION CODECO EXISTANTE CONSERVEE : '+config);
 log('CONTROLE FICHIERS CODECO REUSSI. Le lanceur SQL demandera maintenant votre jeton technique.');
 return true;
}
module.exports={prepare};
if(require.main===module){try{if(!prepare(__dirname))process.exitCode=1;}catch{console.error('Controle CODECO non termine. Verifier le dossier et les droits ; aucun secret affiche.');process.exitCode=1;}}
