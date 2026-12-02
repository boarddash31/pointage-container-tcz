-- OPS du27/11/2026 : dates transitoires,13 ISO, motifs et formats45 regroupes comme40.
-- Les longueurs N4 restent physiques. Aucun stock, compte, ordre ou bon historique reecrit.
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
 IF OBJECT_ID(N'internal.assert_order_open',N'P') IS NULL OR COL_LENGTH(N'dbo.transport_orders',N'valid_until') IS NULL
  THROW 51100, 'Installer les controles ordres25 avant26.', 1;
 EXEC internal.gate_lock;
 IF OBJECT_ID(N'internal.order_deadline_policy',N'U') IS NULL
  CREATE TABLE internal.order_deadline_policy(singleton bit NOT NULL PRIMARY KEY CHECK(singleton=1),manual_edits_enabled bit NOT NULL);
 IF NOT EXISTS(SELECT 1 FROM internal.order_deadline_policy WHERE singleton=1)
  INSERT internal.order_deadline_policy VALUES(1,1);
 -- Reapplying never re-enables an IT-disabled manual-edit policy.
 EXEC sys.sp_executesql N'CREATE OR ALTER FUNCTION internal.order_iso_allowed(@Iso nvarchar(4)) RETURNS bit AS
BEGIN RETURN CASE WHEN @Iso COLLATE Latin1_General_100_BIN2 IN(N''45G1'',N''22G1'',N''55G1'',N''45R1'',N''L5G1'',N''22R1'',N''22P3'',N''45P3'',N''42P3'',N''22U1'',N''45U1'',N''42U1'',N''22K2'') THEN 1 ELSE 0 END;END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER FUNCTION internal.order_iso_length(@Iso nvarchar(4)) RETURNS smallint AS
BEGIN RETURN CASE @Iso COLLATE Latin1_General_100_BIN2 WHEN N''45G1'' THEN 40 WHEN N''22G1'' THEN 20 WHEN N''55G1'' THEN 45 WHEN N''45R1'' THEN 40 WHEN N''L5G1'' THEN 45 WHEN N''22R1'' THEN 20 WHEN N''22P3'' THEN 20 WHEN N''45P3'' THEN 40 WHEN N''42P3'' THEN 40 WHEN N''22U1'' THEN 20 WHEN N''45U1'' THEN 40 WHEN N''42U1'' THEN 40 WHEN N''22K2'' THEN 20 END;END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER FUNCTION internal.can_edit_order_deadline(@ActorId uniqueidentifier) RETURNS bit AS
BEGIN
 RETURN CASE WHEN api.can_do(@ActorId,N''admin'')=1 OR
  (EXISTS(SELECT 1 FROM internal.order_deadline_policy WHERE singleton=1 AND manual_edits_enabled=1)
   AND (api.can_do(@ActorId,N''entree'')=1 OR api.can_do(@ActorId,N''sortie'')=1)) THEN 1 ELSE 0 END;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE internal.assert_order_deadline_change
 @ActorId uniqueidentifier,@OrderId uniqueidentifier,@ValidUntil date AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, ''Deadline validation requires a transaction.'', 1;
 DECLARE @before date,@created date,@active bit;
 SELECT @before=valid_until,@created=CONVERT(date,created_at AT TIME ZONE ''Morocco Standard Time''),@active=active
 FROM dbo.transport_orders WITH(UPDLOCK,HOLDLOCK) WHERE id=@OrderId;
 IF @created IS NULL THROW 51243, ''Booking inconnu.'', 1;
 IF @ValidUntil IS NULL THROW 51222, ''Date limite requise.'', 1;
 IF @ValidUntil<@created THROW 51247, ''Date limite anterieure a la creation de l ordre.'', 1;
 IF @before IS NULL OR @before<>@ValidUntil BEGIN
  IF internal.can_edit_order_deadline(@ActorId)=0 THROW 51252, ''Modification manuelle des dates non autorisee.'', 1;
  IF @active=0 THROW 51244, ''Booking annule ou cloture.'', 1;
 END;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.update_order_deadline
 @ActorId uniqueidentifier,@OrderId uniqueidentifier,@ExpectedVersion int,@ValidUntil date AS
BEGIN
 SET NOCOUNT ON;SET XACT_ABORT ON;
 IF internal.can_edit_order_deadline(@ActorId)=0 THROW 51252, ''Modification manuelle des dates non autorisee.'', 1;
 BEGIN TRY
  BEGIN TRANSACTION;
  SET @OrderId=COALESCE((SELECT order_id FROM internal.transport_order_aliases WHERE alias_id=@OrderId),@OrderId);
  DECLARE @version int,@before nvarchar(max),@after nvarchar(max);
  SELECT @version=version,@before=(SELECT o.valid_until,o.kind,o.reference FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER)
   FROM dbo.transport_orders o WITH(UPDLOCK,HOLDLOCK) WHERE id=@OrderId;
  IF @version IS NULL THROW 51243, ''Booking inconnu.'', 1;
  IF @ExpectedVersion IS NULL OR @version<>@ExpectedVersion THROW 51009, ''Order changed. Refresh before saving.'', 1;
  EXEC internal.assert_order_deadline_change @ActorId,@OrderId,@ValidUntil;
  UPDATE dbo.transport_orders SET valid_until=@ValidUntil,version=version+1,
   updated_at=TODATETIMEOFFSET(SYSUTCDATETIME(),''+00:00''),updated_by=@ActorId WHERE id=@OrderId;
  SET @after=(SELECT o.valid_until,o.kind,o.reference,N''MANUEL_TRANSITOIRE'' mode FROM dbo.transport_orders o
   WHERE id=@OrderId FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,before_data,after_data)
   VALUES(N''transport_order'',CONVERT(nvarchar(36),@OrderId),N''MODIFICATION_DATE_LIMITE'',@ActorId,@before,@after);
  COMMIT;
  SELECT (SELECT @version+1 version FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
 END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE internal.assert_order_open @OrderId uniqueidentifier AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, ''Order validation requires a transaction.'', 1;
 DECLARE @active bit,@until date,@kind nvarchar(32);
 SELECT @active=active,@until=valid_until,@kind=kind FROM dbo.transport_orders WITH(HOLDLOCK) WHERE id=@OrderId;
 IF @active IS NULL THROW 51243, ''Booking inconnu.'', 1;
 IF @active=0 THROW 51244, ''Booking annule ou cloture.'', 1;
 IF @until IS NOT NULL AND @until<CONVERT(date,SYSUTCDATETIME() AT TIME ZONE ''UTC'' AT TIME ZONE ''Morocco Standard Time'') BEGIN
  IF @kind=N''ERO'' THROW 51245, ''Date limite de restitution depassee.'', 1;
  THROW 51246, ''Date limite d enlevement depassee.'', 1;
 END;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER TRIGGER dbo.protect_order_item_history ON dbo.transport_order_items AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d LEFT JOIN inserted i ON i.id=d.id
  WHERE (i.id IS NULL OR i.order_id<>d.order_id OR i.armateur_id<>d.armateur_id OR i.iso_code<>d.iso_code)
   AND EXISTS(SELECT 1 FROM dbo.truck_visits WHERE order_item_id=d.id OR order_item_id_2=d.id))
  THROW 51249, ''Identite d un article deja utilise protegee.'', 1;
 IF EXISTS(SELECT 1 FROM inserted i CROSS APPLY(SELECT COUNT_BIG(*) allocated FROM (
  SELECT id FROM dbo.truck_visits WHERE order_item_id=i.id AND canceled_at IS NULL
  UNION ALL SELECT id FROM dbo.truck_visits WHERE order_item_id_2=i.id AND canceled_at IS NULL) a) q WHERE i.quantity<q.allocated)
  THROW 51251, ''Quantite inferieure au total reserve ou traite.'', 1;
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
 SET @expected=internal.order_iso_length(@Iso);
 IF @expected IS NULL OR @length IS NULL OR @length<>@expected
  THROW 51214, ''Navis length differs from ERO item.'', 1;
 IF @navisIso COLLATE Latin1_General_100_BIN2<>@Iso COLLATE Latin1_General_100_BIN2 THROW 51215, ''ISO N4 different de l article ERO.'', 1;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.order_items_status @ActorId uniqueidentifier,@Direction nvarchar(16)=NULL AS
BEGIN
  SET NOCOUNT ON;
  IF api.can_do(@ActorId,N''read'')=0 THROW 51003, ''Access denied.'', 1;
  SELECT (SELECT i.id,i.order_id,i.armateur_id,i.iso_code,i.quantity,o.reference,o.kind,o.direction,
    o.active,o.version,o.updated_at,internal.can_edit_order_deadline(@ActorId) can_edit_deadline,o.valid_until,CONVERT(bit,CASE WHEN o.valid_until<CONVERT(date,SYSUTCDATETIME() AT TIME ZONE ''UTC'' AT TIME ZONE ''Morocco Standard Time'') THEN 1 ELSE 0 END) expired,t.ever_used,t.reserved,t.completed,i.quantity-t.reserved-t.completed remaining
    FROM dbo.transport_order_items i JOIN dbo.transport_orders o ON o.id=i.order_id
    CROSS APPLY (SELECT COUNT_BIG(*) ever_used,
      COALESCE(SUM(CASE WHEN canceled_at IS NULL AND engin_at IS NULL AND exited_at IS NULL THEN 1 ELSE 0 END),0) reserved,
      COALESCE(SUM(CASE WHEN canceled_at IS NULL AND (engin_at IS NOT NULL OR exited_at IS NOT NULL) THEN 1 ELSE 0 END),0) completed
      FROM (SELECT canceled_at,engin_at,exited_at FROM dbo.truck_visits WHERE order_item_id=i.id
        UNION ALL SELECT canceled_at,engin_at,exited_at FROM dbo.truck_visits WHERE order_item_id_2=i.id) a) t
    WHERE @Direction IS NULL OR o.direction=@Direction
    ORDER BY o.created_at DESC,i.armateur_id,i.iso_code FOR JSON PATH);
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.create_order @ActorId uniqueidentifier,@Kind nvarchar(32),@Reference nvarchar(max),@Items nvarchar(max),@ValidUntil date=NULL AS
BEGIN
  SET NOCOUNT ON; SET XACT_ABORT ON;
  IF api.can_do(@ActorId,N''entree'')=0 THROW 51003, ''Order creation denied.'', 1;
  IF @Kind NOT IN (N''EDO'',N''ERO'') OR @Kind IS NULL THROW 51004, ''Only EDO and ERO can be created.'', 1;
  SET @Reference=UPPER(TRIM(@Reference));
  IF @Reference IS NULL OR LEN(@Reference) NOT BETWEEN 1 AND 150 THROW 51004, ''Reference is required, up to 150 characters.'', 1;
  IF @ValidUntil IS NULL THROW 51222, ''Date limite requise.'', 1;
  IF @ValidUntil<CONVERT(date,SYSUTCDATETIME() AT TIME ZONE ''UTC'' AT TIME ZONE ''Morocco Standard Time'') THROW 51247, ''Date limite anterieure a la creation de l ordre.'', 1;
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
    EXEC internal.assert_order_deadline_change @ActorId,@id,@ValidUntil;
    INSERT dbo.transport_order_items(order_id,armateur_id,iso_code,quantity)
      SELECT @id,armateur_id,iso_code,quantity FROM api.parse_items(@Items);
    INSERT dbo.audit_logs(entity,entity_id,action,actor_id,after_data)
      VALUES(N''transport_order'',CONVERT(nvarchar(36),@id),N''CREATION'',@ActorId,
        (SELECT @Reference reference,@Kind kind,@ValidUntil valid_until,JSON_QUERY(@Items) items FOR JSON PATH,WITHOUT_ARRAY_WRAPPER));
    COMMIT;
    SELECT (SELECT @id id,1 version FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
  END TRY BEGIN CATCH IF @@TRANCOUNT>0 ROLLBACK; THROW; END CATCH;
END;';
 DECLARE @definition nvarchar(max),@parameters int,@anchor int,@proc nvarchar(128);
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.update_order'));
 IF @definition IS NULL OR CHARINDEX(N'@ValidUntil',@definition)=0 THROW 51100, 'Contrat modification ordre25 requis.', 1;
 IF CHARINDEX(N'OPS_ORDER_POLICY_V12',@definition)=0 BEGIN
  SET @anchor=CHARINDEX(N'DECLARE @locked int;',@definition);
  SET @parameters=CHARINDEX(N'@ActorId',@definition);
  IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat modification ordre inconnu.', 1;
  SET @definition=STUFF(@definition,@anchor,0,N'-- OPS_ORDER_POLICY_V12
    EXEC internal.assert_order_deadline_change @ActorId,@OrderId,@ValidUntil;
    ');
  SET @definition=N'ALTER PROCEDURE [api].[update_order] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
 END;
 DECLARE entry_apis CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM (VALUES(N'api.enter_visit'),(N'api.enter_visit_once')) n(name) ORDER BY name;
 OPEN entry_apis;FETCH NEXT FROM entry_apis INTO @proc;
 WHILE @@FETCH_STATUS=0 BEGIN
  SET @definition=OBJECT_DEFINITION(OBJECT_ID(@proc));
  IF @definition IS NULL OR CHARINDEX(N'ORDER_CONTROLS_V11',@definition)=0 THROW 51100, 'Contrat entree25 requis.', 1;
  IF CHARINDEX(N'OPS_ENTRY_MESSAGES_V12',@definition)=0 BEGIN
   SET @anchor=CHARINDEX(N'IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.transport_order_items i ON i.id=s.item_id JOIN dbo.transport_orders o ON o.id=i.order_id',@definition);
   SET @parameters=CHARINDEX(N'@ActorId',@definition);
   IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat messages entree inconnu.', 1;
   SET @definition=STUFF(@definition,@anchor,0,N'-- OPS_ENTRY_MESSAGES_V12
  IF EXISTS(SELECT 1 FROM @slots s WHERE NOT EXISTS(SELECT 1 FROM dbo.transport_order_items i WHERE i.id=s.item_id)) THROW 51243, ''Booking ou article inconnu.'', 1;
  IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.transport_order_items i ON i.id=s.item_id JOIN dbo.transport_orders o ON o.id=i.order_id WHERE o.active=0) THROW 51244, ''Booking annule ou cloture.'', 1;
  ');
   SET @anchor=CHARINDEX(N'IF @EntryKind=N''loaded'' AND (EXISTS(SELECT 1 FROM dbo.container_stock_intervals',@definition);
   IF @anchor=0 THROW 51100, 'Contrat reservation TC inconnu.', 1;
   SET @definition=STUFF(@definition,@anchor,0,N'-- OPS_CONTAINER_ACTIVE_V12
  IF @EntryKind=N''loaded'' AND EXISTS(SELECT 1 FROM @slots s JOIN dbo.truck_visits v
   ON s.number=v.container_number OR s.number=v.container_number_2
   WHERE v.canceled_at IS NULL AND v.exited_at IS NULL AND v.entry_kind=N''loaded'')
   THROW 51248, ''ERO actif pour ce conteneur.'', 1;
  ');
   SET @definition=N'ALTER PROCEDURE [api].'+QUOTENAME(PARSENAME(@proc,1))+N' '+SUBSTRING(@definition,@parameters,LEN(@definition));
   EXEC sys.sp_executesql @definition;
  END;
  FETCH NEXT FROM entry_apis INTO @proc;
 END;CLOSE entry_apis;DEALLOCATE entry_apis;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.move_visit'));
 IF @definition IS NULL OR CHARINDEX(N'ORDER_CONTROLS_V11',@definition)=0 THROW 51100, 'Contrat sortie25 requis.', 1;
 IF CHARINDEX(N'OPS_DELIVERY_MESSAGES_V12',@definition)=0 BEGIN
  SET @anchor=CHARINDEX(N'-- ORDER_CONTROLS_V11: distinguish stock absence',@definition);
  SET @parameters=CHARINDEX(N'@ActorId',@definition);
  IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat messages sortie inconnu.', 1;
  SET @definition=STUFF(@definition,@anchor,0,N'-- OPS_DELIVERY_MESSAGES_V12
   IF @kind=N''empty'' AND @engin IS NULL BEGIN
    IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.truck_visits v ON s.number=v.container_number OR s.number=v.container_number_2
     WHERE v.id<>@VisitId AND v.entry_kind=N''empty'' AND v.canceled_at IS NULL AND v.exited_at IS NULL)
      THROW 51248, ''EDO actif pour ce conteneur.'', 1;
    IF EXISTS(SELECT 1 FROM @slots s WHERE NOT EXISTS(SELECT 1 FROM dbo.container_stock_intervals c WHERE c.container_number=s.number AND c.departed_at IS NULL)
     AND EXISTS(SELECT 1 FROM dbo.container_stock_intervals c WHERE c.container_number=s.number AND c.departed_at IS NOT NULL))
      THROW 51250, ''Conteneur deja sorti du terminal.'', 1;
   END;
   ');
  SET @definition=N'ALTER PROCEDURE [api].[move_visit] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
 END;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.force_pickup'));
 IF @definition IS NULL OR CHARINDEX(N'ORDER_CONTROLS_V11',@definition)=0 THROW 51100, 'Contrat prise25 requis.', 1;
 IF CHARINDEX(N'OPS_FORCE_MESSAGES_V12',@definition)=0 BEGIN
  SET @anchor=CHARINDEX(N'IF EXISTS(SELECT 1 FROM dbo.container_stock_intervals WHERE container_number=@Container AND departed_at IS NULL)',@definition);
  SET @parameters=CHARINDEX(N'@ActorId',@definition);
  IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat messages prise inconnu.', 1;
  SET @definition=STUFF(@definition,@anchor,0,N'-- OPS_FORCE_MESSAGES_V12
   IF EXISTS(SELECT 1 FROM dbo.container_stock_intervals WHERE container_number=@Container AND departed_at IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM dbo.container_stock_intervals WHERE container_number=@Container AND departed_at IS NULL)
     THROW 51250, ''Conteneur deja sorti du terminal.'', 1;
   ');
  SET @definition=REPLACE(@definition,N'THROW 51009, ''Container active on another visit.''',N'THROW 51248, ''EDO actif pour ce conteneur.''');
  SET @definition=REPLACE(@definition,N'THROW 51004, ''Container is blocked.''',N'THROW 51233, ''Le conteneur fait l objet d un blocage operationnel.''');
  SET @definition=N'ALTER PROCEDURE [api].[force_pickup] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
 END;
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'ops-order-policy-20261127-v12') BEGIN
  IF @DeploymentActor IS NULL OR api.can_do(@DeploymentActor,N'admin')=0 THROW 51100, 'Administrateur applicatif actif requis.', 1;
  DECLARE @iso table(code nvarchar(4) COLLATE Latin1_General_100_BIN2 PRIMARY KEY,category nvarchar(32) COLLATE Latin1_General_100_BIN2,size_feet int);
  INSERT @iso VALUES (N'45G1',N'40 DV HC',40),(N'22G1',N'20 DV',20),(N'55G1',N'40 DV HC',40),(N'45R1',N'FRIGO 40',40),(N'L5G1',N'40 DV HC',40),(N'22R1',N'FRIGO 20',20),(N'22P3',N'OT&FL&HP&CT',20),(N'45P3',N'OT&FL&HP&CT',40),(N'42P3',N'OT&FL&HP&CT',40),(N'22U1',N'OT&FL&HP&CT',20),(N'45U1',N'OT&FL&HP&CT',40),(N'42U1',N'OT&FL&HP&CT',40),(N'22K2',N'OT&FL&HP&CT',20),(N'L2G1',N'40 DV ST',40);
  -- Keep all older effective-date rules. Current OPS policy takes effect on27/11/2026.
  UPDATE t SET category=s.category,size_feet=s.size_feet,source_note=N'OPS27/11/2026 : formats45 comptes comme40'
   FROM dbo.iso_report_types t JOIN @iso s ON s.code=t.iso_code WHERE t.effective_from=CONVERT(date,'2026-11-27');
  INSERT dbo.iso_report_types(iso_code,effective_from,category,size_feet,source_note)
   SELECT s.code,CONVERT(date,'2026-11-27'),s.category,s.size_feet,N'OPS27/11/2026 : formats45 comptes comme40'
   FROM @iso s WHERE NOT EXISTS(SELECT 1 FROM dbo.iso_report_types t WHERE t.iso_code=s.code AND t.effective_from=CONVERT(date,'2026-11-27'));
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,after_data) VALUES(N'order_policy',N'ops-order-policy-20261127-v12',N'PARAMETRAGE_OPS',@DeploymentActor,
   N'{"catalogue":"zenata-ops-iso-20261127-v2","manual_deadline_edits":true,"report_45_as_40":true}');
  INSERT internal.application_patches(name) VALUES(N'ops-order-policy-20261127-v12');
 END;
 COMMIT;
 SELECT N'POLITIQUE OPS VALIDEE : DATES, ISO ET MESSAGES DE BLOCAGE' resultat;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
