'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
for(const exitCode of [1,-532462766])test('Windows compiler aborts before publish when checks exit with '+exitCode,{skip:process.platform!=='win32'},t=>{
 const parent=fs.realpathSync(path.resolve(__dirname,'../.qa'));
 const root=fs.mkdtempSync(path.join(parent,'windows-compile-guard-'));
 t.after(()=>{const actual=fs.realpathSync(root);if(path.dirname(actual)!==parent||!path.basename(actual).startsWith('windows-compile-guard-'))throw Error('Unexpected test path');fs.rmSync(actual,{recursive:true,force:true});});
 fs.mkdirSync(path.join(root,'backend/Pointage.Setup'),{recursive:true});
 fs.writeFileSync(path.join(root,'backend/Pointage.Setup/Pointage.Setup.csproj'),'synthetic');
 fs.copyFileSync(path.resolve(__dirname,'../deployment/windows/COMPILER-RUNTIME-SQL.cmd'),path.join(root,'COMPILER-RUNTIME-SQL.cmd'));
 // Native node.exe stands in for dotnet.exe; no .NET build or database access takes place.
 fs.linkSync(process.execPath,path.join(root,'node.exe'));fs.linkSync(process.execPath,path.join(root,'dotnet.exe'));
 fs.writeFileSync(path.join(root,'verifier-compilation-autonome.cjs'),'process.exit(0);');
 for(const name of ['build','publish','run'])fs.writeFileSync(path.join(root,'backend',name),
  `require('fs').appendFileSync('../calls.txt','${name}\\n');process.exit(${name==='run'?exitCode:0});`);
 const result=cp.spawnSync('cmd.exe',['/d','/c',path.join(root,'COMPILER-RUNTIME-SQL.cmd')],{
  cwd:root,windowsHide:true,encoding:'utf8',timeout:15000,env:{...process.env,PATH:root+path.delimiter+process.env.PATH,ZENATA_SQL_AUTOSTART:'1'}
 });
 assert.ifError(result.error);assert.equal(result.status,1,result.stdout+'\n'+result.stderr);
 const calls=fs.readFileSync(path.join(root,'calls.txt'),'utf8');
 assert.ok(calls.includes('run'));assert.ok(!calls.includes('publish'),'failed validation must not publish or stamp any executable');
 assert.ok(result.stdout.includes('COMPILATION SQL EN ECHEC'));assert.ok(!result.stdout.includes('RUNTIME SQL COMPILE ET PRET'));
});
