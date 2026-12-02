-- Controle des restitutions par le referentiel Navis accumule. Aucun appel Navis en ligne.
-- Installer le batch et effectuer son premier import avant cette mise a jour.
-- Aucune modification retroactive des visites, ordres, stocks ou bons.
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
 IF OBJECT_ID(N'dbo.container_reference',N'U') IS NULL OR OBJECT_ID(N'dbo.navis_reference_schema',N'U') IS NULL
  THROW 51100, 'Installer le referentiel Navis et effectuer son premier import.', 1;
 IF NOT EXISTS(SELECT 1 FROM dbo.navis_reference_schema WHERE version=1)
  OR NOT EXISTS(SELECT 1 FROM dbo.container_reference_imports WHERE unique_containers>0)
  THROW 51100, 'Premier import Navis valide requis.', 1;
 EXEC internal.gate_lock;
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE internal.assert_navis_receipt
 @Container nvarchar(64),@Line nvarchar(64),@Iso nvarchar(4) AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, ''Navis receipt check requires a transaction.'', 1;
 IF OBJECT_ID(N''dbo.container_reference'',N''U'') IS NULL THROW 51210, ''Navis reference unavailable.'', 1;
 DECLARE @navisLine nvarchar(64),@length smallint,@expected smallint;
 -- HOLDLOCK retains the observed reference until the complete receipt commits.
 SELECT @navisLine=line_operator,@length=length_feet FROM dbo.container_reference WITH(HOLDLOCK)
  WHERE container_number=@Container COLLATE Latin1_General_100_BIN2;
 IF @navisLine IS NULL THROW 51211, ''Container absent from Navis reference.'', 1;
 IF @navisLine=N''UNK'' OR NOT EXISTS(SELECT 1 FROM dbo.armateurs WITH(HOLDLOCK)
  WHERE id=@navisLine COLLATE Latin1_General_100_BIN2 AND active=1)
  THROW 51212, ''Navis line operator unknown or inactive.'', 1;
 IF @navisLine COLLATE Latin1_General_100_BIN2<>@Line COLLATE Latin1_General_100_BIN2
  THROW 51213, ''Navis line operator differs from ERO item.'', 1;
 SET @expected=CASE LEFT(@Iso,1) WHEN N''2'' THEN 20 WHEN N''4'' THEN 40 WHEN N''L'' THEN 45 END;
 IF @expected IS NULL OR @length IS NULL OR @length<>@expected
  THROW 51214, ''Navis length differs from ERO item.'', 1;
END;';
 DECLARE @definition nvarchar(max),@parameters int,@anchor int,@proc nvarchar(128),@changed int=0;
 DECLARE @procedures table(name nvarchar(128) PRIMARY KEY);
 INSERT @procedures VALUES(N'api.enter_visit_once'),(N'api.enter_visit');
 DECLARE procedures_to_patch CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM @procedures ORDER BY name;
 OPEN procedures_to_patch;FETCH NEXT FROM procedures_to_patch INTO @proc;
 WHILE @@FETCH_STATUS=0 BEGIN
  SET @definition=OBJECT_DEFINITION(OBJECT_ID(@proc));
  IF @definition IS NULL THROW 51100, 'Procedure entree absente : correction annulee.', 1;
  IF CHARINDEX(N'NAVIS_RECEIPT_CHECK_V1',@definition)=0 BEGIN
   SET @anchor=CHARINDEX(N'IF EXISTS(SELECT 1 FROM @slots s CROSS APPLY',@definition);
   SET @parameters=CHARINDEX(N'@ActorId',@definition);
   IF @anchor=0 OR CHARINDEX(N'IF EXISTS(SELECT 1 FROM @slots s CROSS APPLY',@definition,@anchor+1)>0
    OR CHARINDEX(N'BEGIN TRANSACTION;EXEC internal.gate_lock',@definition)=0
    OR @parameters=0 OR @parameters>=@anchor OR NOT EXISTS(SELECT 1 FROM sys.parameters
     WHERE object_id=OBJECT_ID(@proc) AND parameter_id=1 AND name=N'@ActorId' AND system_type_id=36)
    THROW 51100, 'Contrat entree inconnu : correction annulee.', 1;
   SET @definition=STUFF(@definition,@anchor,0,N'  -- NAVIS_RECEIPT_CHECK_V1
  IF @EntryKind=N''loaded'' BEGIN
   DECLARE @navisNumber nvarchar(64),@navisLine nvarchar(64),@navisIso nvarchar(4);
   DECLARE navis_receipts CURSOR LOCAL FAST_FORWARD FOR SELECT number,line,iso FROM @slots ORDER BY number;
   OPEN navis_receipts;FETCH NEXT FROM navis_receipts INTO @navisNumber,@navisLine,@navisIso;
   WHILE @@FETCH_STATUS=0 BEGIN
    EXEC internal.assert_navis_receipt @navisNumber,@navisLine,@navisIso;
    FETCH NEXT FROM navis_receipts INTO @navisNumber,@navisLine,@navisIso;
   END;CLOSE navis_receipts;DEALLOCATE navis_receipts;
  END;
');
   SET @definition=N'ALTER PROCEDURE [api].'+QUOTENAME(PARSENAME(@proc,1))+N' '+SUBSTRING(@definition,@parameters,LEN(@definition));
   EXEC sys.sp_executesql @definition;
   SET @changed+=1;
  END;
  FETCH NEXT FROM procedures_to_patch INTO @proc;
 END;CLOSE procedures_to_patch;DEALLOCATE procedures_to_patch;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.app_read'));
 IF @definition IS NULL THROW 51100, 'Procedure de lecture absente.', 1;
 IF CHARINDEX(N'NAVIS_RECEIPT_CHECK_V1',@definition)=0 BEGIN
  SET @anchor=CHARINDEX(N'IF @Operation=N''container'' BEGIN',@definition);
  SET @parameters=CHARINDEX(N'@ActorId',@definition);
  IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor OR NOT EXISTS(SELECT 1 FROM sys.parameters
   WHERE object_id=OBJECT_ID(N'api.app_read') AND parameter_id=1 AND name=N'@ActorId' AND system_type_id=36)
   THROW 51100, 'Contrat lecture inconnu : correction annulee.', 1;
  SET @definition=STUFF(@definition,@anchor,0,N' IF @Operation=N''container-reference'' BEGIN
  -- NAVIS_RECEIPT_CHECK_V1: a lookup never changes the reference or the chosen ERO.
  SET @Text=UPPER(TRIM(@Text));
  IF internal.valid_container_number(@Text)=0 THROW 51004, ''Invalid ISO6346 container.'', 1;
  SELECT (SELECT r.container_number AS number,r.line_operator,r.length_feet,r.iso_code,
   CONVERT(bit,CASE WHEN r.line_operator<>N''UNK'' AND EXISTS(SELECT 1 FROM dbo.armateurs a
    WHERE a.id=r.line_operator COLLATE Latin1_General_100_BIN2 AND a.active=1) THEN 1 ELSE 0 END) operator_known,
   r.last_seen_at_utc,r.last_import_id
   FROM dbo.container_reference r WHERE r.container_number=@Text COLLATE Latin1_General_100_BIN2 FOR JSON PATH);
  RETURN;
 END;
');
  SET @definition=N'ALTER PROCEDURE [api].[app_read] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
  SET @changed+=1;
 END;
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'navis-receipt-check-20261125-v1')
  INSERT internal.application_patches(name) VALUES(N'navis-receipt-check-20261125-v1');
 COMMIT;
 SELECT N'CONTROLE NAVIS ACTIF : TC, ARMATEUR ET LONGUEUR A LA RESTITUTION' AS resultat,@changed procedures_corrigees;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
