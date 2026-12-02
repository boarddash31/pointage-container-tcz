'use strict';
// Offline preparation only. This script never starts the gateway or contacts a broker.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
const tools=path.join(qa,'codeco-jms-tools'),classes=path.join(tools,'classes');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const proof=JSON.parse(fs.readFileSync(path.join(tools,'verification.json'),'utf8').replace(/^\uFEFF/,''));
if(!proof.configurationPassed||!proof.xmlPassed||!proof.connectionContractPassed||proof.brokerContacted!==false)throw Error('Offline checks required');
const libRoot=process.argv[2];if(!libRoot)throw Error('Provide directory containing the three supplied JARs');
const jars=[
 ['javax.jms-api-2.0.1.jar','aa4a16fac46d949b17b32091036e4d1e3c812ef3b4bd184ec838efffb53ba4f8','2.0.1'],
 ['nClient-1.0.jar','87b9d8841be68253fae960ecd6395edab76dad38e3bc105a875ac8b00e4fa3bc','9.12.0.0.85634'],
 ['nJMS-1.0.jar','c75a38878bc5b39ed3e2a6f77a601f3ff526c19a9987c46db6075d58f91999c5','9.12.0.0.85634']
];
const stage=fs.mkdtempSync(path.join(qa,'codeco-jms-zps-')),packageRoot=path.join(stage,'CODECO-JMS-ZPS');fs.mkdirSync(packageRoot);
function add(name,b){const dest=path.join(packageRoot,name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,b);}
for(const [name,sha] of jars){const b=fs.readFileSync(path.join(libRoot,name));if(hash(b)!==sha)throw Error('Supplied library changed: '+name);add('lib/'+name,b);}
const stems=['CodecoGateway','GatewayJavaCheck','GatewayLauncher','JmsConnectionCheck','RequestParser'];
for(const stem of stems){
 const base=path.join(root,'integrations/codeco/java',stem+'.java');add('source/'+stem+'.java',fs.readFileSync(base));
 const found=fs.readdirSync(classes).filter(f=>f===stem+'.class'||f.startsWith(stem+'$')&&f.endsWith('.class'));
 if(!found.includes(stem+'.class'))throw Error('Missing compiled class: '+stem);
 for(const file of found){const b=fs.readFileSync(path.join(classes,file));if(b.readUInt16BE(6)!==61)throw Error('Java17 bytecode required: '+file);add('classes/'+file,b);}
}
for(const name of ['_JAVA.cmd','1-CONFIGURER-JMS.cmd','2-TESTER-CONNEXION-JMS.cmd','3-DEMARRER-PASSERELLE-JMS.cmd','LIRE-MOI.txt']){
 const text=fs.readFileSync(path.join(root,'integrations/codeco/windows',name),'utf8');add(name,Buffer.from(text.replace(/\r?\n/g,'\r\n')));
}
add('BUILD.json',Buffer.from(JSON.stringify({release:'zps-codeco-jms-20261126-v1',preparedOn:'2026-11-26',javaTarget:17,precompiled:true,
 jreBundled:false,libraries:jars.map(([name,sha256,internalVersion])=>({name,sha256,internalVersion})),offlineChecks:proof,
 server:'nsp://172.17.18.122:9000',connectionFactory:'local_um',initialContextFactory:'com.pcbsys.nirvana.nSpace.NirvanaContextFactory',
 credentialsIncluded:false,sqlChanged:false,applicationReplaced:false,brokerContacted:false,mscDeliveryValidated:false},null,2)));
const files=[];
function inventory(dir,prefix=''){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const name=prefix+item.name,p=path.join(dir,item.name);if(item.isDirectory())inventory(p,name+'/');else files.push({path:name,bytes:fs.statSync(p).size,sha256:hash(fs.readFileSync(p))});}}
inventory(packageRoot);add('INVENTORY.json',Buffer.from(JSON.stringify({files},null,2)));
fs.writeFileSync(path.join(qa,'codeco-jms-stage.json'),JSON.stringify({stage,packageRoot,files:files.length,archive:path.join(qa,'zenata-codeco-jms-zps-208-20261126-v1.zip')},null,2));
console.log(JSON.stringify({packageRoot,files:files.length}));
