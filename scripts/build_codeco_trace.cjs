'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),qa=path.join(root,'.qa');
const java='C:/Users/M_AITELMAJDOUB/AppData/Local/DBeaver/jre/bin/java.exe';
const compiler=path.join(qa,'navis-batch-tools/compiler17/classes'),platform=path.join(qa,'navis-batch-tools/platform17');
const jms=path.join(qa,'codeco-jms-tools/compile-libs/javax.jms-api-2.0.1');
function main(){
 const stage=fs.mkdtempSync(path.join(qa,'codeco-trace-tools-')),classes=path.join(stage,'classes'),fixtureClasses=path.join(stage,'fixture-classes');
 fs.mkdirSync(classes);fs.mkdirSync(fixtureClasses);
 function compile(sources,out,classpath){
  const args=['-source','17','-target','17','--system','none','--module-path',platform,'--add-modules','java.se,jdk.unsupported,jdk.crypto.ec','-classpath',classpath,'-d',out,...sources];
  const file=path.join(stage,path.basename(out)+'.args');fs.writeFileSync(file,args.map(v=>JSON.stringify(v.replaceAll('\\','/'))).join('\n'));
  const result=cp.spawnSync(java,['-cp',compiler,'com.sun.tools.javac.Main','@'+file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:60000});
  fs.writeFileSync(path.join(stage,path.basename(out)+'-compile.log'),(result.stdout??'')+(result.stderr??''));
  if(result.error)throw result.error;if(result.status!==0)throw Error('Java compilation failed: '+(result.stderr??'').slice(0,2000));
 }
 const sources=fs.readdirSync(path.join(root,'integrations/codeco/java')).filter(f=>f.endsWith('.java')).map(f=>path.join(root,'integrations/codeco/java',f));
 compile(sources,classes,jms);
 compile([path.join(root,'integrations/codeco/test/java/com/pcbsys/nirvana/nSpace/NirvanaContextFactory.java')],fixtureClasses,jms);
 for(const file of fs.readdirSync(classes).filter(f=>f.endsWith('.class')))if(fs.readFileSync(path.join(classes,file)).readUInt16BE(6)!==61)throw Error('Java17 required');
 const result={stage,classes,fixtureClasses,java,jms,brokerContacted:false};
 fs.writeFileSync(path.join(qa,'codeco-trace-build.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}
if(require.main===module)main();module.exports={main};
