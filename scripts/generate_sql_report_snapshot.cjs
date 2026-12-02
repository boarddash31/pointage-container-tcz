'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {targetGuard,quote}=require('./generate_sql_ops_adjustments.cjs');
const patchId='report-snapshot-arrays-20261124-v1';
async function generate(){
 const root=path.resolve(__dirname,'../migration/sqlserver');
 const source=(await fs.readFile(path.join(root,'012_application_api.sql'),'utf8')).replaceAll('\r\n','\n');
 const begin=source.indexOf(" IF @Operation=N'report-snapshot' BEGIN"),end=source.indexOf(" IF @Operation=N'codeco' BEGIN",begin);
 if(begin<0||end<=begin)throw Error('Report branch boundaries missing');
 const branch=source.slice(begin,end);
 if(!branch.includes('REPORT_SNAPSHOT_ARRAYS_V1'))throw Error('Explicit report arrays required');
 const sql=`-- Rapports : cinq tableaux JSON explicites, meme sans client metier.
-- Idempotent. Aucun stock, ordre, mouvement, compte ou destinataire n'est modifie.
-- DBeaver : tout le fichier en une requete, auto-commit, sans mode SQLCMD.
${targetGuard}
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @lock int;
 EXEC @lock=sys.sp_getapplock @Resource=N'pointage-ops-upgrades',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
 IF @lock<0 THROW 51100, 'Mise a jour occupee.', 1;
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL THROW 51100, 'Mises a jour OPS precedentes requises.', 1;
 DECLARE @repairActor uniqueidentifier;
 SELECT TOP(1) @repairActor=a.user_id FROM internal.local_accounts a JOIN dbo.profiles p ON p.id=a.user_id
 JOIN dbo.user_roles r ON r.user_id=p.id WHERE p.active=1 AND r.role=N'admin' ORDER BY a.created_at,a.user_id;
 IF @repairActor IS NULL OR api.can_do(@repairActor,N'admin')=0 THROW 51100, 'Administrateur applicatif actif requis.', 1;
 DECLARE @definition nvarchar(max)=OBJECT_DEFINITION(OBJECT_ID(N'api.app_read')),@changed bit=0;
 IF @definition IS NULL THROW 51100, 'Procedure de lecture applicative absente.', 1;
 IF CHARINDEX(N'REPORT_SNAPSHOT_ARRAYS_V1',@definition)=0 BEGIN
  DECLARE @begin int=CHARINDEX(N'IF @Operation=N''report-snapshot'' BEGIN',@definition);
  DECLARE @end int=CHARINDEX(N'IF @Operation=N''codeco'' BEGIN',@definition,@begin);
  IF @begin=0 OR @end<=@begin THROW 51100, 'Contrat de lecture inconnu : ne pas modifier automatiquement.', 1;
  SET @definition=STUFF(@definition,@begin,@end-@begin,${quote(branch)});
  -- The object identity is fixed above. Keep its complete parameter list/options/body,
  -- independently of CREATE/ALTER/PROC spelling, brackets or header whitespace.
  DECLARE @parameters int=CHARINDEX(N'@ActorId',@definition);
  IF @parameters=0 OR @parameters>=@begin OR NOT EXISTS(
   SELECT 1 FROM sys.parameters WHERE object_id=OBJECT_ID(N'api.app_read')
    AND parameter_id=1 AND name=N'@ActorId' AND system_type_id=36)
   THROW 51100, 'Signature de lecture applicative inconnue : correction annulee.', 1;
  SET @definition=N'ALTER PROCEDURE [api].[app_read] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
  SET @changed=1;
 END;
 -- Stabiliser les lignes lues pendant la verification, puis comparer les quantites reelles.
 DECLARE @to datetimeoffset(6)=TODATETIMEOFFSET(SYSUTCDATETIME(),'+00:00');
 DECLARE @from datetimeoffset(6)=DATEADD(day,-1,@to);
 DECLARE @expected table(name nvarchar(32) COLLATE Latin1_General_100_BIN2 PRIMARY KEY,n bigint);
 INSERT @expected SELECT N'clients',COUNT_BIG(*) FROM dbo.clients WITH(HOLDLOCK);
 INSERT @expected SELECT N'documents',COUNT_BIG(*) FROM dbo.generated_documents WITH(HOLDLOCK) WHERE kind IN(N'ENTREE',N'SORTIE') AND created_at>=@from AND created_at<@to;
 INSERT @expected SELECT N'stock',COUNT_BIG(*) FROM dbo.container_stock_intervals WITH(HOLDLOCK) WHERE arrived_at<@to AND (departed_at IS NULL OR departed_at>=@to);
 INSERT @expected SELECT N'isoRules',COUNT_BIG(*) FROM dbo.iso_report_types WITH(HOLDLOCK);
 INSERT @expected SELECT N'evpRules',COUNT_BIG(*) FROM dbo.evp_rules WITH(HOLDLOCK);
 DECLARE @result table(payload nvarchar(max));
 INSERT @result EXEC api.app_read @ActorId=@repairActor,@Operation=N'report-snapshot',@From=@from,@To=@to;
 IF (SELECT COUNT(*) FROM @result)<>1 THROW 51100, 'Source du rapport absente ou multiple : correction annulee.', 1;
 DECLARE @json nvarchar(max)=(SELECT payload FROM @result);
 IF COALESCE(ISJSON(@json,OBJECT),0)<>1 THROW 51100, 'Source JSON invalide : correction annulee.', 1;
 IF EXISTS(SELECT 1 FROM @expected e OUTER APPLY(SELECT [type],value FROM OPENJSON(@json) WHERE [key] COLLATE Latin1_General_100_BIN2=e.name)j
  WHERE COALESCE(j.[type],-1)<>4 OR (SELECT COUNT_BIG(*) FROM OPENJSON(CASE WHEN j.[type]=4 THEN j.value ELSE N'[]' END))<>e.n)
  THROW 51100, 'Tableau JSON manquant ou quantite differente de SQL : correction annulee.', 1;
 IF @changed=1 BEGIN
  DECLARE @audit nvarchar(max)=(SELECT ORIGINAL_LOGIN() sql_login,N'${patchId}' contract_version FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,reason,after_data)
   VALUES(N'report_contract',N'${patchId}',N'MISE_A_JOUR',@repairActor,N'Maintenance SQL : format des tableaux de rapports et verification des quantites.',@audit);
 END;
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'${patchId}') INSERT internal.application_patches(name) VALUES(N'${patchId}');
 COMMIT;
 SELECT N'SOURCE RAPPORTS VALIDEE - CINQ TABLEAUX ET QUANTITES CONFORMES' AS resultat,@changed procedure_corrigee;
 SELECT e.name AS champ,e.n AS lignes_en_base,j.[type] AS type_json,
  (SELECT COUNT_BIG(*) FROM OPENJSON(j.value)) AS lignes_du_rapport
 FROM @expected e CROSS APPLY(SELECT [type],value FROM OPENJSON(@json) WHERE [key] COLLATE Latin1_General_100_BIN2=e.name)j;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
`;
 await fs.writeFile(path.join(root,'023_report_snapshot_arrays.sql'),sql);
 await fs.writeFile(path.join(root,'deployment/23_CORRIGER_SOURCE_RAPPORTS.sql'),sql);
 return {patchId,branch};
}
module.exports={generate,patchId};
if(require.main===module)generate().then(({patchId})=>console.log(patchId)).catch(error=>{console.error(error.message);process.exitCode=1;});
