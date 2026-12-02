'use strict';
const http=require('node:http');
function probe({port=8794}={}){
 return new Promise(resolve=>{
  let settled=false;const finish=value=>{if(!settled){settled=true;resolve(value);}};
  const req=http.get({host:'127.0.0.1',port,path:'/health/live',timeout:2000},res=>{
   let text='';res.on('data',b=>{text+=b;if(text.length>4096){res.destroy();finish('occupied');}});
   res.on('end',()=>{try{finish(res.statusCode===200&&JSON.parse(text).service==='pointage-codeco'?'alive':'occupied');}catch{finish('occupied');}});
   res.on('error',()=>finish('occupied'));
  });
  req.on('timeout',()=>{req.destroy();finish('occupied');});
  req.on('error',error=>finish(error.code==='ECONNREFUSED'?'free':'occupied'));
 });
}
module.exports={probe};
if(require.main===module)probe().then(result=>{
 if(result==='alive'){console.log('API HTTP CODECO deja active sur127.0.0.1:8794.');process.exitCode=2;}
 else if(result==='occupied'){console.error('Port8794 occupe ou inaccessible : aucun processus arrete.');process.exitCode=1;}
});
