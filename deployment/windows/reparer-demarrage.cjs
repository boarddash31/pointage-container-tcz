'use strict';
// Recover only this folder's orphaned web listener, never a healthy runtime or
// an unidentified process. No database, mail, state or configuration changes.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const normalized=value=>typeof value==='string'?path.win32.normalize(value).replace(/[\\/]+$/,'').toLowerCase():'';
function directWebProcess(process,root){
 const executable=path.win32.join(root,'node.exe'),script=path.win32.join(root,'http-runtime.cjs');
 const command=process?.commandLine;
 if(!command||typeof command!=='string'||/[\r\n\x00]/.test(command))return false;
 const args=command.match(/"[^"\r\n]*"|[^\s"]+/g)??[];
 // These launchers pass precisely node.exe and one absolute script path.
 // Flags, eval/extra arguments, other folders and incomplete quotes are refused.
 if(args.length!==2||args.join(' ').replace(/\s/g,'')!==command.trim().replace(/\s/g,''))return false;
 const unquote=value=>value.startsWith('"')&&value.endsWith('"')?value.slice(1,-1):value;
 return normalized(process.executablePath)===normalized(executable)
  &&normalized(unquote(args[0]))===normalized(executable)
  &&normalized(unquote(args[1]))===normalized(script)
  &&Number.isInteger(process.pid)&&process.pid>0&&typeof process.created==='string'&&process.created.length>0;
}
function decide(listeners,root,apiHealthy){
 const api=listeners.filter(p=>p.port===19091),web=listeners.filter(p=>p.port===9091);
 if(apiHealthy)return {action:'already_running'};
 if(api.length)return {action:'refuse',reason:'Le port interne19091 est occupe. Aucun processus arrete.'};
 if(!web.length)return {action:'start'};
 const pids=new Set(web.map(p=>p.pid));
 if(pids.size!==1||!web.every(p=>directWebProcess(p,root)))return {action:'refuse',reason:'Le port9091 appartient a un processus qui ne peut pas etre identifie comme le serveur web de CE dossier. Aucun processus arrete.'};
 return {action:'stop_orphan',process:web[0]};
}
const queryScript=String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$rows=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -eq 9091 -or $_.LocalPort -eq 19091 } | ForEach-Object {
 $connection=$_
 $taskProcessId=[int]$connection.OwningProcess
 $taskProcess=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$taskProcessId) -ErrorAction Stop
 if($null -eq $taskProcess){throw 'Processus introuvable pendant le controle.'}
 [pscustomobject]@{port=[int]$connection.LocalPort;pid=$taskProcessId;executablePath=$taskProcess.ExecutablePath;commandLine=$taskProcess.CommandLine;created=$taskProcess.CreationDate.ToUniversalTime().ToString('o')}
})
ConvertTo-Json -InputObject $rows -Compress
`;
const stopScript=String.raw`
$ErrorActionPreference='Stop'
if(@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -eq 19091 }).Count -ne 0){throw 'Le port interne est maintenant occupe. Arret annule.'}
$taskProcessId=[int]$env:ZENATA_REPAIR_PID
$taskProcess=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$taskProcessId) -ErrorAction Stop
if($null -eq $taskProcess -or $taskProcess.CreationDate.ToUniversalTime().ToString('o') -cne $env:ZENATA_REPAIR_CREATED -or $taskProcess.CommandLine -cne $env:ZENATA_REPAIR_COMMAND -or -not [string]::Equals($taskProcess.ExecutablePath,$env:ZENATA_REPAIR_EXE,[StringComparison]::OrdinalIgnoreCase)){throw 'Identite du processus modifiee. Arret annule.'}
$owned=@(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -eq 9091 -and $_.OwningProcess -eq $taskProcessId })
if($owned.Count -eq 0){throw 'Le processus ne detient plus le port9091. Arret annule.'}
Stop-Process -Id $taskProcessId -ErrorAction Stop
`;
function powershell(script,extra={}){
 try{
  return cp.execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
   encoding:'utf8',windowsHide:true,timeout:20000,stdio:['ignore','pipe','pipe'],env:{...process.env,...extra},maxBuffer:1024*1024,
  }).replace(/^\uFEFF/,'').trim();
 }catch{throw Error('Controle Windows non termine. Lancer avec les droits administrateur et verifier les journaux ; aucun arret non verifie.');}
}
function listeners(){const rows=JSON.parse(powershell(queryScript));if(!Array.isArray(rows))throw Error('Reponse Windows inattendue.');return rows;}
async function healthy(){
 try{const response=await fetch('http://127.0.0.1:19091/health/live',{redirect:'error',signal:AbortSignal.timeout(2500)});
  if(!response.ok)return false;const body=await response.json();return body.service==='pointage-api'&&body.prepared_schema_version===6;
 }catch{return false;}
}
async function main(){
 if(process.platform!=='win32')throw Error('Ce lanceur est reserve a Windows sur208.');
 if(process.argv[2]!=='--repair'||!process.argv[3])throw Error('Utiliser RELANCER-ZENATA.cmd.');
 const root=fs.realpathSync(path.resolve(process.argv[3]));
 if(normalized(root)!==normalized(fs.realpathSync(__dirname)))throw Error('Placer les deux fichiers dans le dossier de DEMARRER-ZENATA.cmd.');
 for(const file of ['node.exe','http-runtime.cjs','DEMARRER-ZENATA.cmd','api/appsettings.Local.json'])if(!fs.existsSync(path.join(root,file)))throw Error('Dossier applicatif incomplet : '+file);
 const found=listeners();
 for(const row of found)console.log(`Port${row.port} : PID${row.pid}, executable ${row.executablePath||'non identifiable'}`);
 const result=decide(found,root,await healthy());
 if(result.action==='already_running'){
  // A healthy internal API alone does not prove that the public listener works.
  if(!found.some(p=>p.port===9091))throw Error('API deja active, mais aucun serveur web sur9091. Aucun arret automatique.');
  const response=await fetch('http://172.17.18.208:9091/health/live',{redirect:'error',signal:AbortSignal.timeout(3000)}).catch(()=>null);
  if(!response?.ok||(await response.json()).service!=='pointage-api')throw Error('Une API est deja active mais le serveur web ne la joint pas. Aucun arret automatique.');
  console.log('ZENATA est deja actif. Ouvrir http://172.17.18.208:9091/');return 2;
 }
 if(result.action==='refuse')throw Error(result.reason);
 if(result.action==='stop_orphan'){
  const p=result.process;
  console.log(`Ancien serveur web de CE dossier identifie (PID${p.pid}), API arretee. Liberation du port9091.`);
  powershell(stopScript,{ZENATA_REPAIR_PID:String(p.pid),ZENATA_REPAIR_CREATED:p.created,ZENATA_REPAIR_COMMAND:p.commandLine,ZENATA_REPAIR_EXE:p.executablePath});
  let remaining;
  for(let i=0;i<5;i++){remaining=listeners();if(!remaining.length)break;await sleep(250);}
  if(remaining.length)throw Error('Un port reste occupe. Aucun autre processus arrete.');
 }
 console.log('Ports libres : relance de DEMARRER-ZENATA.cmd.');return 0;
}
module.exports={directWebProcess,decide,queryScript,stopScript,powershell};
if(require.main===module)main().then(code=>{process.exitCode=code;}).catch(error=>{console.error(error.message);process.exitCode=1;});
