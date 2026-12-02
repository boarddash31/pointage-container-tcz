'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {targetGuard,quote}=require('./generate_sql_ops_adjustments.cjs');
const catalog=require('../integrations/reference/order-iso.json');
// Legacy45-foot stock remains reportable under the same OPS40-foot rule,
// without re-authorizing L2G1 on new orders.
const reportEquipment=[...catalog.equipment,{code:'L2G1',category:'40 DV ST',report_size_feet:40}];
const patchId='ops-order-policy-20261127-v12',effectiveFrom='2026-11-27';
const today="CONVERT(date,SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Morocco Standard Time')";
const allowed=`CREATE OR ALTER FUNCTION internal.order_iso_allowed(@Iso nvarchar(4)) RETURNS bit AS
BEGIN RETURN CASE WHEN @Iso COLLATE Latin1_General_100_BIN2 IN(${catalog.codes.map(quote).join(',')}) THEN 1 ELSE 0 END;END;`;
const length=`CREATE OR ALTER FUNCTION internal.order_iso_length(@Iso nvarchar(4)) RETURNS smallint AS
BEGIN RETURN CASE @Iso COLLATE Latin1_General_100_BIN2 ${catalog.equipment.map(e=>`WHEN ${quote(e.code)} THEN ${e.length_feet}`).join(' ')} END;END;`;
const permission=`CREATE OR ALTER FUNCTION internal.can_edit_order_deadline(@ActorId uniqueidentifier) RETURNS bit AS
BEGIN
 RETURN CASE WHEN api.can_do(@ActorId,N'admin')=1 OR
  (EXISTS(SELECT 1 FROM internal.order_deadline_policy WHERE singleton=1 AND manual_edits_enabled=1)
   AND (api.can_do(@ActorId,N'entree')=1 OR api.can_do(@ActorId,N'sortie')=1)) THEN 1 ELSE 0 END;
END;`;
const assertDeadline=`CREATE OR ALTER PROCEDURE internal.assert_order_deadline_change
 @ActorId uniqueidentifier,@OrderId uniqueidentifier,@ValidUntil date AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, 'Deadline validation requires a transaction.', 1;
 DECLARE @before date,@created date,@active bit;
 SELECT @before=valid_until,@created=CONVERT(date,created_at AT TIME ZONE 'Morocco Standard Time'),@active=active
 FROM dbo.transport_orders WITH(UPDLOCK,HOLDLOCK) WHERE id=@OrderId;
 IF @created IS NULL THROW 51243, 'Booking inconnu.', 1;
 IF @ValidUntil IS NULL THROW 51222, 'Date limite requise.', 1;
 IF @ValidUntil<@created THROW 51247, 'Date limite anterieure a la creation de l ordre.', 1;
 IF @before IS NULL OR @before<>@ValidUntil BEGIN
  IF internal.can_edit_order_deadline(@ActorId)=0 THROW 51252, 'Modification manuelle des dates non autorisee.', 1;
  IF @active=0 THROW 51244, 'Booking annule ou cloture.', 1;
 END;
END;`;
const updateDeadline=`CREATE OR ALTER PROCEDURE api.update_order_deadline
 @ActorId uniqueidentifier,@OrderId uniqueidentifier,@ExpectedVersion int,@ValidUntil date AS
BEGIN
 SET NOCOUNT ON;SET XACT_ABORT ON;
 IF internal.can_edit_order_deadline(@ActorId)=0 THROW 51252, 'Modification manuelle des dates non autorisee.', 1;
 BEGIN TRY
  BEGIN TRANSACTION;
  SET @OrderId=COALESCE((SELECT order_id FROM internal.transport_order_aliases WHERE alias_id=@OrderId),@OrderId);
  DECLARE @version int,@before nvarchar(max),@after nvarchar(max);
  SELECT @version=version,@before=(SELECT o.valid_until,o.kind,o.reference FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER)
   FROM dbo.transport_orders o WITH(UPDLOCK,HOLDLOCK) WHERE id=@OrderId;
  IF @version IS NULL THROW 51243, 'Booking inconnu.', 1;
  IF @ExpectedVersion IS NULL OR @version<>@ExpectedVersion THROW 51009, 'Order changed. Refresh before saving.', 1;
  EXEC internal.assert_order_deadline_change @ActorId,@OrderId,@ValidUntil;
  UPDATE dbo.transport_orders SET valid_until=@ValidUntil,version=version+1,
   updated_at=TODATETIMEOFFSET(SYSUTCDATETIME(),'+00:00'),updated_by=@ActorId WHERE id=@OrderId;
  SET @after=(SELECT o.valid_until,o.kind,o.reference,N'MANUEL_TRANSITOIRE' mode FROM dbo.transport_orders o
   WHERE id=@OrderId FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,before_data,after_data)
   VALUES(N'transport_order',CONVERT(nvarchar(36),@OrderId),N'MODIFICATION_DATE_LIMITE',@ActorId,@before,@after);
  COMMIT;
  SELECT (SELECT @version+1 version FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
 END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
END;`;
const assertOpen=`CREATE OR ALTER PROCEDURE internal.assert_order_open @OrderId uniqueidentifier AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, 'Order validation requires a transaction.', 1;
 DECLARE @active bit,@until date,@kind nvarchar(32);
 SELECT @active=active,@until=valid_until,@kind=kind FROM dbo.transport_orders WITH(HOLDLOCK) WHERE id=@OrderId;
 IF @active IS NULL THROW 51243, 'Booking inconnu.', 1;
 IF @active=0 THROW 51244, 'Booking annule ou cloture.', 1;
 IF @until IS NOT NULL AND @until<${today} BEGIN
  IF @kind=N'ERO' THROW 51245, 'Date limite de restitution depassee.', 1;
  THROW 51246, 'Date limite d enlevement depassee.', 1;
 END;
END;`;
const history=`CREATE OR ALTER TRIGGER dbo.protect_order_item_history ON dbo.transport_order_items AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d LEFT JOIN inserted i ON i.id=d.id
  WHERE (i.id IS NULL OR i.order_id<>d.order_id OR i.armateur_id<>d.armateur_id OR i.iso_code<>d.iso_code)
   AND EXISTS(SELECT 1 FROM dbo.truck_visits WHERE order_item_id=d.id OR order_item_id_2=d.id))
  THROW 51249, 'Identite d un article deja utilise protegee.', 1;
 IF EXISTS(SELECT 1 FROM inserted i CROSS APPLY(SELECT COUNT_BIG(*) allocated FROM (
  SELECT id FROM dbo.truck_visits WHERE order_item_id=i.id AND canceled_at IS NULL
  UNION ALL SELECT id FROM dbo.truck_visits WHERE order_item_id_2=i.id AND canceled_at IS NULL) a) q WHERE i.quantity<q.allocated)
  THROW 51251, 'Quantite inferieure au total reserve ou traite.', 1;
END;`;
const entryChecks=`-- OPS_ENTRY_MESSAGES_V12
  IF EXISTS(SELECT 1 FROM @slots s WHERE NOT EXISTS(SELECT 1 FROM dbo.transport_order_items i WHERE i.id=s.item_id)) THROW 51243, 'Booking ou article inconnu.', 1;
  IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.transport_order_items i ON i.id=s.item_id JOIN dbo.transport_orders o ON o.id=i.order_id WHERE o.active=0) THROW 51244, 'Booking annule ou cloture.', 1;
  `;
const activeCheck=`-- OPS_CONTAINER_ACTIVE_V12
  IF @EntryKind=N'loaded' AND EXISTS(SELECT 1 FROM @slots s JOIN dbo.truck_visits v
   ON s.number=v.container_number OR s.number=v.container_number_2
   WHERE v.canceled_at IS NULL AND v.exited_at IS NULL AND v.entry_kind=N'loaded')
   THROW 51248, 'ERO actif pour ce conteneur.', 1;
  `;
const deliveryChecks=`-- OPS_DELIVERY_MESSAGES_V12
   IF @kind=N'empty' AND @engin IS NULL BEGIN
    IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.truck_visits v ON s.number=v.container_number OR s.number=v.container_number_2
     WHERE v.id<>@VisitId AND v.entry_kind=N'empty' AND v.canceled_at IS NULL AND v.exited_at IS NULL)
      THROW 51248, 'EDO actif pour ce conteneur.', 1;
    IF EXISTS(SELECT 1 FROM @slots s WHERE NOT EXISTS(SELECT 1 FROM dbo.container_stock_intervals c WHERE c.container_number=s.number AND c.departed_at IS NULL)
     AND EXISTS(SELECT 1 FROM dbo.container_stock_intervals c WHERE c.container_number=s.number AND c.departed_at IS NOT NULL))
      THROW 51250, 'Conteneur deja sorti du terminal.', 1;
   END;
   `;
function embedded(sql,name){
 const prefix='CREATE OR ALTER PROCEDURE '+name;
 const chunks=[...sql.matchAll(/EXEC\s+sys\.sp_executesql\s+N'((?:[^']|'')*)';/g)].map(m=>m[1].replaceAll("''","'"));
 const found=chunks.filter(c=>c.startsWith(prefix)&&/^\s/.test(c.slice(prefix.length)));if(found.length!==1)throw Error('Missing baseline '+name);return found[0];
}
async function generate(){
 const root=path.resolve(__dirname,'../migration/sqlserver'),v11=await fs.readFile(path.join(root,'025_order_controls.sql'),'utf8');
 let navis=embedded(v11,'internal.assert_navis_receipt');
 const lengthAnchor="SET @expected=CASE LEFT(@Iso,1) WHEN N'2' THEN 20 WHEN N'4' THEN 40 WHEN N'L' THEN 45 END;";
 if(!navis.includes(lengthAnchor))throw Error('Navis baseline changed');navis=navis.replace(lengthAnchor,'SET @expected=internal.order_iso_length(@Iso);');
 const status=embedded(v11,'api.order_items_status').replace('o.active,o.version,o.updated_at,',
  'o.active,o.version,o.updated_at,internal.can_edit_order_deadline(@ActorId) can_edit_deadline,');
 let create=embedded(v11,'api.create_order');
 const deadlineAnchor=`IF @ValidUntil IS NULL OR @ValidUntil<${today} THROW 51222, 'Date limite requise et non depassee.', 1;`;
 if(!create.includes(deadlineAnchor))throw Error('Creation baseline changed');
 create=create.replace(deadlineAnchor,`IF @ValidUntil IS NULL THROW 51222, 'Date limite requise.', 1;\n  IF @ValidUntil<${today} THROW 51247, 'Date limite anterieure a la creation de l ordre.', 1;`);
 create=create.replace('    INSERT dbo.transport_order_items(order_id,armateur_id,iso_code,quantity)',
  '    EXEC internal.assert_order_deadline_change @ActorId,@id,@ValidUntil;\n    INSERT dbo.transport_order_items(order_id,armateur_id,iso_code,quantity)');
 const ddl=[allowed,length,permission,assertDeadline,updateDeadline,assertOpen,history,navis,status,create];
 const sql=`-- OPS du27/11/2026 : dates transitoires,13 ISO, motifs et formats45 regroupes comme40.
-- Les longueurs N4 restent physiques. Aucun stock, compte, ordre ou bon historique reecrit.
${targetGuard}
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
 ${ddl.map(s=>'EXEC sys.sp_executesql '+quote(s)+';').join('\n ')}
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
   SET @definition=STUFF(@definition,@anchor,0,${quote(entryChecks)});
   SET @anchor=CHARINDEX(N'IF @EntryKind=N''loaded'' AND (EXISTS(SELECT 1 FROM dbo.container_stock_intervals',@definition);
   IF @anchor=0 THROW 51100, 'Contrat reservation TC inconnu.', 1;
   SET @definition=STUFF(@definition,@anchor,0,${quote(activeCheck)});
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
  SET @definition=STUFF(@definition,@anchor,0,${quote(deliveryChecks)});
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
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'${patchId}') BEGIN
  IF @DeploymentActor IS NULL OR api.can_do(@DeploymentActor,N'admin')=0 THROW 51100, 'Administrateur applicatif actif requis.', 1;
  DECLARE @iso table(code nvarchar(4) COLLATE Latin1_General_100_BIN2 PRIMARY KEY,category nvarchar(32) COLLATE Latin1_General_100_BIN2,size_feet int);
  INSERT @iso VALUES ${reportEquipment.map(e=>`(${quote(e.code)},${quote(e.category)},${e.report_size_feet})`).join(',')};
  -- Keep all older effective-date rules. Current OPS policy takes effect on27/11/2026.
  UPDATE t SET category=s.category,size_feet=s.size_feet,source_note=N'OPS27/11/2026 : formats45 comptes comme40'
   FROM dbo.iso_report_types t JOIN @iso s ON s.code=t.iso_code WHERE t.effective_from=CONVERT(date,'${effectiveFrom}');
  INSERT dbo.iso_report_types(iso_code,effective_from,category,size_feet,source_note)
   SELECT s.code,CONVERT(date,'${effectiveFrom}'),s.category,s.size_feet,N'OPS27/11/2026 : formats45 comptes comme40'
   FROM @iso s WHERE NOT EXISTS(SELECT 1 FROM dbo.iso_report_types t WHERE t.iso_code=s.code AND t.effective_from=CONVERT(date,'${effectiveFrom}'));
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,after_data) VALUES(N'order_policy',N'${patchId}',N'PARAMETRAGE_OPS',@DeploymentActor,
   N'{"catalogue":"${catalog.version}","manual_deadline_edits":true,"report_45_as_40":true}');
  INSERT internal.application_patches(name) VALUES(N'${patchId}');
 END;
 COMMIT;
 SELECT N'POLITIQUE OPS VALIDEE : DATES, ISO ET MESSAGES DE BLOCAGE' resultat;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
`;
 await fs.writeFile(path.join(root,'026_ops_order_policy.sql'),sql);
 await fs.writeFile(path.join(root,'deployment/26_POLITIQUE_ORDRES_OPS.sql'),sql);
 return {sql,ddl,entryChecks,activeCheck,deliveryChecks};
}
module.exports={generate,patchId,effectiveFrom,embedded,reportEquipment};
if(require.main===module)generate().then(()=>console.log(patchId)).catch(e=>{console.error(e.message);process.exitCode=1;});
