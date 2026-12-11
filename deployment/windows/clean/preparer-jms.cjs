'use strict';
// Local configuration only. Never connects to a broker or reads/stores a password/token.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const requestTopic='logistic/outgoingMessagesRequest/xmlOutgoingMessagesRequestTopicZenata';
const defaultSubscription='ZENATA_ZPS_CODECO_MSC_ZENATA';
function prepare(root){
 const dir=path.join(path.resolve(root),'EDI','JMS'),file=path.join(dir,'gateway.properties');
 if(!fs.existsSync(path.join(dir,'classes/GatewayLauncher.class')))throw Error('Passerelle JMS incomplete.');
 if(!fs.existsSync(file)){
  try{fs.copyFileSync(path.join(dir,'gateway.defaults.properties'),file,fs.constants.COPYFILE_EXCL);}
  catch(e){if(e.code!=='EEXIST')throw Error('Configuration JMS non creee. Verifier le dossier complet.');}
 }
 const bytes=fs.readFileSync(file);if(bytes.length>65536)throw Error('Configuration JMS trop grande.');
 let text=bytes.toString('latin1');
 const topicPattern=/^JMS_REQUEST_TOPIC_JNDI[ \t]*[=:][ \t]*([^\r\n]*)/gm;
 const topics=[...text.matchAll(topicPattern)];
 const subPattern=/^JMS_SUBSCRIPTION_NAME[ \t]*[=:][ \t]*([^\r\n]*)/gm;
 const subs=[...text.matchAll(subPattern)];
 if(topics.length!==1||subs.length!==1||topics[0][1].trim().endsWith('\\'))throw Error('Parametres JMS ambigus. Utiliser la configuration interactive.');
 if(topics[0][1].trim()===requestTopic)return {changed:false,requestTopic};
 const previousSub=subs[0][1].trim();if(!/^[A-Za-z0-9_.-]{1,100}$/.test(previousSub))throw Error('Nom de souscription JMS invalide.');
 // A separate durable subscription leaves the old topic/subscription and its backlog untouched.
 const subscription=previousSub==='ZENATA_ZPS_CODECO_MSC'?defaultSubscription:
  previousSub.length<=93?previousSub+'_ZENATA':'ZENATA_SUB_'+crypto.createHash('sha256').update(previousSub+'\n'+requestTopic).digest('hex').slice(0,24);
 text=text.replace(topicPattern,'JMS_REQUEST_TOPIC_JNDI='+requestTopic).replace(subPattern,'JMS_SUBSCRIPTION_NAME='+subscription);
 const output=Buffer.from(text,'latin1'),temporary=file+'.'+crypto.randomUUID()+'.tmp';
 try{fs.writeFileSync(temporary,output,{flag:'wx'});fs.renameSync(temporary,file);}
 finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
 return {changed:true,requestTopic,subscription};
}
module.exports={prepare,requestTopic,defaultSubscription};
if(require.main===module){try{
 const result=prepare(process.argv[2]??path.resolve(__dirname,'..'));
 console.log(result.changed?'Topic JMS Zenata configure. Ancien abonnement conserve cote serveur.':'Topic JMS Zenata deja configure.');
}catch(error){console.error(error.message);process.exitCode=1;}}
