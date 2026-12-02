'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),readline=require('node:readline');
const {Writable}=require('node:stream');
const LIMIT=16000000;
class TestError extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
const fail=(code,status)=>{throw new TestError(code,status);};
const messages={
 connexion_impossible:'Service CODECO inaccessible. Verifier http://127.0.0.1:8794/health/live sur208 et laisser son lanceur ouvert.',
 mauvais_service:'Le service repondant sur ce port ne correspond pas a l API CODECO.',
 jeton_invalide:'Le jeton doit contenir32 a256 caracteres, sans retour a la ligne. Coller celui utilise au lancement CODECO.',
 unauthorized:'Jeton refuse. Utiliser exactement le meme jeton que celui saisi au lancement de l API CODECO.',
 requete_ignoree:'Requete ignoree. Verifier terminalId=ZPS,clientId=MSCMAR,messageType=CODECO dans la configuration et la requete.',
 empty_response_contract_unconfirmed:'Aucun mouvement MSC eligible dans cette periode. Ajuster les dates de REQUETE-CODECO-ZPS.json.',
 source_unavailable:'Source SQL indisponible. Verifier Zenata et le journal du backend SQL.',
 requete_invalide:'Le fichier REQUETE-CODECO-ZPS.json est absent ou invalide. Garder les12 champs texte du modele.',
 reponse_invalide:'La reponse recue ne contient pas le document XML CODECO attendu.',
 limite_reponse:'La reponse depasse16 Mo. Reduire la periode du test.',
 acces_fichiers:'Impossible de sauvegarder les resultats dans .state/codeco/tests. Verifier les droits du dossier.',
 saisie_interrompue:'Saisie interrompue.',
};
function diagnostic(error){
 const code=error instanceof TestError?error.code:'test_non_termine';
 return (error.status?'HTTP '+error.status+' - ':'')+(messages[code]??('Echec CODECO : '+code));
}
async function readBody(response){
 const reader=response.body?.getReader();if(!reader)return '';
 const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>LIMIT){await reader.cancel();fail('limite_reponse',response.status);}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock();}
 return Buffer.concat(chunks).toString('utf8');
}
async function run({root,token,base='http://127.0.0.1:8794/',fetcher=fetch,log=console.log}){
 const url=new URL(base);
 if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)fail('adresse_non_locale');
 if(typeof token!=='string'||token.length<32||token.length>256||/[\x00-\x1f\x7f]/.test(token))fail('jeton_invalide');
 let request;
 try{request=JSON.parse((await fs.readFile(path.join(root,'REQUETE-CODECO-ZPS.json'),'utf8')).replace(/^\uFEFF/,''));}catch{fail('requete_invalide');}
 const fields=['requestType','clientId','messageType','dateRangeFrom','rangeFrom','dateRangeTo','rangeTo','voyageNumber','terminalId','requestGenerationDate','documentType','schema'];
 if(!request||typeof request!=='object'||Array.isArray(request)||Object.keys(request).length!==fields.length||fields.some(f=>typeof request[f]!=='string'||request[f].length>512))fail('requete_invalide');
 if(request.requestGenerationDate==='AUTO')request.requestGenerationDate=new Date().toISOString();
 const call=async(route,options={})=>{try{return await fetcher(new URL(route,url),{...options,redirect:'error',signal:AbortSignal.timeout(90000)});}catch{fail('connexion_impossible');}};
 const health=await call('health/live'),healthText=await readBody(health);
 try{if(health.status!==200||JSON.parse(healthText).service!=='pointage-codeco')fail('mauvais_service',health.status);}catch(e){if(e instanceof TestError)throw e;fail('mauvais_service',health.status);}
 log('SERVICE CODECO : HTTP200.');
 log('Periode : '+request.dateRangeFrom+' '+request.rangeFrom+' -> '+request.dateRangeTo+' '+request.rangeTo+' (fin exclue ; fuseau configure dans l API).');
 log('Extraction des mouvements MSC et generation XML...');
 const response=await call('internal/codeco/responses',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/xml'},body:JSON.stringify(request)});
 const xml=await readBody(response);
 if(response.status!==200){
  if(response.status===401)fail('unauthorized',401);
  if(response.status===204)fail('requete_ignoree',204);
  let code='reponse_http_inattendue';try{const value=JSON.parse(xml).error;if(typeof value==='string'&&/^[a-z_]{1,80}$/.test(value))code=value;}catch{}
  fail(code,response.status);
 }
 if(!/^\s*(?:<\?xml[^>]*>\s*)?<ContainerDepartureConfirmations(?:\s|>)/.test(xml)||!xml.includes('</ContainerDepartureConfirmations>'))fail('reponse_invalide',200);
 const count=(xml.match(/<ContainerDepartureConfirmation(?:\s|>)/g)??[]).length;
 const directory=path.join(path.resolve(root),'.state/codeco/tests'),stem='CODECO-ZPS-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomBytes(3).toString('hex');
 const file=path.join(directory,stem+'.xml'),requestFile=path.join(directory,stem+'.requete.json');
 try{await fs.mkdir(directory,{recursive:true});await fs.writeFile(file,xml,{encoding:'utf8',flag:'wx',mode:0o600});await fs.writeFile(requestFile,JSON.stringify(request,null,2),{encoding:'utf8',flag:'wx',mode:0o600});}catch{fail('acces_fichiers');}
 log('GENERATION REUSSIE : HTTP200 - '+count+' confirmation(s) de conteneur.');
 log('XML : '+file);log('Requete utilisee : '+requestFile);
 log('Extraction et XML testes. L echange JMS et la reception MSC restent a valider avec EDI.');
 return {status:200,count,file,requestFile};
}
async function readToken(){
 process.stdout.write('Collez le jeton utilise au lancement CODECO, puis Entree (saisie masquee) : ');
 const silent=new Writable({write(_chunk,_encoding,done){done();}}),input=readline.createInterface({input:process.stdin,output:silent,terminal:!!process.stdin.isTTY});
 return new Promise((resolve,reject)=>{
  let answered=false;
  input.on('SIGINT',()=>{input.close();});
  input.on('close',()=>{if(!answered){process.stdout.write('\n');reject(new TestError('saisie_interrompue'));}});
  input.question('',value=>{answered=true;input.close();process.stdout.write('\n');resolve(value);});
 });
}
module.exports={run,diagnostic,TestError};
if(require.main===module)(async()=>{
 try{await run({root:__dirname,token:await readToken()});}
 catch(error){console.error(diagnostic(error));process.exitCode=1;}
})();
