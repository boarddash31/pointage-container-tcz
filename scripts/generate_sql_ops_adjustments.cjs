'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const quote=text=>"N'"+text.replaceAll("'","''")+"'";
const patchId='ops-20261124-v1';
const targetGuard=`USE [toszps];
SET NOCOUNT ON;SET XACT_ABORT ON;
IF @@TRANCOUNT<>0 OR (@@OPTIONS & 2)<>0 THROW 51100, 'Nouvelle session auto-commit requise.', 1;
IF CONVERT(nvarchar(128),SERVERPROPERTY('MachineName'))<>N'PRD-DB-ZENATA'
 OR CONVERT(nvarchar(128),SERVERPROPERTY('InstanceName'))<>N'MMSQL01'
 OR SERVERPROPERTY('InstanceName') IS NULL THROW 51100, 'Cible attendue : PRD-DB-ZENATA / MMSQL01.', 1;
DECLARE @port_brut int=TRY_CONVERT(int,CONNECTIONPROPERTY('local_tcp_port'));
DECLARE @port int=CASE WHEN @port_brut BETWEEN -32768 AND -1 THEN @port_brut+65536 ELSE @port_brut END;
IF @port IS NULL OR @port<>54013 THROW 51100, 'Port TCP attendu : 54013.', 1;
IF IS_ROLEMEMBER(N'db_owner')<>1 AND IS_SRVROLEMEMBER(N'sysadmin')<>1 THROW 51100, 'Compte de deploiement requis.', 1;
IF (SELECT MAX(version) FROM internal.schema_versions)<>6
 OR (SELECT COUNT(*) FROM internal.schema_versions WHERE version BETWEEN 1 AND 6)<>6
 THROW 51100, 'Schema application6 requis.', 1;`;

async function generate(){
 const root=path.resolve(__dirname,'../migration/sqlserver');
 async function extract(file,prefix){
  const text=(await fs.readFile(path.join(root,file),'utf8')).replaceAll('\r\n','\n');
  const index=text.indexOf(prefix);
  if(index<0)throw Error('SQL baseline missing '+prefix);
  return text.slice(index).split(/^\s*GO\s*$/m)[0].trim();
 }
 const specs=[
  ['002_order_api.sql','CREATE OR ALTER TRIGGER dbo.protect_delivery_age ',
   'Delivery requires 24 hours from the receiving truck entry.','Delivery precedes the configured receiving delay or has invalid receiving provenance.'],
  ['014_inherited_visit_lifecycle.sql','CREATE OR ALTER PROCEDURE api.move_visit ',
   'Stock absent, ISO/carrier incompatible or less than 24 hours since truck entry.','Stock absent, ISO/carrier incompatible or receiving delay not met.'],
  ['009_gate_lifecycle.sql','CREATE OR ALTER PROCEDURE api.gate_stock ',null,null],
  ['013_forced_pickup_api.sql','CREATE OR ALTER PROCEDURE api.force_pickup ',
   '24-hour receiving delay still applies.','Configured receiving delay still applies.'],
 ];
 const operations=[];
 for(const [file,prefix,before,after] of specs){
  let text=await extract(file,prefix),matches=0;
  text=text.replace(/DATEADD\(hour,24,(received|r)?\.?entered_at\)/g,(_all,alias)=>{
   matches++;return 'DATEADD(hour,internal.minimum_delivery_hours(),'+(alias?alias+'.':'')+'entered_at)';
  });
  if(matches!==1)throw Error('Review receiving-age predicate in '+prefix+' : '+matches);
  if(before){if(!text.includes(before))throw Error('Review receiving-age message in '+prefix);text=text.replace(before,after);}
  operations.push(text);
 }
 const policy=`CREATE OR ALTER FUNCTION internal.minimum_delivery_hours() RETURNS int AS
BEGIN
 DECLARE @hours int=(SELECT minimum_hours FROM internal.delivery_policy WHERE singleton=1);
 RETURN COALESCE(@hours,24);
END;`;
 const sql=`-- OPS 24/11/2026: suspend only the minimum receiving dwell time, preserving all other rules.
-- Idempotent database patch. A later reactivation is preserved across runtime restarts.
${targetGuard}
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @lock int;
 EXEC @lock=sys.sp_getapplock @Resource=N'pointage-ops-upgrades',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
 IF @lock<0 THROW 51100, 'Mise a jour OPS occupee.', 1;
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL
  CREATE TABLE internal.application_patches(name nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
   applied_at datetimeoffset(6) NOT NULL DEFAULT TODATETIMEOFFSET(SYSUTCDATETIME(),'+00:00'));
 IF EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'${patchId}')
 BEGIN
  COMMIT;
  SELECT N'AJUSTEMENTS OPS DEJA INSTALLES' AS resultat;
  RETURN;
 END;
 IF OBJECT_ID(N'internal.delivery_policy',N'U') IS NULL
  CREATE TABLE internal.delivery_policy(singleton bit NOT NULL PRIMARY KEY CHECK(singleton=1),
   minimum_hours int NOT NULL CHECK(minimum_hours IN(0,24)),changed_by nvarchar(128) NOT NULL,
   changed_at datetimeoffset(6) NOT NULL DEFAULT TODATETIMEOFFSET(SYSUTCDATETIME(),'+00:00'));
 IF EXISTS(SELECT 1 FROM internal.delivery_policy WHERE singleton=1)
  UPDATE internal.delivery_policy SET minimum_hours=0,changed_by=ORIGINAL_LOGIN(),changed_at=TODATETIMEOFFSET(SYSUTCDATETIME(),'+00:00') WHERE singleton=1;
 ELSE INSERT internal.delivery_policy(singleton,minimum_hours,changed_by) VALUES(1,0,ORIGINAL_LOGIN());
 EXEC sys.sp_executesql ${quote(policy)};
${operations.map(operation=>' EXEC sys.sp_executesql '+quote(operation)+';').join('\n')}
 EXEC sys.sp_executesql N'IF internal.minimum_delivery_hours()<>0 THROW 51100, ''Suspension du delai non validee.'', 1;';
 INSERT internal.application_patches(name) VALUES(N'${patchId}');
 COMMIT;
 SELECT N'AJUSTEMENTS OPS INSTALLES - DELAI 24H SUSPENDU' AS resultat;
END TRY BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK;
 THROW;
END CATCH;
`;
 const restore=`-- Optional: restore the minimum24-hour receiving dwell time without changing any business rows.
${targetGuard}
IF OBJECT_ID(N'internal.delivery_policy',N'U') IS NULL THROW 51100, 'Installer les ajustements OPS18 avant cette action.', 1;
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @lock int;
 EXEC @lock=sys.sp_getapplock @Resource=N'pointage-ops-upgrades',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
 IF @lock<0 THROW 51100, 'Mise a jour OPS occupee.', 1;
 UPDATE internal.delivery_policy SET minimum_hours=24,changed_by=ORIGINAL_LOGIN(),changed_at=TODATETIMEOFFSET(SYSUTCDATETIME(),'+00:00') WHERE singleton=1;
 IF @@ROWCOUNT<>1 THROW 51100, 'Configuration du delai absente.', 1;
 COMMIT;
 SELECT N'DELAI MINIMUM 24H REACTIVE' AS resultat;
END TRY BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK;
 THROW;
END CATCH;
`;
 await fs.writeFile(path.join(root,'018_ops_adjustments.sql'),sql);
 await fs.writeFile(path.join(root,'deployment/18_AJUSTEMENTS_OPS_DBEAVER.sql'),sql);
 await fs.writeFile(path.join(root,'deployment/19_REACTIVER_DELAI_24H_DBEAVER.sql'),restore);
 return {patchId,operations:operations.length};
}
module.exports={generate,targetGuard,quote};
if(require.main===module)generate().then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.message);process.exitCode=1;});
