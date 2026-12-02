-- Automatic reports/read contract and receipt-from-entry policy. Run through DEMARRER-ZENATA.cmd.
-- @DeploymentActor is bound by the setup tool, never supplied by the browser.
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
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL THROW 51100, 'Installer OPS18 avant cette mise a jour.', 1;
 IF EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'reporting-restitution-20261124-v1') BEGIN COMMIT;SELECT N'RAPPORTS ET RESTITUTIONS DEJA A JOUR' AS resultat;RETURN;END;
 IF @DeploymentActor IS NULL OR api.can_do(@DeploymentActor,N'admin')=0 THROW 51100, 'Administrateur applicatif actif requis pour la mise a jour.', 1;
 EXEC internal.gate_lock;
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
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.enter_visit_once @ActorId uniqueidentifier,@RequestId uniqueidentifier,@PayloadHash binary(32),@Plate nvarchar(max),@Cin nvarchar(max),
 @EntryKind nvarchar(8),@OrderItemId uniqueidentifier,@IsTwin bit=0,@OrderItemId2 uniqueidentifier=NULL,
 @Container nvarchar(64)=NULL,@Container2 nvarchar(64)=NULL,@Details nvarchar(max)=N''{}'' AS
BEGIN
 SET NOCOUNT ON;SET XACT_ABORT ON;
 IF api.can_do(@ActorId,N''entree'')=0 THROW 51003, ''Entry role required.'', 1;
 IF @RequestId IS NULL OR @RequestId=''00000000-0000-0000-0000-000000000000'' OR @PayloadHash IS NULL THROW 51004, ''Entry request ID/hash required.'', 1;
 EXEC internal.validate_operational_details @Details;
 SET @Plate=UPPER(TRIM(@Plate));SET @Cin=TRIM(@Cin);
 SET @Container=NULLIF(UPPER(TRIM(@Container)),N'''');SET @Container2=NULLIF(UPPER(TRIM(@Container2)),N'''');
 IF @Plate IS NULL OR LEN(@Plate)<2 OR DATALENGTH(@Plate)>200 OR @Cin IS NULL OR LEN(@Cin)<2 OR DATALENGTH(@Cin)>200
  OR @EntryKind IS NULL OR @EntryKind NOT IN(N''loaded'',N''empty'') OR @OrderItemId IS NULL OR @IsTwin IS NULL
  OR (@IsTwin=1 AND @OrderItemId2 IS NULL) OR (@IsTwin=0 AND (@OrderItemId2 IS NOT NULL OR @Container2 IS NOT NULL))
  THROW 51004, ''Invalid visit fields.'', 1;
 IF @EntryKind=N''loaded'' AND (internal.valid_container_number(@Container)=0 OR (@IsTwin=1 AND (internal.valid_container_number(@Container2)=0 OR @Container=@Container2))) THROW 51004, ''Invalid or duplicate ISO6346 container.'', 1;
 IF @EntryKind=N''empty'' AND (@Container IS NOT NULL OR @Container2 IS NOT NULL) THROW 51004, ''Select pickup containers at yard operation, not entry.'', 1;
 BEGIN TRY
  BEGIN TRANSACTION;EXEC internal.gate_lock @Item1=@OrderItemId,@Item2=@OrderItemId2;
  IF api.can_do(@ActorId,N''entree'')=0 THROW 51003, ''Entry role required.'', 1;
  DECLARE @cached nvarchar(max),@cachedHash binary(32);
  SELECT @cached=response_json,@cachedHash=payload_hash FROM internal.gate_entry_requests WITH(UPDLOCK,HOLDLOCK) WHERE actor_id=@ActorId AND request_id=@RequestId;
  IF @cached IS NOT NULL BEGIN
   IF @cachedHash<>@PayloadHash THROW 51009, ''Request ID reused with different entry data.'', 1;
   COMMIT;SELECT @cached;RETURN;
  END;
  DECLARE @slots table(slot int PRIMARY KEY,item_id uniqueidentifier,number nvarchar(64) COLLATE Latin1_General_100_BIN2,
   iso nvarchar(4) COLLATE Latin1_General_100_BIN2,line nvarchar(64) COLLATE Latin1_General_100_BIN2,
   order_id uniqueidentifier,reference nvarchar(150) COLLATE Latin1_General_100_BIN2,client_id uniqueidentifier,
   client_reference nvarchar(150) COLLATE Latin1_General_100_BIN2,quantity int);
  INSERT @slots(slot,item_id,number) VALUES(1,@OrderItemId,@Container);
  IF @IsTwin=1 INSERT @slots(slot,item_id,number) VALUES(2,@OrderItemId2,@Container2);
  UPDATE s SET iso=i.iso_code,line=i.armateur_id,order_id=o.id,reference=o.reference,client_id=o.client_id,client_reference=o.client_order_reference,quantity=i.quantity
   FROM @slots s JOIN dbo.transport_order_items i ON i.id=s.item_id JOIN dbo.transport_orders o ON o.id=i.order_id
   WHERE o.active=1 AND o.direction=CASE WHEN @EntryKind=N''loaded'' THEN N''RESTITUTION'' ELSE N''LIVRAISON'' END;
  IF EXISTS(SELECT 1 FROM @slots WHERE order_id IS NULL OR (@IsTwin=1 AND LEFT(iso,1)<>N''2'')) THROW 51004, ''Order item inactive, wrong direction or invalid twin size.'', 1;
  IF EXISTS(SELECT 1 FROM @slots a JOIN @slots b ON a.slot=1 AND b.slot=2 WHERE a.client_id IS DISTINCT FROM b.client_id OR a.client_reference IS DISTINCT FROM b.client_reference) THROW 51004, ''Twin items require the same business client/order.'', 1;
  IF EXISTS(SELECT 1 FROM @slots s CROSS APPLY(SELECT COUNT_BIG(*) AS used FROM
    (SELECT id FROM dbo.truck_visits WHERE order_item_id=s.item_id AND canceled_at IS NULL UNION ALL
     SELECT id FROM dbo.truck_visits WHERE order_item_id_2=s.item_id AND canceled_at IS NULL) a) allocations
    WHERE allocations.used+(SELECT COUNT(*) FROM @slots x WHERE x.item_id=s.item_id)>s.quantity) THROW 51004, ''Order quantity exhausted.'', 1;
  IF @EntryKind=N''loaded'' AND (EXISTS(SELECT 1 FROM dbo.container_stock_intervals s JOIN @slots x ON x.number=s.container_number WHERE departed_at IS NULL)
   OR EXISTS(SELECT 1 FROM dbo.truck_visits v JOIN @slots x ON x.number=v.container_number OR x.number=v.container_number_2
     WHERE v.canceled_at IS NULL AND v.exited_at IS NULL AND ((v.entry_kind=N''loaded'' AND v.engin_at IS NULL) OR (v.entry_kind=N''empty'' AND v.engin_at IS NOT NULL)))) THROW 51004, ''Container already in stock or on an active truck.'', 1;
  DECLARE @number nvarchar(64),@iso nvarchar(4),@line nvarchar(64),@booking uniqueidentifier=NULL,@id uniqueidentifier=NEWID(),@now datetimeoffset(6)=TODATETIMEOFFSET(SYSUTCDATETIME(),''+00:00'');
  IF @EntryKind=N''loaded'' BEGIN
   DECLARE c CURSOR LOCAL FAST_FORWARD FOR SELECT number,iso,line FROM @slots ORDER BY number;
   OPEN c;FETCH NEXT FROM c INTO @number,@iso,@line;
   WHILE @@FETCH_STATUS=0 BEGIN
    UPDATE dbo.containers SET iso_code=@iso,armateur_id=@line WHERE number=@number;
    IF @@ROWCOUNT=0 INSERT dbo.containers(number,iso_code,armateur_id,source) VALUES(@number,@iso,@line,N''operator'');
    FETCH NEXT FROM c INTO @number,@iso,@line;
   END;CLOSE c;DEALLOCATE c;
  END ELSE BEGIN
   SET @booking=NEWID();INSERT dbo.bookings(id,reference,armateur_id,iso_code) SELECT @booking,reference,line,iso FROM @slots WHERE slot=1;
  END;
  INSERT dbo.truck_visits(id,plate,driver_cin,entry_kind,container_number,booking_id,iso_code,armateur_id,client_id,entered_at,entered_by,is_twin,
   container_number_2,iso_code_2,armateur_id_2,booking_reference_2,client_order_reference,carrier_booking_reference,carrier_booking_armateur_id,carrier_booking_armateur_id_2,order_item_id,order_item_id_2,order_controlled,operational_details)
   SELECT @id,@Plate,@Cin,@EntryKind,a.number,@booking,a.iso,a.line,a.client_id,@now,@ActorId,@IsTwin,
    b.number,b.iso,b.line,b.reference,a.client_reference,a.reference,a.line,b.line,a.item_id,b.item_id,1,@Details
   FROM @slots a LEFT JOIN @slots b ON b.slot=2 WHERE a.slot=1;
  EXEC internal.record_gate_event @id,N''ENTREE'',@ActorId,@now;
  -- Receipt confirmation is the validated ERO entry and its discharge slip.
  IF @EntryKind=N''loaded'' BEGIN
   DECLARE @receiptBefore nvarchar(max)=(SELECT v.* FROM dbo.truck_visits v WHERE id=@id FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
   DECLARE @receiptDetails nvarchar(max)=N''{"automatic":true,"confirmed_from_entry_slip":true,"physical_exit_observed":false}'';
   INSERT dbo.container_stock_intervals(container_number,client_id,armateur_id,iso_code,start_visit_id,arrived_at,position)
    SELECT number,client_id,line,iso,@id,@now,NULL FROM @slots;
   INSERT dbo.yard_operations(visit_id,kind,container_number,position,performed_at,performed_by)
    SELECT @id,N''depose'',number,NULL,@now,@ActorId FROM @slots WHERE slot=1;
   UPDATE dbo.truck_visits SET engin_at=@now,engin_by=@ActorId,version=version+1 WHERE id=@id;
   EXEC internal.record_gate_event @id,N''DEPOSE'',@ActorId,@now,@receiptDetails,@receiptBefore;
   SET @receiptBefore=(SELECT v.* FROM dbo.truck_visits v WHERE id=@id FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
   UPDATE dbo.truck_visits SET exited_at=@now,exited_by=@ActorId,version=version+1 WHERE id=@id;
   EXEC internal.record_gate_event @id,N''SORTIE'',@ActorId,@now,@receiptDetails,@receiptBefore;
  END;
  DECLARE @response nvarchar(max)=(SELECT id,version,engin_at,exited_at FROM dbo.truck_visits WHERE id=@id FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
  INSERT internal.gate_entry_requests(actor_id,request_id,payload_hash,visit_id,response_json) VALUES(@ActorId,@RequestId,@PayloadHash,@id,@response);
  COMMIT;SELECT @response;
 END TRY BEGIN CATCH IF @@TRANCOUNT>0 ROLLBACK;THROW;END CATCH;
END;';
 -- Existing open ERO receipts with an issued entry slip follow the same rule.
 -- Retain their actual entry date as stock arrival, and audit the reconciliation now.
 DECLARE @visit uniqueidentifier,@version int,@arrived datetimeoffset(6),@completed int=0,@before nvarchar(max),@after nvarchar(max);
 DECLARE @result table(payload nvarchar(max));
 DECLARE @pending table(id uniqueidentifier PRIMARY KEY,version int,entered_at datetimeoffset(6));
 INSERT @pending(id,version,entered_at)
  SELECT v.id,v.version,v.entered_at FROM dbo.truck_visits v
  WHERE v.entry_kind=N'loaded' AND v.order_controlled=1 AND v.engin_at IS NULL AND v.exited_at IS NULL AND v.canceled_at IS NULL
   AND EXISTS(SELECT 1 FROM dbo.generated_documents d WHERE d.visit_id=v.id AND d.kind=N'ENTREE');
 DECLARE receipts CURSOR LOCAL FAST_FORWARD FOR
  SELECT id,version,entered_at FROM @pending ORDER BY entered_at,id;
 OPEN receipts;FETCH NEXT FROM receipts INTO @visit,@version,@arrived;
 WHILE @@FETCH_STATUS=0 BEGIN
  SET @before=(SELECT v.* FROM dbo.truck_visits v WHERE id=@visit FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
  DELETE FROM @result;
  INSERT @result EXEC api.move_visit @ActorId=@DeploymentActor,@VisitId=@visit,@ExpectedVersion=@version,@Mode=N'YARD';
  UPDATE dbo.container_stock_intervals SET arrived_at=@arrived WHERE start_visit_id=@visit AND departed_at IS NULL;
  UPDATE r SET response_json=(SELECT v.id,v.version,v.engin_at,v.exited_at FROM dbo.truck_visits v WHERE v.id=@visit FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER)
   FROM internal.gate_entry_requests r WHERE r.visit_id=@visit;
  SET @after=(SELECT v.*,JSON_QUERY((SELECT s.* FROM dbo.container_stock_intervals s WHERE start_visit_id=@visit FOR JSON PATH)) receipt_stock
   FROM dbo.truck_visits v WHERE v.id=@visit FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,before_data,after_data)
   VALUES(N'truck_visit',CONVERT(nvarchar(36),@visit),N'RESTITUTION_AUTOMATISEE',@DeploymentActor,@before,@after);
  SET @completed+=1;
  FETCH NEXT FROM receipts INTO @visit,@version,@arrived;
 END;CLOSE receipts;DEALLOCATE receipts;
 INSERT internal.application_patches(name) VALUES(N'reporting-restitution-20261124-v1');
 COMMIT;
 SELECT N'RAPPORTS A JOUR - RESTITUTION AUTOMATIQUE DES LE BON DE DECHARGE' AS resultat,@completed restitutions_existantes_reprises;
END TRY BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK;
 THROW;
END CATCH;
