-- Rapports : cinq tableaux JSON explicites, meme sans client metier.
-- Idempotent. Aucun stock, ordre, mouvement, compte ou destinataire n'est modifie.
-- DBeaver : tout le fichier en une requete, auto-commit, sans mode SQLCMD.
USE [toszps];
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
 THROW 51100, 'Schema application6 requis.', 1;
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
  SET @definition=STUFF(@definition,@begin,@end-@begin,N' IF @Operation=N''report-snapshot'' BEGIN
  IF @From IS NULL OR @To IS NULL OR @To<=@From OR @To>DATEADD(day,32,@From) THROW 51004, ''Invalid report window.'', 1;
  IF (SELECT COUNT_BIG(*) FROM dbo.generated_documents WHERE kind IN(N''ENTREE'',N''SORTIE'') AND created_at>=@From AND created_at<@To)>100000
   OR (SELECT COUNT_BIG(*) FROM dbo.container_stock_intervals WHERE arrived_at<@To AND (departed_at IS NULL OR departed_at>=@To))>100000 THROW 51004, ''Report exceeds row limit.'', 1;
  -- REPORT_SNAPSHOT_ARRAYS_V1: five explicit arrays, including empty business-client lists.
  DECLARE @reportClients nvarchar(max)=(SELECT id,name,active FROM dbo.clients ORDER BY id FOR JSON PATH),
   @reportDocuments nvarchar(max)=(SELECT id,kind,created_at,JSON_QUERY(snapshot) snapshot FROM dbo.generated_documents WHERE kind IN(N''ENTREE'',N''SORTIE'') AND created_at>=@From AND created_at<@To ORDER BY id FOR JSON PATH),
   @reportStock nvarchar(max)=(SELECT id,container_number,client_id,armateur_id,iso_code,arrived_at,departed_at,position FROM dbo.container_stock_intervals WHERE arrived_at<@To AND (departed_at IS NULL OR departed_at>=@To) ORDER BY id FOR JSON PATH),
   @reportIso nvarchar(max)=(SELECT iso_code,effective_from,category,size_feet FROM dbo.iso_report_types ORDER BY iso_code,effective_from FOR JSON PATH),
   @reportEvp nvarchar(max)=(SELECT size_feet,effective_from,factor FROM dbo.evp_rules ORDER BY size_feet,effective_from FOR JSON PATH);
  SET @reportClients=COALESCE(@reportClients,N''[]'');SET @reportDocuments=COALESCE(@reportDocuments,N''[]'');
  SET @reportStock=COALESCE(@reportStock,N''[]'');SET @reportIso=COALESCE(@reportIso,N''[]'');SET @reportEvp=COALESCE(@reportEvp,N''[]'');
  IF ISJSON(@reportClients,ARRAY)<>1 OR ISJSON(@reportDocuments,ARRAY)<>1 OR ISJSON(@reportStock,ARRAY)<>1
   OR ISJSON(@reportIso,ARRAY)<>1 OR ISJSON(@reportEvp,ARRAY)<>1 THROW 51004, ''Invalid report array.'', 1;
  -- Only SQL-generated JSON arrays are concatenated; no business value is interpolated manually.
  DECLARE @reportPayload nvarchar(max)=N''{"clients":''+@reportClients+N'',"documents":''+@reportDocuments+N'',"stock":''+@reportStock+N'',"isoRules":''+@reportIso+N'',"evpRules":''+@reportEvp+N''}'';
  SELECT @reportPayload;RETURN;
 END;
');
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
  DECLARE @audit nvarchar(max)=(SELECT ORIGINAL_LOGIN() sql_login,N'report-snapshot-arrays-20261124-v1' contract_version FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,reason,after_data)
   VALUES(N'report_contract',N'report-snapshot-arrays-20261124-v1',N'MISE_A_JOUR',@repairActor,N'Maintenance SQL : format des tableaux de rapports et verification des quantites.',@audit);
 END;
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'report-snapshot-arrays-20261124-v1') INSERT internal.application_patches(name) VALUES(N'report-snapshot-arrays-20261124-v1');
 COMMIT;
 SELECT N'SOURCE RAPPORTS VALIDEE - CINQ TABLEAUX ET QUANTITES CONFORMES' AS resultat,@changed procedure_corrigee;
 SELECT e.name AS champ,e.n AS lignes_en_base,j.[type] AS type_json,
  (SELECT COUNT_BIG(*) FROM OPENJSON(j.value)) AS lignes_du_rapport
 FROM @expected e CROSS APPLY(SELECT [type],value FROM OPENJSON(@json) WHERE [key] COLLATE Latin1_General_100_BIN2=e.name)j;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
