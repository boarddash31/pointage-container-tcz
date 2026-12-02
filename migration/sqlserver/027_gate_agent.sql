-- Agent Gate = Entree+Sortie. Saisie directe de nouvelles references. N4 absent n est plus bloquant.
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
 DECLARE @lock int;EXEC @lock=sys.sp_getapplock @Resource=N'pointage-ops-upgrades',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
 IF @lock<0 THROW 51100, 'Mise a jour occupee.', 1;
 EXEC internal.account_admin_lock;EXEC internal.gate_lock;
 IF OBJECT_ID(N'internal.order_deadline_policy',N'U') IS NULL THROW 51100, 'Installer la politique26 avant27.', 1;
 IF @DeploymentActor IS NULL OR api.can_do(@DeploymentActor,N'admin')=0 THROW 51100, 'Administrateur applicatif requis.', 1;
 IF OBJECT_ID(N'dbo.container_iso_catalog',N'U') IS NULL CREATE TABLE dbo.container_iso_catalog(
  iso_code nvarchar(4) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,length_feet smallint NOT NULL CHECK(length_feet IN(20,40,45)),
  type_code nvarchar(8) COLLATE Latin1_General_100_BIN2 NOT NULL CHECK(type_code IN(N'DV',N'RE',N'CF',N'OT',N'TK')),
  report_size_feet smallint NOT NULL CHECK(report_size_feet IN(20,40)),category nvarchar(32) COLLATE Latin1_General_100_BIN2 NOT NULL,
  active bit NOT NULL DEFAULT 1,created_by uniqueidentifier NULL REFERENCES dbo.profiles(id),created_at datetimeoffset(6) NOT NULL DEFAULT TODATETIMEOFFSET(SYSUTCDATETIME(),'+00:00'));
 INSERT dbo.container_iso_catalog(iso_code,length_feet,type_code,report_size_feet,category,created_by)
  SELECT s.code,s.feet,s.type,s.report,s.category,@DeploymentActor FROM (VALUES (N'45G1',40,N'DV',40,N'40 DV HC'),(N'22G1',20,N'DV',20,N'20 DV'),(N'55G1',45,N'DV',40,N'40 DV HC'),(N'45R1',40,N'RE',40,N'FRIGO 40'),(N'L5G1',45,N'DV',40,N'40 DV HC'),(N'22R1',20,N'RE',20,N'FRIGO 20'),(N'22P3',20,N'CF',20,N'OT&FL&HP&CT'),(N'45P3',40,N'CF',40,N'OT&FL&HP&CT'),(N'42P3',40,N'CF',40,N'OT&FL&HP&CT'),(N'22U1',20,N'OT',20,N'OT&FL&HP&CT'),(N'45U1',40,N'OT',40,N'OT&FL&HP&CT'),(N'42U1',40,N'OT',40,N'OT&FL&HP&CT'),(N'22K2',20,N'TK',20,N'OT&FL&HP&CT')) s(code,feet,type,report,category)
  WHERE NOT EXISTS(SELECT 1 FROM dbo.container_iso_catalog c WHERE c.iso_code=s.code COLLATE Latin1_General_100_BIN2);
 EXEC sys.sp_executesql N'CREATE OR ALTER FUNCTION internal.order_iso_allowed(@Iso nvarchar(4)) RETURNS bit AS
BEGIN RETURN CASE WHEN EXISTS(SELECT 1 FROM dbo.container_iso_catalog WHERE iso_code=@Iso COLLATE Latin1_General_100_BIN2 AND active=1) THEN 1 ELSE 0 END;END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER FUNCTION internal.order_iso_length(@Iso nvarchar(4)) RETURNS smallint AS
BEGIN RETURN (SELECT length_feet FROM dbo.container_iso_catalog WHERE iso_code=@Iso COLLATE Latin1_General_100_BIN2 AND active=1);END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE internal.ensure_gate_references @ActorId uniqueidentifier,@Items nvarchar(max) AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, ''Reference creation requires a transaction.'', 1;
 IF api.can_do(@ActorId,N''entree'')=0 AND api.can_do(@ActorId,N''sortie'')=0 THROW 51003, ''Gate required.'', 1;
 IF ISJSON(@Items,ARRAY)<>1 OR (SELECT COUNT(*) FROM OPENJSON(@Items)) NOT BETWEEN 1 AND 50 THROW 51260, ''Invalid references.'', 1;
 IF EXISTS(SELECT 1 FROM api.parse_items(@Items) WHERE LEN(iso_code)<>4 OR iso_code COLLATE Latin1_General_100_BIN2 LIKE N''%[^A-Z0-9]%''
  OR armateur_id IS NULL OR LEN(armateur_id) NOT BETWEEN 2 AND 64 OR armateur_id COLLATE Latin1_General_100_BIN2 LIKE N''%[^A-Z0-9_-]%'') THROW 51260, ''ISO ou ligne maritime invalide.'', 1;
 DECLARE @iso nvarchar(4),@line nvarchar(64),@feet int,@report int,@type nvarchar(8),@category nvarchar(32),@at date=CONVERT(date,SYSUTCDATETIME() AT TIME ZONE ''UTC'' AT TIME ZONE ''Morocco Standard Time'');
 DECLARE refs CURSOR LOCAL FAST_FORWARD FOR SELECT DISTINCT iso_code,armateur_id FROM api.parse_items(@Items) ORDER BY iso_code,armateur_id;
 OPEN refs;FETCH NEXT FROM refs INTO @iso,@line;
 WHILE @@FETCH_STATUS=0 BEGIN
  IF NOT EXISTS(SELECT 1 FROM dbo.container_iso_catalog WITH(UPDLOCK,HOLDLOCK) WHERE iso_code=@iso) BEGIN
   IF @iso COLLATE Latin1_General_100_BIN2 NOT LIKE N''[24L5][0-9A-Z][GRHPUKT][0-9]'' THROW 51260, ''Longueur ou type du nouveau code ISO non reconnu.'', 1;
   SET @feet=CASE LEFT(@iso,1) WHEN N''2'' THEN 20 WHEN N''4'' THEN 40 WHEN N''5'' THEN 45 WHEN N''L'' THEN 45 END;
   SET @type=CASE SUBSTRING(@iso,3,1) WHEN N''G'' THEN N''DV'' WHEN N''R'' THEN N''RE'' WHEN N''H'' THEN N''RE'' WHEN N''P'' THEN N''CF'' WHEN N''U'' THEN N''OT'' WHEN N''K'' THEN N''TK'' WHEN N''T'' THEN N''TK'' END;
   IF @feet IS NULL OR @type IS NULL THROW 51260, ''Longueur ou type du nouveau code ISO non reconnu.'', 1;
   SET @report=CASE WHEN @feet=45 THEN 40 ELSE @feet END;
   SET @category=CASE WHEN @type=N''DV'' THEN CASE WHEN @report=20 THEN N''20 DV'' WHEN SUBSTRING(@iso,2,1)=N''2'' THEN N''40 DV ST'' ELSE N''40 DV HC'' END
    WHEN @type=N''RE'' THEN CASE WHEN @report=20 THEN N''FRIGO 20'' ELSE N''FRIGO 40'' END ELSE N''OT&FL&HP&CT'' END;
   INSERT dbo.container_iso_catalog(iso_code,length_feet,type_code,report_size_feet,category,created_by) VALUES(@iso,@feet,@type,@report,@category,@ActorId);
   IF NOT EXISTS(SELECT 1 FROM dbo.iso_report_types WITH(UPDLOCK,HOLDLOCK) WHERE iso_code=@iso AND effective_from=@at)
    INSERT dbo.iso_report_types(iso_code,effective_from,category,size_feet,source_note) VALUES(@iso,@at,@category,@report,N''Creation Agent Gate'');
   INSERT dbo.audit_logs(entity,entity_id,action,actor_id,after_data) VALUES(N''iso_reference'',@iso,N''CREATION_GATE'',@ActorId,
    (SELECT @iso iso_code,@feet length_feet,@type type_code,@report report_size_feet FOR JSON PATH,WITHOUT_ARRAY_WRAPPER));
  END;
  IF internal.order_iso_allowed(@iso)=0 THROW 51221, ''ISO inactif.'', 1;
  IF NOT EXISTS(SELECT 1 FROM dbo.armateurs WITH(UPDLOCK,HOLDLOCK) WHERE id=@line) BEGIN
   INSERT dbo.armateurs(id,name) VALUES(@line,@line);
   INSERT dbo.audit_logs(entity,entity_id,action,actor_id,after_data) VALUES(N''operator_reference'',@line,N''CREATION_GATE'',@ActorId,(SELECT @line id FOR JSON PATH,WITHOUT_ARRAY_WRAPPER));
  END;
  IF NOT EXISTS(SELECT 1 FROM dbo.armateurs WHERE id=@line AND active=1) THROW 51212, ''Ligne maritime inactive.'', 1;
  FETCH NEXT FROM refs INTO @iso,@line;
 END;CLOSE refs;DEALLOCATE refs;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE internal.assert_navis_receipt @Container nvarchar(64),@Line nvarchar(64),@Iso nvarchar(4) AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, ''Receipt check requires a transaction.'', 1;
 IF internal.order_iso_allowed(@Iso)=0 THROW 51221, ''ISO non enregistre ou inactif.'', 1;
 IF NOT EXISTS(SELECT 1 FROM dbo.armateurs WITH(HOLDLOCK) WHERE id=@Line AND active=1) THROW 51212, ''Ligne maritime inconnue ou inactive.'', 1;
 DECLARE @navisLine nvarchar(64),@navisIso nvarchar(4),@length smallint;
 IF OBJECT_ID(N''dbo.container_reference'',N''U'') IS NOT NULL
  SELECT @navisLine=line_operator,@navisIso=iso_code,@length=length_feet FROM dbo.container_reference WITH(HOLDLOCK) WHERE container_number=@Container COLLATE Latin1_General_100_BIN2;
 -- No N4 observation: local identity, if already registered, remains authoritative.
 IF @navisLine IS NULL BEGIN
  IF EXISTS(SELECT 1 FROM dbo.containers WITH(HOLDLOCK) WHERE number=@Container AND armateur_id<>@Line) THROW 51213, ''Ligne locale differente de l ERO.'', 1;
  IF EXISTS(SELECT 1 FROM dbo.containers WITH(HOLDLOCK) WHERE number=@Container AND iso_code<>@Iso) THROW 51215, ''ISO local different de l ERO.'', 1;
  RETURN;
 END;
 IF @navisLine=N''UNK'' OR NOT EXISTS(SELECT 1 FROM dbo.armateurs WITH(HOLDLOCK) WHERE id=@navisLine COLLATE Latin1_General_100_BIN2 AND active=1) THROW 51212, ''Ligne N4 inconnue ou inactive.'', 1;
 IF @navisLine COLLATE Latin1_General_100_BIN2<>@Line COLLATE Latin1_General_100_BIN2 THROW 51213, ''Ligne N4 differente de l ERO.'', 1;
 IF @length IS NULL OR @length<>internal.order_iso_length(@Iso) THROW 51214, ''Longueur N4 differente de l ERO.'', 1;
 IF @navisIso COLLATE Latin1_General_100_BIN2<>@Iso COLLATE Latin1_General_100_BIN2 THROW 51215, ''ISO N4 different de l ERO.'', 1;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.reference_catalog @ActorId uniqueidentifier AS
BEGIN
 SET NOCOUNT ON;IF api.can_do(@ActorId,N''read'')=0 THROW 51003, ''Read denied.'', 1;
 SELECT (SELECT JSON_QUERY((SELECT iso_code,length_feet,type_code,report_size_feet,category,active FROM dbo.container_iso_catalog WHERE active=1 ORDER BY iso_code FOR JSON PATH)) isos,
  JSON_QUERY((SELECT id,name,active FROM dbo.armateurs WHERE active=1 ORDER BY name,id FOR JSON PATH)) operators FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
END;';
 DECLARE @definition nvarchar(max),@parameters int,@anchor int,@proc nvarchar(128);
 DECLARE orders CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM(VALUES(N'api.create_order'),(N'api.update_order')) n(name);
 OPEN orders;FETCH NEXT FROM orders INTO @proc;
 WHILE @@FETCH_STATUS=0 BEGIN
  SET @definition=OBJECT_DEFINITION(OBJECT_ID(@proc));
  IF @definition IS NULL THROW 51100, 'API ordre absente.', 1;
  IF CHARINDEX(N'GATE_REFERENCES_V13',@definition)=0 BEGIN
   SET @definition=REPLACE(@definition,N'  EXEC api.validate_items @Items;',N'');
   SET @definition=REPLACE(@definition,N'  EXEC internal.assert_order_items @Items;',N'');
   -- This obsolete check ran BEFORE the transaction and rejected every new carrier.
   -- ensure_gate_references below now creates/checks the active carrier under the gate lock.
   IF @proc=N'api.create_order' BEGIN
    IF CHARINDEX(N'  IF EXISTS(SELECT 1 FROM api.parse_items(@Items) i LEFT JOIN dbo.armateurs a ON a.id=i.armateur_id WHERE a.id IS NULL OR a.active=0)
    THROW 51004, ''Active carrier required.'', 1;',@definition)=0 THROW 51100, 'Contrat ligne maritime inconnu.', 1;
    SET @definition=REPLACE(@definition,N'  IF EXISTS(SELECT 1 FROM api.parse_items(@Items) i LEFT JOIN dbo.armateurs a ON a.id=i.armateur_id WHERE a.id IS NULL OR a.active=0)
    THROW 51004, ''Active carrier required.'', 1;',N'');
   END;
   SET @anchor=CHARINDEX(N'BEGIN TRANSACTION;',@definition);SET @parameters=CHARINDEX(N'@ActorId',@definition);
   IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat ordre inconnu.', 1;
   SET @definition=STUFF(@definition,@anchor+LEN(N'BEGIN TRANSACTION;'),0,N'
    -- GATE_REFERENCES_V13
    EXEC internal.gate_lock;
    EXEC internal.ensure_gate_references @ActorId,@Items;
    EXEC api.validate_items @Items;
    ');
   IF @proc=N'api.create_order' SET @definition=REPLACE(@definition,N'EXEC api.validate_items @Items;',N'EXEC api.validate_items @Items;EXEC internal.assert_order_items @Items;');
   SET @definition=N'ALTER PROCEDURE [api].'+QUOTENAME(PARSENAME(@proc,1))+N' '+SUBSTRING(@definition,@parameters,LEN(@definition));EXEC sys.sp_executesql @definition;
  END;
  FETCH NEXT FROM orders INTO @proc;
 END;CLOSE orders;DEALLOCATE orders;
 DECLARE entries CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM(VALUES(N'api.enter_visit'),(N'api.enter_visit_once')) n(name);
 OPEN entries;FETCH NEXT FROM entries INTO @proc;
 WHILE @@FETCH_STATUS=0 BEGIN
  SET @definition=OBJECT_DEFINITION(OBJECT_ID(@proc));IF @definition IS NULL THROW 51100, 'API entree absente.', 1;
  IF CHARINDEX(N'GATE_ENTRY_REFS_V13',@definition)=0 BEGIN
   SET @anchor=CHARINDEX(N'-- ORDER_CONTROLS_V11',@definition);SET @parameters=CHARINDEX(N'@ActorId',@definition);
   IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat entree26 requis.', 1;
   SET @definition=STUFF(@definition,@anchor,0,N'-- GATE_ENTRY_REFS_V13
   DECLARE @gateReferences nvarchar(max)=(SELECT iso iso_code,line armateur_id,1 quantity FROM @slots FOR JSON PATH);
   EXEC internal.ensure_gate_references @ActorId,@gateReferences;
   ');
   SET @definition=N'ALTER PROCEDURE [api].'+QUOTENAME(PARSENAME(@proc,1))+N' '+SUBSTRING(@definition,@parameters,LEN(@definition));EXEC sys.sp_executesql @definition;
  END;FETCH NEXT FROM entries INTO @proc;
 END;CLOSE entries;DEALLOCATE entries;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.app_read'));
 IF @definition IS NULL THROW 51100, 'API lecture absente.', 1;
 IF CHARINDEX(N'GATE_CATALOG_REPORT_V13',@definition)=0 BEGIN
  SET @definition=REPLACE(@definition,N't.category,t.size_feet,s.arrived_at',N't.category,t.size_feet,(SELECT type_code FROM dbo.container_iso_catalog z WHERE z.iso_code=s.iso_code) type_code,s.arrived_at');
  SET @definition=REPLACE(@definition,N'SELECT iso_code,effective_from,category,size_feet FROM dbo.iso_report_types',N'SELECT t.iso_code,t.effective_from,t.category,t.size_feet,(SELECT type_code FROM dbo.container_iso_catalog z WHERE z.iso_code=t.iso_code) type_code FROM dbo.iso_report_types t');
  SET @parameters=CHARINDEX(N'@ActorId',@definition);IF @parameters=0 THROW 51100, 'Contrat lecture inconnu.', 1;
  SET @definition=N'ALTER PROCEDURE [api].[app_read] '+SUBSTRING(@definition,@parameters,LEN(@definition))+N'
-- GATE_CATALOG_REPORT_V13';EXEC sys.sp_executesql @definition;
 END;
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'gate-agent-manual-receipt-20261130-v13') BEGIN
  DECLARE @affected table(id uniqueidentifier PRIMARY KEY,before_roles nvarchar(max));
  INSERT @affected SELECT DISTINCT r.user_id,(SELECT role FROM dbo.user_roles x WHERE x.user_id=r.user_id FOR JSON PATH) FROM dbo.user_roles r
   WHERE r.role IN(N'entree',N'sortie') AND NOT EXISTS(SELECT 1 FROM dbo.user_roles other WHERE other.user_id=r.user_id AND other.role=CASE r.role WHEN N'entree' THEN N'sortie' ELSE N'entree' END);
  INSERT dbo.user_roles(user_id,role) SELECT u.id,p.role FROM @affected u CROSS JOIN(VALUES(N'entree'),(N'sortie')) p(role)
   WHERE NOT EXISTS(SELECT 1 FROM dbo.user_roles old WHERE old.user_id=u.id AND old.role=p.role COLLATE Latin1_General_100_BIN2);
  UPDATE a SET version=version+1 FROM internal.local_accounts a JOIN @affected u ON u.id=a.user_id;
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,before_data,after_data) SELECT N'account',CONVERT(nvarchar(36),u.id),N'PROFIL_AGENT_GATE',@DeploymentActor,u.before_roles,
   (SELECT role FROM dbo.user_roles r WHERE r.user_id=u.id FOR JSON PATH) FROM @affected u;
  INSERT internal.application_patches(name) VALUES(N'gate-agent-manual-receipt-20261130-v13');
 END;
 COMMIT;SELECT N'AGENT GATE ET SAISIE DIRECTE VALIDES' resultat;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
