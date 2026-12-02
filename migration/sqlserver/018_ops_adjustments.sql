-- OPS 24/11/2026: suspend only the minimum receiving dwell time, preserving all other rules.
-- Idempotent database patch. A later reactivation is preserved across runtime restarts.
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
 IF @lock<0 THROW 51100, 'Mise a jour OPS occupee.', 1;
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL
  CREATE TABLE internal.application_patches(name nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
   applied_at datetimeoffset(6) NOT NULL DEFAULT TODATETIMEOFFSET(SYSUTCDATETIME(),'+00:00'));
 IF EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'ops-20261124-v1')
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
 EXEC sys.sp_executesql N'CREATE OR ALTER FUNCTION internal.minimum_delivery_hours() RETURNS int AS
BEGIN
 DECLARE @hours int=(SELECT minimum_hours FROM internal.delivery_policy WHERE singleton=1);
 RETURN COALESCE(@hours,24);
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER TRIGGER dbo.protect_delivery_age ON dbo.container_stock_intervals AFTER INSERT,UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS(SELECT 1 FROM inserted i LEFT JOIN deleted d ON d.id=i.id JOIN dbo.truck_visits received ON received.id=i.start_visit_id
    WHERE i.departed_at IS NOT NULL AND (d.departed_at IS NULL OR i.departed_at<>d.departed_at)
      AND (received.entry_kind<>N''loaded'' OR i.departed_at<DATEADD(hour,internal.minimum_delivery_hours(),received.entered_at)))
    THROW 51004, ''Delivery precedes the configured receiving delay or has invalid receiving provenance.'', 1;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.move_visit @ActorId uniqueidentifier,@VisitId uniqueidentifier,@ExpectedVersion int,
 @Mode nvarchar(16),@Container nvarchar(64)=NULL,@Container2 nvarchar(64)=NULL,
 @Position nvarchar(max)=NULL,@Position2 nvarchar(max)=NULL,@Reason nvarchar(max)=NULL,@Details nvarchar(max)=N''{}'' AS
BEGIN
 SET NOCOUNT ON;SET XACT_ABORT ON;
 IF @Mode IS NULL OR @Mode NOT IN(N''YARD'',N''EXIT'',N''EMPTY_EXIT'',N''CANCEL'') OR @ExpectedVersion IS NULL OR @ExpectedVersion<1 THROW 51004, ''Invalid lifecycle request.'', 1;
 IF (@Mode=N''CANCEL'' AND api.can_do(@ActorId,N''admin'')=0)
  OR (@Mode IN(N''EXIT'',N''EMPTY_EXIT'') AND api.can_do(@ActorId,N''sortie'')=0)
  OR (@Mode=N''YARD'' AND api.can_do(@ActorId,N''engin'')=0 AND api.can_do(@ActorId,N''sortie'')=0) THROW 51003, ''Lifecycle permission denied.'', 1;
 EXEC internal.validate_operational_details @Details;
 SET @Container=NULLIF(UPPER(TRIM(@Container)),N'''');SET @Container2=NULLIF(UPPER(TRIM(@Container2)),N'''');
 SET @Position=NULLIF(TRIM(@Position),N'''');SET @Position2=NULLIF(TRIM(@Position2),N'''');SET @Reason=TRIM(@Reason);
 IF DATALENGTH(@Position)>2000 OR DATALENGTH(@Position2)>2000 THROW 51004, ''Position too long.'', 1;
 IF @Mode=N''CANCEL'' AND (@Reason IS NULL OR LEN(@Reason)<3 OR DATALENGTH(@Reason)>2000) THROW 51004, ''Cancellation reason required.'', 1;
 BEGIN TRY
  BEGIN TRANSACTION;EXEC internal.gate_lock @VisitId=@VisitId;
  IF (@Mode=N''CANCEL'' AND api.can_do(@ActorId,N''admin'')=0)
   OR (@Mode IN(N''EXIT'',N''EMPTY_EXIT'') AND api.can_do(@ActorId,N''sortie'')=0)
   OR (@Mode=N''YARD'' AND api.can_do(@ActorId,N''engin'')=0 AND api.can_do(@ActorId,N''sortie'')=0) THROW 51003, ''Lifecycle permission denied.'', 1;
  DECLARE @kind nvarchar(8),@version int,@twin bit,@engin datetimeoffset(6),@closed datetimeoffset(6),@canceled datetimeoffset(6),@controlled bit,
   @before nvarchar(max),@merged nvarchar(max),@now datetimeoffset(6)=TODATETIMEOFFSET(SYSUTCDATETIME(),''+00:00'');
  SELECT @kind=entry_kind,@version=version,@twin=is_twin,@engin=engin_at,@closed=exited_at,@canceled=canceled_at,@controlled=order_controlled,@merged=operational_details,
    @before=(SELECT v.* FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER)
    FROM dbo.truck_visits v WITH(UPDLOCK,HOLDLOCK) WHERE id=@VisitId;
  IF @version IS NULL THROW 51002, ''Visit not found.'', 1;
  IF @version<>@ExpectedVersion THROW 51009, ''Visit changed. Refresh.'', 1;
  IF @closed IS NOT NULL OR @canceled IS NOT NULL THROW 51004, ''Visit already closed.'', 1;
  IF @twin=0 AND (@Container2 IS NOT NULL OR @Position2 IS NOT NULL) THROW 51004, ''Second slot was not reserved.'', 1;
  IF @Mode IN(N''CANCEL'',N''EMPTY_EXIT'') BEGIN
   IF @engin IS NOT NULL OR (@Mode=N''EMPTY_EXIT'' AND @kind<>N''empty'') THROW 51004, ''Cannot cancel a completed physical movement.'', 1;
   IF @Mode=N''EMPTY_EXIT'' SET @Reason=N''Sortie sans prise de conteneur (ressorti a vide)'';
   UPDATE dbo.truck_visits SET canceled_at=@now,canceled_by=@ActorId,cancel_reason=@Reason,version=version+1 WHERE id=@VisitId;
   DECLARE @cancelDetails nvarchar(max)=(SELECT @Reason AS reason FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
   EXEC internal.record_gate_event @VisitId,N''ANNULATION'',@ActorId,@now,@cancelDetails,@before;
  END ELSE BEGIN
   IF @controlled=0 AND NOT EXISTS(SELECT 1 FROM internal.legacy_imported_visits WHERE visit_id=@VisitId) THROW 51004, ''Unregistered legacy visit; import provenance required.'', 1;
   IF @controlled=1 AND EXISTS(SELECT 1 FROM dbo.truck_visits v CROSS APPLY(VALUES(v.order_item_id,v.iso_code,v.armateur_id),(CASE WHEN v.is_twin=1 THEN v.order_item_id_2 END,v.iso_code_2,v.armateur_id_2)) x(item,iso,line)
    LEFT JOIN dbo.transport_order_items i ON i.id=x.item LEFT JOIN dbo.transport_orders o ON o.id=i.order_id
    WHERE v.id=@VisitId AND (x.item IS NOT NULL OR x.iso IS NOT NULL) AND
     (i.id IS NULL OR o.active=0 OR x.iso IS DISTINCT FROM i.iso_code OR x.line IS DISTINCT FROM i.armateur_id OR o.direction<>CASE WHEN @kind=N''loaded'' THEN N''RESTITUTION'' ELSE N''LIVRAISON'' END))
     THROW 51004, ''Reserved order, carrier or ISO changed.'', 1;
   DECLARE @key nvarchar(100),@value nvarchar(max);
   DECLARE detail_cursor CURSOR LOCAL FAST_FORWARD FOR SELECT [key],value FROM OPENJSON(@Details);
   OPEN detail_cursor;FETCH NEXT FROM detail_cursor INTO @key,@value;
   WHILE @@FETCH_STATUS=0 BEGIN
    SET @merged=JSON_MODIFY(@merged,N''$.''+@key,@value);FETCH NEXT FROM detail_cursor INTO @key,@value;
   END;CLOSE detail_cursor;DEALLOCATE detail_cursor;
   UPDATE dbo.truck_visits SET operational_details=@merged WHERE id=@VisitId;
   DECLARE @slots table(slot int PRIMARY KEY,number nvarchar(64) COLLATE Latin1_General_100_BIN2,
    iso nvarchar(4) COLLATE Latin1_General_100_BIN2,line nvarchar(64) COLLATE Latin1_General_100_BIN2,position nvarchar(max),stock_id uniqueidentifier);
   INSERT @slots(slot,number,iso,line,position)
    SELECT 1,CASE WHEN @kind=N''empty'' AND @engin IS NULL THEN @Container ELSE container_number END,iso_code,armateur_id,@Position FROM dbo.truck_visits WHERE id=@VisitId;
   IF @twin=1 INSERT @slots(slot,number,iso,line,position)
    SELECT 2,CASE WHEN @kind=N''empty'' AND @engin IS NULL THEN @Container2 ELSE container_number_2 END,iso_code_2,armateur_id_2,@Position2 FROM dbo.truck_visits WHERE id=@VisitId;
   IF EXISTS(SELECT 1 FROM @slots WHERE internal.valid_container_number(number)=0 OR iso IS NULL OR line IS NULL)
    OR EXISTS(SELECT number FROM @slots GROUP BY number HAVING COUNT(*)>1) THROW 51004, ''Distinct valid container numbers required for every reserved slot.'', 1;
   IF @twin=1 AND EXISTS(SELECT 1 FROM @slots WHERE LEFT(iso,1)<>N''2'') THROW 51004, ''Twin requires two 20-foot containers.'', 1;
   -- Once loaded/picked up, callers cannot replace the archived identity at exit.
   IF (@kind=N''loaded'' OR @engin IS NOT NULL) AND
    ((@Container IS NOT NULL AND @Container<>(SELECT number FROM @slots WHERE slot=1)) OR (@Container2 IS NOT NULL AND @Container2<>(SELECT number FROM @slots WHERE slot=2))) THROW 51004, ''Container identity is immutable after movement.'', 1;
   IF @kind=N''empty'' AND EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_blocks b ON b.container_number=s.number WHERE b.blocked=1) THROW 51004, ''Container blocked: delivery prohibited.'', 1;
   IF @engin IS NULL BEGIN
    IF @kind=N''loaded'' BEGIN
     IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_stock_intervals c ON c.container_number=s.number WHERE c.departed_at IS NULL) THROW 51004, ''Container already in stock.'', 1;
     INSERT dbo.container_stock_intervals(container_number,client_id,armateur_id,iso_code,start_visit_id,arrived_at,position)
      SELECT s.number,v.client_id,s.line,s.iso,@VisitId,@now,s.position FROM @slots s CROSS JOIN dbo.truck_visits v WHERE v.id=@VisitId;
    END ELSE BEGIN
     UPDATE s SET stock_id=c.id FROM @slots s JOIN dbo.container_stock_intervals c WITH(UPDLOCK,HOLDLOCK)
      ON c.container_number=s.number AND c.departed_at IS NULL
      JOIN dbo.truck_visits received ON received.id=c.start_visit_id
      JOIN dbo.containers registered ON registered.number=c.container_number
      WHERE c.iso_code=s.iso AND c.armateur_id=s.line AND registered.iso_code=s.iso AND registered.armateur_id=s.line
       AND received.entry_kind=N''loaded'' AND received.canceled_at IS NULL AND @now>=DATEADD(hour,internal.minimum_delivery_hours(),received.entered_at);
     IF EXISTS(SELECT 1 FROM @slots WHERE stock_id IS NULL) THROW 51004, ''Stock absent, ISO/carrier incompatible or receiving delay not met.'', 1;
     UPDATE c SET departed_at=@now,end_visit_id=@VisitId FROM dbo.container_stock_intervals c JOIN @slots s ON s.stock_id=c.id;
     UPDATE dbo.truck_visits SET container_number=(SELECT number FROM @slots WHERE slot=1),container_number_2=(SELECT number FROM @slots WHERE slot=2) WHERE id=@VisitId;
    END;
    INSERT dbo.yard_operations(visit_id,kind,container_number,position,performed_at,performed_by)
     SELECT @VisitId,CASE WHEN @kind=N''loaded'' THEN N''depose'' ELSE N''prise'' END,number,position,@now,@ActorId FROM @slots WHERE slot=1;
    UPDATE dbo.truck_visits SET engin_at=@now,engin_by=@ActorId,version=version+1 WHERE id=@VisitId;
    DECLARE @action nvarchar(64)=CASE WHEN @kind=N''loaded'' THEN N''DEPOSE'' ELSE N''PRISE'' END;
    EXEC internal.record_gate_event @VisitId,@action,@ActorId,@now,N''{}'',@before;
   END ELSE IF @Mode=N''YARD'' THROW 51004, ''Yard operation already performed.'', 1;
   -- A receiving truck is closed only after both stock insertions succeed.
   IF @kind=N''loaded'' OR @Mode=N''EXIT'' BEGIN
    IF @kind=N''loaded'' AND EXISTS(SELECT 1 FROM @slots s WHERE NOT EXISTS(SELECT 1 FROM dbo.container_stock_intervals c WHERE c.container_number=s.number AND c.start_visit_id=@VisitId)) THROW 51004, ''Deposit incomplete.'', 1;
    SELECT @before=(SELECT v.* FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER) FROM dbo.truck_visits v WHERE id=@VisitId;
    UPDATE dbo.truck_visits SET exited_at=@now,exited_by=@ActorId,version=version+1 WHERE id=@VisitId;
    DECLARE @exitDetails nvarchar(max)=CASE WHEN @kind=N''loaded'' THEN N''{"automatic":true,"reason":"Cloture apres restitution","physical_exit_observed":false}'' ELSE N''{}'' END;
    EXEC internal.record_gate_event @VisitId,N''SORTIE'',@ActorId,@now,@exitDetails,@before;
   END;
  END;
  DECLARE @response nvarchar(max)=(SELECT id,version,engin_at,exited_at,canceled_at FROM dbo.truck_visits WHERE id=@VisitId FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
  COMMIT;SELECT @response;
 END TRY BEGIN CATCH IF @@TRANCOUNT>0 ROLLBACK;THROW;END CATCH;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.gate_stock @ActorId uniqueidentifier,@AfterId uniqueidentifier=NULL,@PageSize int=200,@Iso nvarchar(4)=NULL,@Line nvarchar(64)=NULL AS
BEGIN
 SET NOCOUNT ON;
 IF api.can_do(@ActorId,N''read'')=0 THROW 51003, ''Read denied.'', 1;
 IF @PageSize IS NULL OR @PageSize NOT BETWEEN 1 AND 1000 THROW 51004, ''Invalid page.'', 1;
 SELECT (SELECT TOP(@PageSize) s.id,s.container_number,s.client_id,s.iso_code,s.armateur_id,s.arrived_at,s.position,r.entered_at AS receiving_truck_entered_at,
  CONVERT(bit,COALESCE(b.blocked,0)) AS blocked,
  CONVERT(bit,CASE WHEN COALESCE(b.blocked,0)=0 AND r.entry_kind=N''loaded'' AND r.canceled_at IS NULL AND TODATETIMEOFFSET(SYSUTCDATETIME(),''+00:00'')>=DATEADD(hour,internal.minimum_delivery_hours(),r.entered_at) THEN 1 ELSE 0 END) AS delivery_ready
  FROM dbo.container_stock_intervals s JOIN dbo.truck_visits r ON r.id=s.start_visit_id LEFT JOIN dbo.container_blocks b ON b.container_number=s.container_number
  WHERE s.departed_at IS NULL AND (@AfterId IS NULL OR s.id>@AfterId) AND (@Iso IS NULL OR s.iso_code=@Iso) AND (@Line IS NULL OR s.armateur_id=@Line) ORDER BY s.id FOR JSON PATH);
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.force_pickup @ActorId uniqueidentifier,@VisitId uniqueidentifier,@ExpectedVersion int,@Container nvarchar(64),@Reason nvarchar(max) AS
BEGIN
 SET NOCOUNT ON;SET XACT_ABORT ON;
 SET @Container=UPPER(TRIM(@Container));SET @Reason=TRIM(@Reason);
 IF api.can_do(@ActorId,N''admin'')=0 THROW 51003, ''Admin required.'', 1;
 IF internal.valid_container_number(@Container)=0 OR @Reason IS NULL OR LEN(@Reason)<10 OR DATALENGTH(@Reason)>2000 OR @ExpectedVersion IS NULL OR @ExpectedVersion<1 THROW 51004, ''Valid number, detailed reason and version required.'', 1;
 BEGIN TRY
  BEGIN TRANSACTION;EXEC internal.gate_lock @VisitId=@VisitId;
  IF api.can_do(@ActorId,N''admin'')=0 THROW 51003, ''Admin required.'', 1;
  DECLARE @version int,@iso nvarchar(4),@line nvarchar(64),@before nvarchar(max),@now datetimeoffset(6)=TODATETIMEOFFSET(SYSUTCDATETIME(),''+00:00''),@id uniqueidentifier=NEWID();
  SELECT @version=version,@iso=iso_code,@line=armateur_id,@before=(SELECT v.* FOR JSON PATH,WITHOUT_ARRAY_WRAPPER)
   FROM dbo.truck_visits v WITH(UPDLOCK,HOLDLOCK) WHERE id=@VisitId AND entry_kind=N''empty'' AND is_twin=0 AND order_controlled=1 AND engin_at IS NULL AND exited_at IS NULL AND canceled_at IS NULL;
  IF @version IS NULL THROW 51004, ''A pending single-container, order-controlled delivery is required.'', 1;
  IF @version<>@ExpectedVersion THROW 51009, ''Visit changed. Refresh.'', 1;
  IF NOT EXISTS(SELECT 1 FROM dbo.truck_visits v JOIN dbo.transport_order_items i ON i.id=v.order_item_id JOIN dbo.transport_orders o ON o.id=i.order_id
   WHERE v.id=@VisitId AND o.active=1 AND o.direction=N''LIVRAISON'' AND i.iso_code=@iso AND i.armateur_id=@line) THROW 51004, ''Reserved order no longer matches.'', 1;
  IF EXISTS(SELECT 1 FROM dbo.container_stock_intervals WHERE container_number=@Container AND departed_at IS NULL) THROW 51004, ''Container is in stock: use normal pickup.'', 1;
  IF EXISTS(SELECT 1 FROM dbo.container_blocks WHERE container_number=@Container AND blocked=1) THROW 51004, ''Container is blocked.'', 1;
  IF EXISTS(SELECT 1 FROM dbo.truck_visits WHERE entry_kind=N''loaded'' AND canceled_at IS NULL AND (container_number=@Container OR container_number_2=@Container) AND @now<DATEADD(hour,internal.minimum_delivery_hours(),entered_at)) THROW 51004, ''Configured receiving delay still applies.'', 1;
  IF EXISTS(SELECT 1 FROM dbo.truck_visits WHERE id<>@VisitId AND canceled_at IS NULL AND exited_at IS NULL AND (container_number=@Container OR container_number_2=@Container)) THROW 51009, ''Container active on another visit.'', 1;
  IF EXISTS(SELECT 1 FROM dbo.containers WHERE number=@Container AND (iso_code<>@iso OR armateur_id<>@line)) THROW 51004, ''Container ISO/carrier mismatch.'', 1;
  IF NOT EXISTS(SELECT 1 FROM dbo.containers WHERE number=@Container) INSERT dbo.containers(number,iso_code,armateur_id,source) VALUES(@Container,@iso,@line,N''manual'');
  INSERT dbo.yard_operations(visit_id,kind,container_number,performed_by,performed_at) VALUES(@VisitId,N''prise'',@Container,@ActorId,@now);
  UPDATE dbo.truck_visits SET container_number=@Container,engin_at=@now,engin_by=@ActorId,version=version+1 WHERE id=@VisitId;
  INSERT dbo.forced_container_actions(id,visit_id,container_number,action,reason,actor_id,occurred_at) VALUES(@id,@VisitId,@Container,N''PRISE_SANS_STOCK'',@Reason,@ActorId,@now);
  DECLARE @details nvarchar(max)=(SELECT @Container container,CONVERT(bit,1) forced,@Reason reason FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
  EXEC internal.record_gate_event @VisitId,N''PRISE'',@ActorId,@now,@details,@before;
  DECLARE @result nvarchar(max)=(SELECT @id id,@version+1 version FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
  COMMIT;SELECT @result;
 END TRY BEGIN CATCH IF @@TRANCOUNT>0 ROLLBACK;THROW;END CATCH;
END;';
 EXEC sys.sp_executesql N'IF internal.minimum_delivery_hours()<>0 THROW 51100, ''Suspension du delai non validee.'', 1;';
 INSERT internal.application_patches(name) VALUES(N'ops-20261124-v1');
 COMMIT;
 SELECT N'AJUSTEMENTS OPS INSTALLES - DELAI 24H SUSPENDU' AS resultat;
END TRY BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK;
 THROW;
END CATCH;
