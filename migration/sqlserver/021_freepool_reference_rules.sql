-- Initialize missing ISO/EVP reference rules, without changing business stock or custom rules.
-- Executed by DEMARRER-ZENATA.cmd with @DeploymentActor bound by setup.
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
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL THROW 51100, 'Installer les mises a jour precedentes.', 1;
 IF EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'freepool-rules-20261124-v1') BEGIN COMMIT;SELECT N'REGLES FREEPOOL DEJA INSTALLEES' AS resultat;RETURN;END;
 IF @DeploymentActor IS NULL OR api.can_do(@DeploymentActor,N'admin')=0 THROW 51100, 'Administrateur applicatif actif requis.', 1;
 DECLARE @iso table(code nvarchar(4) COLLATE Latin1_General_100_BIN2 PRIMARY KEY,category nvarchar(32) COLLATE Latin1_General_100_BIN2,size_feet int);
 INSERT @iso VALUES (N'22G0',N'20 DV',20),(N'22G1',N'20 DV',20),(N'42G0',N'40 DV ST',40),(N'42G1',N'40 DV ST',40),(N'45G0',N'40 DV HC',40),(N'45G1',N'40 DV HC',40),(N'L2G1',N'45 DV',45),(N'L5G1',N'45 DV',45),(N'22R1',N'FRIGO 20',20),(N'42R1',N'FRIGO 40',40),(N'45R1',N'FRIGO 40',40);
 INSERT dbo.iso_report_types(iso_code,effective_from,category,size_feet,source_note)
  SELECT s.code,CONVERT(date,'2026-10-19'),s.category,s.size_feet,N'BIC size/type reference; terminal Freepool report categories'
  FROM @iso s WHERE NOT EXISTS(SELECT 1 FROM dbo.iso_report_types t WITH(UPDLOCK,HOLDLOCK) WHERE t.iso_code=s.code AND t.effective_from<=CONVERT(date,'2026-10-19'));
 DECLARE @isoAdded int=@@ROWCOUNT;
 DECLARE @evp table(size_feet int PRIMARY KEY,factor decimal(38,18));
 INSERT @evp VALUES (20,1),(40,2),(45,2.25);
 INSERT dbo.evp_rules(effective_from,size_feet,factor,source_note,created_by)
  SELECT CONVERT(date,'2026-10-19'),s.size_feet,s.factor,N'Existing approved Modele_REP_FREEPOOL_automatique.xlsx PARAMETRES factors',@DeploymentActor
  FROM @evp s WHERE NOT EXISTS(SELECT 1 FROM dbo.evp_rules r WITH(UPDLOCK,HOLDLOCK) WHERE r.size_feet=s.size_feet AND r.effective_from<=CONVERT(date,'2026-10-19'));
 DECLARE @evpAdded int=@@ROWCOUNT;
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.app_read @ActorId uniqueidentifier,@Operation nvarchar(40),@Id uniqueidentifier=NULL,
 @Text nvarchar(150)=NULL,@Day date=NULL,@Limit int=500,@AnyTime bit=0,@From datetimeoffset(6)=NULL,@To datetimeoffset(6)=NULL AS
BEGIN
 SET NOCOUNT ON;
 IF api.can_do(@ActorId,N''read'')=0 THROW 51003, ''Read denied.'', 1;
 IF @Operation IN(N''profiles'',N''audit'',N''hourly'',N''dashboard'',N''forced'',N''report-snapshot'') AND api.can_do(@ActorId,N''admin'')=0
  THROW 51003, ''Admin required.'', 1;
 IF @Limit IS NULL OR @Limit NOT BETWEEN 1 AND 1000 THROW 51004, ''Invalid read limit.'', 1;
 SET @Day=COALESCE(@Day,CONVERT(date,SYSUTCDATETIME() AT TIME ZONE ''UTC'' AT TIME ZONE ''Morocco Standard Time''));
 DECLARE @start datetimeoffset(6)=CONVERT(datetime2,@Day) AT TIME ZONE ''Morocco Standard Time'',
  @finish datetimeoffset(6)=CONVERT(datetime2,DATEADD(day,1,@Day)) AT TIME ZONE ''Morocco Standard Time'';
 IF @Operation=N''clients'' BEGIN SELECT (SELECT id,code,name,active FROM dbo.clients ORDER BY name,id FOR JSON PATH);RETURN;END;
 IF @Operation=N''operators'' BEGIN SELECT (SELECT id,name,active,bic FROM dbo.armateurs ORDER BY name,id FOR JSON PATH);RETURN;END;
 IF @Operation=N''container'' BEGIN SELECT (SELECT number,iso_code,armateur_id FROM dbo.containers WHERE number=@Text FOR JSON PATH);RETURN;END;
 IF @Operation=N''profiles'' BEGIN
  SELECT (SELECT p.id,p.display_name,p.first_name,p.last_name,p.active,p.avatar_url,p.created_at,
   COALESCE(a.username,p.username) username,CONVERT(bit,CASE WHEN a.user_id IS NOT NULL THEN 1 ELSE 0 END) account_linked,
   a.version,JSON_QUERY((SELECT role FROM dbo.user_roles r WHERE r.user_id=p.id FOR JSON PATH)) user_roles
   FROM dbo.profiles p LEFT JOIN internal.local_accounts a ON a.user_id=p.id ORDER BY p.created_at DESC,p.id FOR JSON PATH);RETURN;
 END;
 IF @Operation=N''audit'' BEGIN SELECT (SELECT TOP(100) entity,entity_id,action,actor_id,occurred_at,reason FROM dbo.audit_logs ORDER BY occurred_at DESC,id DESC FOR JSON PATH);RETURN;END;
 IF @Operation=N''forced'' BEGIN SELECT (SELECT TOP(1000) id,visit_id,container_number,action,reason,actor_id,occurred_at,resolved_at,external_reference FROM dbo.forced_container_actions WHERE resolved_at IS NULL ORDER BY occurred_at,id FOR JSON PATH);RETURN;END;
 IF @Operation=N''visits'' BEGIN
  SELECT (SELECT TOP(@Limit) v.*,JSON_QUERY(v.operational_details) operational_fields,
   JSON_QUERY((SELECT COALESCE(v.carrier_booking_reference,b.reference) reference FOR JSON PATH,WITHOUT_ARRAY_WRAPPER)) bookings
   FROM dbo.truck_visits v LEFT JOIN dbo.bookings b ON b.id=v.booking_id
   WHERE (@Id IS NULL OR v.id=@Id) AND (@Text IS NULL OR v.plate=@Text) ORDER BY v.entered_at DESC,v.id DESC FOR JSON PATH);RETURN;
 END;
 IF @Operation=N''transactions'' BEGIN
  SELECT (SELECT TOP(500) v.*,JSON_QUERY(v.operational_details) operational_fields,CONVERT(nvarchar(20),entry.id) transaction_number,c.name client_name,
   COALESCE(NULLIF(creator.display_name,N''''),CONVERT(nvarchar(36),v.entered_by)) creator_name,
   COALESCE(NULLIF(changer.display_name,N''''),CONVERT(nvarchar(36),COALESCE(last_change.actor_id,v.entered_by))) changer_name,
   COALESCE(last_change.occurred_at,v.entered_at) changed_at,
   JSON_QUERY((SELECT COALESCE(v.carrier_booking_reference,b.reference) reference FOR JSON PATH,WITHOUT_ARRAY_WRAPPER)) bookings
   FROM dbo.truck_visits v LEFT JOIN dbo.bookings b ON b.id=v.booking_id LEFT JOIN dbo.clients c ON c.id=v.client_id
   LEFT JOIN dbo.profiles creator ON creator.id=v.entered_by
   OUTER APPLY(SELECT TOP(1) id FROM dbo.visit_events e WHERE e.visit_id=v.id AND e.action=N''ENTREE'' ORDER BY e.occurred_at,e.id) entry
   OUTER APPLY(SELECT TOP(1) actor_id,occurred_at FROM dbo.audit_logs a WHERE a.entity=N''truck_visit'' AND a.entity_id=CONVERT(nvarchar(36),v.id) ORDER BY a.occurred_at DESC,a.id DESC) last_change
   LEFT JOIN dbo.profiles changer ON changer.id=COALESCE(last_change.actor_id,v.entered_by) ORDER BY v.entered_at DESC,v.id DESC FOR JSON PATH);RETURN;
 END;
 IF @Operation=N''documents'' BEGIN
  SELECT (SELECT TOP(@Limit) id,visit_id,CONVERT(nvarchar(20),event_id) event_id,kind,status,storage_path,created_at,JSON_QUERY(snapshot) snapshot
   FROM dbo.generated_documents WHERE (@Id IS NULL OR visit_id=@Id) AND (@Text IS NULL OR kind=@Text) ORDER BY created_at DESC,event_id DESC,id DESC FOR JSON PATH);RETURN;
 END;
 IF @Operation=N''document-context'' BEGIN
  IF @Id IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.generated_documents WHERE id=@Id) THROW 51002, ''Document not found.'', 1;
  SELECT (SELECT COALESCE(JSON_VALUE(d.snapshot,''$.agent_name''),p.display_name,CONVERT(nvarchar(36),d.created_by)) agent_name,
   CONVERT(nvarchar(19),d.created_at AT TIME ZONE ''Morocco Standard Time'',120) created_at_local,
   CONVERT(nvarchar(20),e.id) visit_number,CONVERT(nvarchar(20),d.event_id) authorization_number
   FROM dbo.generated_documents d LEFT JOIN dbo.profiles p ON p.id=d.created_by
   OUTER APPLY(SELECT TOP(1) id FROM dbo.visit_events e WHERE e.visit_id=d.visit_id AND e.action=N''ENTREE'' ORDER BY occurred_at,id) e
   WHERE d.id=@Id FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);RETURN;
 END;
 IF @Operation=N''hourly'' BEGIN
  ;WITH hours(h) AS(SELECT * FROM(VALUES(0),(1),(2),(3),(4),(5),(6),(7),(8),(9),(10),(11),(12),(13),(14),(15),(16),(17),(18),(19),(20),(21),(22),(23))v(h)),
  stages(stage) AS(SELECT * FROM(VALUES(N''ENTREE''),(N''ENGIN''),(N''SORTIE''))v(stage)),
  counted AS(SELECT CASE WHEN action IN(N''DEPOSE'',N''PRISE'') THEN N''ENGIN'' ELSE action END COLLATE Latin1_General_100_BIN2 stage,
   DATEPART(hour,occurred_at AT TIME ZONE ''Morocco Standard Time'') h,COUNT(*) total FROM dbo.visit_events
   WHERE occurred_at>=@start AND occurred_at<@finish AND action IN(N''ENTREE'',N''DEPOSE'',N''PRISE'',N''SORTIE'')
   GROUP BY CASE WHEN action IN(N''DEPOSE'',N''PRISE'') THEN N''ENGIN'' ELSE action END,DATEPART(hour,occurred_at AT TIME ZONE ''Morocco Standard Time''))
  SELECT (SELECT s.stage,h.h hour,COALESCE(c.total,0) total FROM stages s CROSS JOIN hours h LEFT JOIN counted c ON c.stage=s.stage COLLATE Latin1_General_100_BIN2 AND c.h=h.h ORDER BY s.stage,h.h FOR JSON PATH);RETURN;
 END;
 IF @Operation=N''dashboard'' BEGIN
  SELECT (SELECT @Day day,
   (SELECT COUNT(*) FROM dbo.truck_visits WHERE entered_at>=@start AND entered_at<@finish) entries_today,
   (SELECT COUNT(*) FROM dbo.truck_visits WHERE exited_at>=@start AND exited_at<@finish AND canceled_at IS NULL) exits_today,
   (SELECT COUNT(*) FROM dbo.truck_visits WHERE exited_at IS NULL AND canceled_at IS NULL) trucks_in_yard,
   (SELECT COUNT(*) FROM dbo.container_stock_intervals WHERE departed_at IS NULL) containers_in_stock,
   (SELECT COUNT(*) FROM internal.local_accounts a JOIN dbo.profiles p ON p.id=a.user_id WHERE p.active=1) agents_count,
   JSON_QUERY((SELECT TOP(100) id,plate truck_plate,container_number,container_number_2,entered_at,exited_at,canceled_at,
    CASE WHEN canceled_at IS NOT NULL THEN N''ANNULE'' WHEN exited_at IS NOT NULL THEN N''SORTI'' ELSE N''AU_PARC'' END status
    FROM dbo.truck_visits ORDER BY entered_at DESC,id DESC FOR JSON PATH)) recent_visits FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);RETURN;
 END;
 IF @Operation=N''freepool'' BEGIN
  IF (SELECT COUNT_BIG(*) FROM dbo.container_stock_intervals WHERE arrived_at<@finish AND (departed_at IS NULL OR departed_at>=CASE WHEN @AnyTime=1 THEN @start ELSE @finish END) AND (@Id IS NULL OR client_id=@Id))>100000 THROW 51004, ''Report exceeds row limit.'', 1;
  SELECT (SELECT s.container_number,s.client_id,s.armateur_id,s.iso_code,t.category,t.size_feet,s.arrived_at,s.departed_at,s.position,r.factor evp
   FROM dbo.container_stock_intervals s
   OUTER APPLY(SELECT TOP(1) category,size_feet FROM dbo.iso_report_types t WHERE t.iso_code=s.iso_code AND effective_from<=@Day ORDER BY effective_from DESC)t
   OUTER APPLY(SELECT TOP(1) factor FROM dbo.evp_rules r WHERE r.size_feet=t.size_feet AND effective_from<=@Day ORDER BY effective_from DESC)r
   WHERE s.arrived_at<@finish AND (s.departed_at IS NULL OR CASE WHEN @AnyTime=1 AND s.departed_at>@start THEN 1 WHEN @AnyTime=0 AND s.departed_at>=@finish THEN 1 ELSE 0 END=1)
    AND (@Id IS NULL OR s.client_id=@Id) ORDER BY t.category,s.armateur_id,s.container_number FOR JSON PATH);RETURN;
 END;
 IF @Operation=N''report-snapshot'' BEGIN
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
 IF @Operation=N''codeco'' BEGIN
  IF @From IS NULL OR @To IS NULL OR @To<=@From OR @To>DATEADD(day,31,@From) THROW 51004, ''Invalid CODECO window.'', 1;
  SELECT (SELECT TOP(10001) CONVERT(nvarchar(20),e.id) event_id,e.action,e.occurred_at,JSON_QUERY(d.snapshot) snapshot,JSON_QUERY(N''{}'') metadata
   FROM dbo.visit_events e JOIN dbo.generated_documents d ON d.event_id=e.id AND d.kind=e.action
   WHERE e.occurred_at>=@From AND e.occurred_at<@To AND ((e.action=N''ENTREE'' AND JSON_VALUE(d.snapshot,''$.entry_kind'')=N''loaded'') OR (e.action=N''SORTIE'' AND JSON_VALUE(d.snapshot,''$.entry_kind'')=N''empty''))
    AND (JSON_VALUE(d.snapshot,''$.armateur_id'')=N''MSC'' OR (JSON_VALUE(d.snapshot,''$.is_twin'')=N''true'' AND JSON_VALUE(d.snapshot,''$.armateur_id_2'')=N''MSC''))
   ORDER BY e.occurred_at,e.id,d.id FOR JSON PATH);RETURN;
 END;
 THROW 51004, ''Unknown read operation.'', 1;
END;';
 DECLARE @audit nvarchar(max)=(SELECT @isoAdded iso_rules_added,@evpAdded evp_rules_added,CONVERT(date,'2026-10-19') baseline_effective_from FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
 INSERT dbo.audit_logs(entity,entity_id,action,actor_id,after_data) VALUES(N'report_rules',N'freepool-rules-20261124-v1',N'INITIALISATION',@DeploymentActor,@audit);
 INSERT internal.application_patches(name) VALUES(N'freepool-rules-20261124-v1');
 COMMIT;
 SELECT N'REGLES ISO/EVP FREEPOOL INITIALISEES' AS resultat,@isoAdded iso_ajoutes,@evpAdded facteurs_ajoutes;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
