-- EDO/ERO : armateur commun, catalogue ISO ferme, echeance et motifs precis.
-- Les ordres existants gardent leur date vide ; les identites historiques sont conservees.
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
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL OR OBJECT_ID(N'internal.assert_navis_receipt',N'P') IS NULL
  THROW 51100, 'Installer les mises a jour precedentes, dont24.', 1;
 EXEC internal.gate_lock;
 IF COL_LENGTH(N'dbo.transport_orders',N'valid_until') IS NULL ALTER TABLE dbo.transport_orders ADD valid_until date NULL;
 EXEC sys.sp_executesql N'CREATE OR ALTER FUNCTION internal.order_iso_allowed(@Iso nvarchar(4)) RETURNS bit AS
BEGIN
 RETURN CASE WHEN @Iso COLLATE Latin1_General_100_BIN2 IN(N''22G0'',N''22G1'',N''42G0'',N''42G1'',N''45G0'',N''45G1'',N''L2G1'',N''L5G1'',N''22R1'',N''42R1'',N''45R1'') THEN 1 ELSE 0 END;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE internal.assert_order_items @Items nvarchar(max),@OrderId uniqueidentifier=NULL AS
BEGIN
 SET NOCOUNT ON;
 IF (SELECT COUNT(DISTINCT armateur_id) FROM api.parse_items(@Items))>1 AND
  (@OrderId IS NULL OR EXISTS(SELECT 1 FROM api.parse_items(@Items) i LEFT JOIN dbo.transport_order_items d
   ON d.id=i.id AND d.order_id=@OrderId WHERE d.id IS NULL OR d.armateur_id<>i.armateur_id))
  THROW 51220, ''Un seul armateur est autorise par EDO ou ERO.'', 1;
 -- A used historical identity may only be retained unchanged, never introduced or modified.
 IF EXISTS(SELECT 1 FROM api.parse_items(@Items) i WHERE internal.order_iso_allowed(i.iso_code)=0 AND NOT EXISTS(
  SELECT 1 FROM dbo.transport_order_items d WHERE d.id=i.id AND d.order_id=@OrderId
   AND d.iso_code=i.iso_code AND d.armateur_id=i.armateur_id
   AND EXISTS(SELECT 1 FROM dbo.truck_visits v WHERE v.order_item_id=d.id OR v.order_item_id_2=d.id)))
  THROW 51221, ''ISO non autorise dans le catalogue Zenata.'', 1;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE internal.assert_order_open @OrderId uniqueidentifier AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, ''Order validation requires a transaction.'', 1;
 DECLARE @active bit,@until date;
 SELECT @active=active,@until=valid_until FROM dbo.transport_orders WITH(HOLDLOCK) WHERE id=@OrderId;
 IF @active IS NULL OR @active=0 THROW 51231, ''Ordre absent ou inactif.'', 1;
 IF @until IS NOT NULL AND @until<CONVERT(date,SYSUTCDATETIME() AT TIME ZONE ''UTC'' AT TIME ZONE ''Morocco Standard Time'') THROW 51223, ''Date limite depassee : ordre expire.'', 1;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE internal.assert_visit_orders @VisitId uniqueidentifier AS
BEGIN
 SET NOCOUNT ON;
 DECLARE @order uniqueidentifier;
 DECLARE visit_orders CURSOR LOCAL FAST_FORWARD FOR
  SELECT DISTINCT i.order_id FROM dbo.truck_visits v JOIN dbo.transport_order_items i
   ON i.id=v.order_item_id OR (v.is_twin=1 AND i.id=v.order_item_id_2)
   WHERE v.id=@VisitId AND v.order_controlled=1 ORDER BY i.order_id;
 OPEN visit_orders;FETCH NEXT FROM visit_orders INTO @order;
 WHILE @@FETCH_STATUS=0 BEGIN EXEC internal.assert_order_open @order;FETCH NEXT FROM visit_orders INTO @order;END;
 CLOSE visit_orders;DEALLOCATE visit_orders;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE internal.assert_navis_receipt
 @Container nvarchar(64),@Line nvarchar(64),@Iso nvarchar(4) AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, ''Navis receipt check requires a transaction.'', 1;
 IF OBJECT_ID(N''dbo.container_reference'',N''U'') IS NULL THROW 51210, ''Navis reference unavailable.'', 1;
 DECLARE @navisLine nvarchar(64),@length smallint,@expected smallint,@navisIso nvarchar(4);
 -- HOLDLOCK retains the observed reference until the complete receipt commits.
 SELECT @navisLine=line_operator,@length=length_feet,@navisIso=iso_code FROM dbo.container_reference WITH(HOLDLOCK)
  WHERE container_number=@Container COLLATE Latin1_General_100_BIN2;
 IF @navisLine IS NULL THROW 51211, ''Container absent from Navis reference.'', 1;
 IF @navisLine=N''UNK'' OR NOT EXISTS(SELECT 1 FROM dbo.armateurs WITH(HOLDLOCK)
  WHERE id=@navisLine COLLATE Latin1_General_100_BIN2 AND active=1)
  THROW 51212, ''Navis line operator unknown or inactive.'', 1;
 IF @navisLine COLLATE Latin1_General_100_BIN2<>@Line COLLATE Latin1_General_100_BIN2
  THROW 51213, ''Navis line operator differs from ERO item.'', 1;
 IF internal.order_iso_allowed(@navisIso)=0 THROW 51221, ''ISO N4 non autorise a Zenata.'', 1;
 SET @expected=CASE LEFT(@Iso,1) WHEN N''2'' THEN 20 WHEN N''4'' THEN 40 WHEN N''L'' THEN 45 END;
 IF @expected IS NULL OR @length IS NULL OR @length<>@expected
  THROW 51214, ''Navis length differs from ERO item.'', 1;
 IF @navisIso COLLATE Latin1_General_100_BIN2<>@Iso COLLATE Latin1_General_100_BIN2 THROW 51215, ''ISO N4 different de l article ERO.'', 1;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.create_order @ActorId uniqueidentifier,@Kind nvarchar(32),@Reference nvarchar(max),@Items nvarchar(max),@ValidUntil date=NULL AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  IF api.can_do(@ActorId,N''entree'')=0 THROW 51003, ''Order creation denied.'', 1;
  IF @Kind NOT IN (N''EDO'',N''ERO'') OR @Kind IS NULL THROW 51004, ''Only EDO and ERO can be created.'', 1;
  SET @Reference=UPPER(TRIM(@Reference));
  IF @Reference IS NULL OR LEN(@Reference) NOT BETWEEN 1 AND 150 THROW 51004, ''Reference is required, up to 150 characters.'', 1;
  IF @ValidUntil IS NULL OR @ValidUntil<CONVERT(date,SYSUTCDATETIME() AT TIME ZONE ''UTC'' AT TIME ZONE ''Morocco Standard Time'') THROW 51222, ''Date limite requise et non depassee.'', 1;
  EXEC api.validate_items @Items;
  EXEC internal.assert_order_items @Items;
  IF EXISTS(SELECT 1 FROM api.parse_items(@Items) i LEFT JOIN dbo.armateurs a ON a.id=i.armateur_id WHERE a.id IS NULL OR a.active=0)
    THROW 51004, ''Active carrier required.'', 1;
  IF EXISTS(SELECT 1 FROM api.parse_items(@Items) WHERE id IS NOT NULL) THROW 51004, ''New items cannot supply existing IDs.'', 1;
  BEGIN TRY
    BEGIN TRANSACTION;
    DECLARE @id uniqueidentifier=NEWID(),@carrier nvarchar(64)=(SELECT TOP(1) armateur_id FROM api.parse_items(@Items) ORDER BY armateur_id,iso_code);
    INSERT dbo.transport_orders(id,kind,direction,reference,armateur_id,created_by,updated_by,valid_until)
      VALUES(@id,@Kind,CASE WHEN @Kind=N''EDO'' THEN N''LIVRAISON'' ELSE N''RESTITUTION'' END,@Reference,@carrier,@ActorId,@ActorId,@ValidUntil);
    INSERT dbo.transport_order_items(order_id,armateur_id,iso_code,quantity)
      SELECT @id,armateur_id,iso_code,quantity FROM api.parse_items(@Items);
    INSERT dbo.audit_logs(entity,entity_id,action,actor_id,after_data)
      VALUES(N''transport_order'',CONVERT(nvarchar(36),@id),N''CREATION'',@ActorId,
        (SELECT @Reference reference,@Kind kind,@ValidUntil valid_until,JSON_QUERY(@Items) items FOR JSON PATH,WITHOUT_ARRAY_WRAPPER));
    COMMIT;
    SELECT (SELECT @id id,1 version FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
  END TRY BEGIN CATCH IF @@TRANCOUNT>0 ROLLBACK; THROW; END CATCH;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.update_order @ActorId uniqueidentifier,@OrderId uniqueidentifier,@ExpectedVersion int,@Items nvarchar(max),@ValidUntil date=NULL AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  IF api.can_do(@ActorId,N''entree'')=0 THROW 51003, ''Order modification denied.'', 1;
  IF @ValidUntil IS NULL THROW 51222, ''Date limite requise.'', 1;
  EXEC api.validate_items @Items;
  BEGIN TRY
    BEGIN TRANSACTION;
    SET @OrderId=COALESCE((SELECT order_id FROM internal.transport_order_aliases WHERE alias_id=@OrderId),@OrderId);
    DECLARE @version int,@before nvarchar(max),@after nvarchar(max);
    SELECT @version=version FROM dbo.transport_orders WITH(UPDLOCK,HOLDLOCK) WHERE id=@OrderId;
    IF @version IS NULL THROW 51002, ''Order not found.'', 1;
    IF @ExpectedVersion IS NULL OR @version<>@ExpectedVersion THROW 51009, ''Order changed. Refresh before saving.'', 1;
    DECLARE @locked int;
    SELECT @locked=COUNT(*) FROM dbo.transport_order_items WITH(UPDLOCK,HOLDLOCK) WHERE order_id=@OrderId;
    EXEC internal.assert_order_items @Items,@OrderId;
    IF EXISTS(SELECT 1 FROM api.parse_items(@Items) i LEFT JOIN dbo.transport_order_items d ON d.id=i.id AND d.order_id=@OrderId WHERE i.id IS NOT NULL AND d.id IS NULL)
      THROW 51004, ''Item does not belong to this order.'', 1;
    IF EXISTS(SELECT id FROM api.parse_items(@Items) WHERE id IS NOT NULL GROUP BY id HAVING COUNT(*)>1)
      THROW 51004, ''Repeated item ID.'', 1;
    IF EXISTS(SELECT 1 FROM api.parse_items(@Items) i LEFT JOIN dbo.transport_order_items d ON d.id=i.id
      LEFT JOIN dbo.armateurs a ON a.id=i.armateur_id WHERE a.id IS NULL OR (a.active=0 AND (d.id IS NULL OR d.armateur_id<>i.armateur_id)))
      THROW 51004, ''Active carrier required for new or changed items.'', 1;
    SET @before=(SELECT o.*,JSON_QUERY((SELECT * FROM dbo.transport_order_items WHERE order_id=@OrderId FOR JSON PATH)) items FROM dbo.transport_orders o WHERE id=@OrderId FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
    -- Remove unused omitted rows before changing keys; used rows are protected by the trigger.
    DELETE d FROM dbo.transport_order_items d WHERE d.order_id=@OrderId AND NOT EXISTS(SELECT 1 FROM api.parse_items(@Items) i WHERE i.id=d.id);
    UPDATE d SET iso_code=i.iso_code,armateur_id=i.armateur_id,quantity=i.quantity
      FROM dbo.transport_order_items d JOIN api.parse_items(@Items) i ON i.id=d.id WHERE d.order_id=@OrderId;
    INSERT dbo.transport_order_items(order_id,armateur_id,iso_code,quantity)
      SELECT @OrderId,armateur_id,iso_code,quantity FROM api.parse_items(@Items) WHERE id IS NULL;
    UPDATE dbo.transport_orders SET valid_until=@ValidUntil,armateur_id=(SELECT TOP(1) armateur_id FROM api.parse_items(@Items) ORDER BY armateur_id),version=version+1,updated_at=TODATETIMEOFFSET(SYSUTCDATETIME(),''+00:00''),updated_by=@ActorId WHERE id=@OrderId;
    SET @after=(SELECT o.*,JSON_QUERY((SELECT * FROM dbo.transport_order_items WHERE order_id=@OrderId FOR JSON PATH)) items FROM dbo.transport_orders o WHERE id=@OrderId FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
    INSERT dbo.audit_logs(entity,entity_id,action,actor_id,before_data,after_data) VALUES(N''transport_order'',CONVERT(nvarchar(36),@OrderId),N''MODIFICATION'',@ActorId,@before,@after);
    COMMIT;
    SELECT (SELECT @version+1 version FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
  END TRY BEGIN CATCH IF @@TRANCOUNT>0 ROLLBACK; THROW; END CATCH;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.order_items_status @ActorId uniqueidentifier,@Direction nvarchar(16)=NULL AS
BEGIN
  SET NOCOUNT ON;
  IF api.can_do(@ActorId,N''read'')=0 THROW 51003, ''Access denied.'', 1;
  SELECT (SELECT i.id,i.order_id,i.armateur_id,i.iso_code,i.quantity,o.reference,o.kind,o.direction,
    o.active,o.version,o.updated_at,o.valid_until,CONVERT(bit,CASE WHEN o.valid_until<CONVERT(date,SYSUTCDATETIME() AT TIME ZONE ''UTC'' AT TIME ZONE ''Morocco Standard Time'') THEN 1 ELSE 0 END) expired,t.ever_used,t.reserved,t.completed,i.quantity-t.reserved-t.completed remaining
    FROM dbo.transport_order_items i JOIN dbo.transport_orders o ON o.id=i.order_id
    CROSS APPLY (SELECT COUNT_BIG(*) ever_used,
      COALESCE(SUM(CASE WHEN canceled_at IS NULL AND engin_at IS NULL AND exited_at IS NULL THEN 1 ELSE 0 END),0) reserved,
      COALESCE(SUM(CASE WHEN canceled_at IS NULL AND (engin_at IS NOT NULL OR exited_at IS NOT NULL) THEN 1 ELSE 0 END),0) completed
      FROM (SELECT canceled_at,engin_at,exited_at FROM dbo.truck_visits WHERE order_item_id=i.id
        UNION ALL SELECT canceled_at,engin_at,exited_at FROM dbo.truck_visits WHERE order_item_id_2=i.id) a) t
    WHERE @Direction IS NULL OR o.direction=@Direction
    ORDER BY o.created_at DESC,i.armateur_id,i.iso_code FOR JSON PATH);
END;';
 DECLARE @definition nvarchar(max),@parameters int,@anchor int,@proc nvarchar(128);
 DECLARE @names table(name nvarchar(128) PRIMARY KEY);
 INSERT @names VALUES(N'api.enter_visit'),(N'api.enter_visit_once');
 DECLARE entry_apis CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM @names ORDER BY name;
 OPEN entry_apis;FETCH NEXT FROM entry_apis INTO @proc;
 WHILE @@FETCH_STATUS=0 BEGIN
  SET @definition=OBJECT_DEFINITION(OBJECT_ID(@proc));
  IF @definition IS NULL THROW 51100, 'Procedure entree absente.', 1;
  IF CHARINDEX(N'ORDER_CONTROLS_V11',@definition)=0 BEGIN
   SET @anchor=CHARINDEX(N'-- NAVIS_RECEIPT_CHECK_V1',@definition);
   SET @parameters=CHARINDEX(N'@ActorId',@definition);
   IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat entree inconnu.', 1;
   SET @definition=STUFF(@definition,@anchor,0,N'-- ORDER_CONTROLS_V11
  IF EXISTS(SELECT 1 FROM @slots WHERE internal.order_iso_allowed(iso)=0) THROW 51221, ''ISO de l ordre non autorise a Zenata.'', 1;
  DECLARE @validOrder uniqueidentifier;
  DECLARE valid_orders CURSOR LOCAL FAST_FORWARD FOR SELECT DISTINCT order_id FROM @slots ORDER BY order_id;
  OPEN valid_orders;FETCH NEXT FROM valid_orders INTO @validOrder;
  WHILE @@FETCH_STATUS=0 BEGIN EXEC internal.assert_order_open @validOrder;FETCH NEXT FROM valid_orders INTO @validOrder;END;
  CLOSE valid_orders;DEALLOCATE valid_orders;
  ');
   SET @definition=REPLACE(@definition,N'IF EXISTS(SELECT 1 FROM @slots WHERE order_id IS NULL OR (@IsTwin=1 AND LEFT(iso,1)<>N''2'')) THROW 51004, ''Order item inactive, wrong direction or invalid twin size.'', 1;',N'IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.transport_order_items i ON i.id=s.item_id JOIN dbo.transport_orders o ON o.id=i.order_id
    WHERE o.direction<>CASE WHEN @EntryKind=N''loaded'' THEN N''RESTITUTION'' ELSE N''LIVRAISON'' END) THROW 51241, ''Type d ordre incompatible avec cette operation.'', 1;
  IF EXISTS(SELECT 1 FROM @slots WHERE order_id IS NULL) THROW 51231, ''Ordre ou article absent ou inactif.'', 1;
  IF @IsTwin=1 AND EXISTS(SELECT 1 FROM @slots WHERE LEFT(iso,1)<>N''2'') THROW 51237, ''Deux TC exigent deux articles20 pieds.'', 1;');
   SET @definition=REPLACE(@definition,N'THROW 51004, ''Order quantity exhausted.''',N'THROW 51230, ''Quantite de l ordre epuisee.''');
   SET @definition=REPLACE(@definition,N'THROW 51004, ''Order item inactive, wrong direction or invalid twin size.''',N'THROW 51231, ''Article inactif, mauvaise operation ou taille incompatible avec deux TC.''');
   SET @definition=REPLACE(@definition,N'THROW 51004, ''Container already in stock or on an active truck.''',N'THROW 51232, ''TC deja en stock ou reserve sur une visite active.''');
   SET @definition=REPLACE(@definition,N'THROW 51004, ''Twin items require the same business client/order.''',N'THROW 51242, ''Les deux articles doivent appartenir au meme client et ordre client.''');
   SET @definition=N'ALTER PROCEDURE [api].'+QUOTENAME(PARSENAME(@proc,1))+N' '+SUBSTRING(@definition,@parameters,LEN(@definition));
   EXEC sys.sp_executesql @definition;
  END;
  FETCH NEXT FROM entry_apis INTO @proc;
 END;CLOSE entry_apis;DEALLOCATE entry_apis;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.move_visit'));
 IF @definition IS NULL THROW 51100, 'Procedure sortie absente.', 1;
 IF CHARINDEX(N'ORDER_CONTROLS_V11',@definition)=0 BEGIN
  SET @anchor=CHARINDEX(N'IF @controlled=0 AND NOT EXISTS',@definition);
  SET @parameters=CHARINDEX(N'@ActorId',@definition);
  IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor OR CHARINDEX(N'IF @kind=N''empty'' AND EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_blocks',@definition)=0
   THROW 51100, 'Contrat sortie inconnu.', 1;
  SET @definition=STUFF(@definition,@anchor,0,N'IF @controlled=1 EXEC internal.assert_visit_orders @VisitId;
   ');
  SET @anchor=CHARINDEX(N'IF @kind=N''empty'' AND EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_blocks',@definition);
  SET @definition=STUFF(@definition,@anchor,0,N'-- ORDER_CONTROLS_V11: distinguish stock absence from carrier/ISO mismatch before any stock write.
   IF @kind=N''empty'' AND @engin IS NULL BEGIN
    IF EXISTS(SELECT 1 FROM @slots s WHERE NOT EXISTS(SELECT 1 FROM dbo.container_stock_intervals c
     WHERE c.container_number=s.number AND c.departed_at IS NULL)) THROW 51234, ''Conteneur absent du stock disponible.'', 1;
    IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_stock_intervals c ON c.container_number=s.number AND c.departed_at IS NULL
     WHERE c.armateur_id<>s.line) THROW 51238, ''Armateur du stock different de l EDO.'', 1;
    IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_stock_intervals c ON c.container_number=s.number AND c.departed_at IS NULL
     WHERE c.iso_code<>s.iso) THROW 51235, ''ISO du stock different de l EDO.'', 1;
   END;
   ');
  SET @definition=REPLACE(@definition,N'THROW 51004, ''Container blocked: delivery prohibited.'', 1;',N'BEGIN
    DECLARE @holdMessage nvarchar(2048);
    SELECT TOP(1) @holdMessage=N''Livraison bloquee : ''+b.container_number COLLATE Latin1_General_100_BIN2+N'' - ''+b.reason COLLATE Latin1_General_100_BIN2
     FROM @slots s JOIN dbo.container_blocks b ON b.container_number=s.number WHERE b.blocked=1 ORDER BY b.container_number;
    THROW 51233,@holdMessage,1;
   END;');
  SET @definition=REPLACE(@definition,N'THROW 51004, ''Visit already closed.''',N'THROW 51236, ''Visite deja cloturee ou annulee.''');
  SET @definition=N'ALTER PROCEDURE [api].[move_visit] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
 END;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.force_pickup'));
 IF @definition IS NULL THROW 51100, 'Procedure de prise absente.', 1;
 IF CHARINDEX(N'ORDER_CONTROLS_V11',@definition)=0 BEGIN
  SET @anchor=CHARINDEX(N'IF NOT EXISTS(SELECT 1 FROM dbo.truck_visits v JOIN dbo.transport_order_items',@definition);
  SET @parameters=CHARINDEX(N'@ActorId',@definition);
  IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat prise inconnu.', 1;
  SET @definition=STUFF(@definition,@anchor,0,N'-- ORDER_CONTROLS_V11
  EXEC internal.assert_visit_orders @VisitId;
  ');
  SET @definition=N'ALTER PROCEDURE [api].[force_pickup] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
 END;
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'order-controls-20261125-v11') INSERT internal.application_patches(name) VALUES(N'order-controls-20261125-v11');
 COMMIT;
 SELECT N'CONTROLES ORDRES ET N4 VALIDES : ARMATEUR UNIQUE, ISO AUTORISES ET DATE LIMITE' resultat;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
