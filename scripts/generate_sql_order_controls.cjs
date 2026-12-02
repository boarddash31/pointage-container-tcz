'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {targetGuard,quote}=require('./generate_sql_ops_adjustments.cjs');
const {helper:navisV1}=require('./generate_sql_navis_receipt.cjs');
// Freeze the deployed V11 baseline. Later OPS catalogues are installed by26.
const catalog=require('../integrations/reference/order-iso-v1.json');
const marker='ORDER_CONTROLS_V11',patchId='order-controls-20261125-v11';
const today="CONVERT(date,SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Morocco Standard Time')";
const isoFunction=`CREATE OR ALTER FUNCTION internal.order_iso_allowed(@Iso nvarchar(4)) RETURNS bit AS
BEGIN
 RETURN CASE WHEN @Iso COLLATE Latin1_General_100_BIN2 IN(${catalog.codes.map(quote).join(',')}) THEN 1 ELSE 0 END;
END;`;
const orderHelper=`CREATE OR ALTER PROCEDURE internal.assert_order_items @Items nvarchar(max),@OrderId uniqueidentifier=NULL AS
BEGIN
 SET NOCOUNT ON;
 IF (SELECT COUNT(DISTINCT armateur_id) FROM api.parse_items(@Items))>1 AND
  (@OrderId IS NULL OR EXISTS(SELECT 1 FROM api.parse_items(@Items) i LEFT JOIN dbo.transport_order_items d
   ON d.id=i.id AND d.order_id=@OrderId WHERE d.id IS NULL OR d.armateur_id<>i.armateur_id))
  THROW 51220, 'Un seul armateur est autorise par EDO ou ERO.', 1;
 -- A used historical identity may only be retained unchanged, never introduced or modified.
 IF EXISTS(SELECT 1 FROM api.parse_items(@Items) i WHERE internal.order_iso_allowed(i.iso_code)=0 AND NOT EXISTS(
  SELECT 1 FROM dbo.transport_order_items d WHERE d.id=i.id AND d.order_id=@OrderId
   AND d.iso_code=i.iso_code AND d.armateur_id=i.armateur_id
   AND EXISTS(SELECT 1 FROM dbo.truck_visits v WHERE v.order_item_id=d.id OR v.order_item_id_2=d.id)))
  THROW 51221, 'ISO non autorise dans le catalogue Zenata.', 1;
END;`;
const expiryHelper=`CREATE OR ALTER PROCEDURE internal.assert_order_open @OrderId uniqueidentifier AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, 'Order validation requires a transaction.', 1;
 DECLARE @active bit,@until date;
 SELECT @active=active,@until=valid_until FROM dbo.transport_orders WITH(HOLDLOCK) WHERE id=@OrderId;
 IF @active IS NULL OR @active=0 THROW 51231, 'Ordre absent ou inactif.', 1;
 IF @until IS NOT NULL AND @until<${today} THROW 51223, 'Date limite depassee : ordre expire.', 1;
END;`;
const visitHelper=`CREATE OR ALTER PROCEDURE internal.assert_visit_orders @VisitId uniqueidentifier AS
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
END;`;
const navisHelper=navisV1.replace('@length smallint,@expected smallint','@length smallint,@expected smallint,@navisIso nvarchar(4)')
 .replace('@length=length_feet FROM','@length=length_feet,@navisIso=iso_code FROM')
 .replace(' SET @expected='," IF internal.order_iso_allowed(@navisIso)=0 THROW 51221, 'ISO N4 non autorise a Zenata.', 1;\n SET @expected=")
 .replace(/\nEND;$/,`\n IF @navisIso COLLATE Latin1_General_100_BIN2<>@Iso COLLATE Latin1_General_100_BIN2 THROW 51215, 'ISO N4 different de l article ERO.', 1;\nEND;`);
const entryGuard=`-- ${marker}
  IF EXISTS(SELECT 1 FROM @slots WHERE internal.order_iso_allowed(iso)=0) THROW 51221, 'ISO de l ordre non autorise a Zenata.', 1;
  DECLARE @validOrder uniqueidentifier;
  DECLARE valid_orders CURSOR LOCAL FAST_FORWARD FOR SELECT DISTINCT order_id FROM @slots ORDER BY order_id;
  OPEN valid_orders;FETCH NEXT FROM valid_orders INTO @validOrder;
  WHILE @@FETCH_STATUS=0 BEGIN EXEC internal.assert_order_open @validOrder;FETCH NEXT FROM valid_orders INTO @validOrder;END;
  CLOSE valid_orders;DEALLOCATE valid_orders;
  `;
const stockGuard=`-- ${marker}: distinguish stock absence from carrier/ISO mismatch before any stock write.
   IF @kind=N'empty' AND @engin IS NULL BEGIN
    IF EXISTS(SELECT 1 FROM @slots s WHERE NOT EXISTS(SELECT 1 FROM dbo.container_stock_intervals c
     WHERE c.container_number=s.number AND c.departed_at IS NULL)) THROW 51234, 'Conteneur absent du stock disponible.', 1;
    IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_stock_intervals c ON c.container_number=s.number AND c.departed_at IS NULL
     WHERE c.armateur_id<>s.line) THROW 51238, 'Armateur du stock different de l EDO.', 1;
    IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_stock_intervals c ON c.container_number=s.number AND c.departed_at IS NULL
     WHERE c.iso_code<>s.iso) THROW 51235, 'ISO du stock different de l EDO.', 1;
   END;
   `;
const blockStatement=`BEGIN
    DECLARE @holdMessage nvarchar(2048);
    SELECT TOP(1) @holdMessage=N'Livraison bloquee : '+b.container_number COLLATE Latin1_General_100_BIN2+N' - '+b.reason COLLATE Latin1_General_100_BIN2
     FROM @slots s JOIN dbo.container_blocks b ON b.container_number=s.number WHERE b.blocked=1 ORDER BY b.container_number;
    THROW 51233,@holdMessage,1;
   END;`;
const invalidOrderOld="IF EXISTS(SELECT 1 FROM @slots WHERE order_id IS NULL OR (@IsTwin=1 AND LEFT(iso,1)<>N'2')) THROW 51004, 'Order item inactive, wrong direction or invalid twin size.', 1;";
const invalidOrderNew=`IF EXISTS(SELECT 1 FROM @slots s JOIN dbo.transport_order_items i ON i.id=s.item_id JOIN dbo.transport_orders o ON o.id=i.order_id
    WHERE o.direction<>CASE WHEN @EntryKind=N'loaded' THEN N'RESTITUTION' ELSE N'LIVRAISON' END) THROW 51241, 'Type d ordre incompatible avec cette operation.', 1;
  IF EXISTS(SELECT 1 FROM @slots WHERE order_id IS NULL) THROW 51231, 'Ordre ou article absent ou inactif.', 1;
  IF @IsTwin=1 AND EXISTS(SELECT 1 FROM @slots WHERE LEFT(iso,1)<>N'2') THROW 51237, 'Deux TC exigent deux articles20 pieds.', 1;`;
async function generate(){
 const root=path.resolve(__dirname,'../migration/sqlserver'),source=(await fs.readFile(path.join(root,'002_order_api.sql'),'utf8')).replaceAll('\r\n','\n');
 function extract(name){const at=source.indexOf('CREATE OR ALTER PROCEDURE api.'+name+' ');if(at<0)throw Error('Missing '+name);return source.slice(at).split(/^\s*GO\s*$/m)[0].trim();}
 let create=extract('create_order').replace('@Items nvarchar(max) AS','@Items nvarchar(max),@ValidUntil date=NULL AS');
 create=create.replace('  EXEC api.validate_items @Items;',`  IF @ValidUntil IS NULL OR @ValidUntil<${today} THROW 51222, 'Date limite requise et non depassee.', 1;\n  EXEC api.validate_items @Items;\n  EXEC internal.assert_order_items @Items;`)
  .replace('reference,armateur_id,created_by,updated_by)','reference,armateur_id,created_by,updated_by,valid_until)')
  .replace('@Reference,@carrier,@ActorId,@ActorId);','@Reference,@carrier,@ActorId,@ActorId,@ValidUntil);')
  .replace('@Reference reference,@Kind kind,','@Reference reference,@Kind kind,@ValidUntil valid_until,');
 let update=extract('update_order').replace('@Items nvarchar(max) AS','@Items nvarchar(max),@ValidUntil date=NULL AS');
 update=update.replace('  EXEC api.validate_items @Items;',"  IF @ValidUntil IS NULL THROW 51222, 'Date limite requise.', 1;\n  EXEC api.validate_items @Items;")
  .replace('    IF EXISTS(SELECT 1 FROM api.parse_items(@Items) i LEFT JOIN dbo.transport_order_items d ON d.id=i.id AND d.order_id=@OrderId WHERE i.id IS NOT NULL AND d.id IS NULL)',
   '    EXEC internal.assert_order_items @Items,@OrderId;\n    IF EXISTS(SELECT 1 FROM api.parse_items(@Items) i LEFT JOIN dbo.transport_order_items d ON d.id=i.id AND d.order_id=@OrderId WHERE i.id IS NOT NULL AND d.id IS NULL)')
  .replace('UPDATE dbo.transport_orders SET version=version+1,','UPDATE dbo.transport_orders SET valid_until=@ValidUntil,armateur_id=(SELECT TOP(1) armateur_id FROM api.parse_items(@Items) ORDER BY armateur_id),version=version+1,');
 const status=extract('order_items_status').replace('o.active,o.version,o.updated_at,',`o.active,o.version,o.updated_at,o.valid_until,CONVERT(bit,CASE WHEN o.valid_until<${today} THEN 1 ELSE 0 END) expired,`);
 for(const [name,sql] of [['create',create],['update',update],['status',status]])if(!sql.includes('valid_until'))throw Error('Review '+name);
 const ddl=[isoFunction,orderHelper,expiryHelper,visitHelper,navisHelper,create,update,status];
 const sql=`-- EDO/ERO : armateur commun, catalogue ISO ferme, echeance et motifs precis.
-- Les ordres existants gardent leur date vide ; les identites historiques sont conservees.
${targetGuard}
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @lock int;
 EXEC @lock=sys.sp_getapplock @Resource=N'pointage-ops-upgrades',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
 IF @lock<0 THROW 51100, 'Mise a jour occupee.', 1;
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL OR OBJECT_ID(N'internal.assert_navis_receipt',N'P') IS NULL
  THROW 51100, 'Installer les mises a jour precedentes, dont24.', 1;
 EXEC internal.gate_lock;
 IF COL_LENGTH(N'dbo.transport_orders',N'valid_until') IS NULL ALTER TABLE dbo.transport_orders ADD valid_until date NULL;
 ${ddl.map(s=>'EXEC sys.sp_executesql '+quote(s)+';').join('\n ')}
 DECLARE @definition nvarchar(max),@parameters int,@anchor int,@proc nvarchar(128);
 DECLARE @names table(name nvarchar(128) PRIMARY KEY);
 INSERT @names VALUES(N'api.enter_visit'),(N'api.enter_visit_once');
 DECLARE entry_apis CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM @names ORDER BY name;
 OPEN entry_apis;FETCH NEXT FROM entry_apis INTO @proc;
 WHILE @@FETCH_STATUS=0 BEGIN
  SET @definition=OBJECT_DEFINITION(OBJECT_ID(@proc));
  IF @definition IS NULL THROW 51100, 'Procedure entree absente.', 1;
  IF CHARINDEX(N'${marker}',@definition)=0 BEGIN
   SET @anchor=CHARINDEX(N'-- NAVIS_RECEIPT_CHECK_V1',@definition);
   SET @parameters=CHARINDEX(N'@ActorId',@definition);
   IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat entree inconnu.', 1;
   SET @definition=STUFF(@definition,@anchor,0,${quote(entryGuard)});
   SET @definition=REPLACE(@definition,${quote(invalidOrderOld)},${quote(invalidOrderNew)});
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
 IF CHARINDEX(N'${marker}',@definition)=0 BEGIN
  SET @anchor=CHARINDEX(N'IF @controlled=0 AND NOT EXISTS',@definition);
  SET @parameters=CHARINDEX(N'@ActorId',@definition);
  IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor OR CHARINDEX(N'IF @kind=N''empty'' AND EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_blocks',@definition)=0
   THROW 51100, 'Contrat sortie inconnu.', 1;
  SET @definition=STUFF(@definition,@anchor,0,N'IF @controlled=1 EXEC internal.assert_visit_orders @VisitId;
   ');
  SET @anchor=CHARINDEX(N'IF @kind=N''empty'' AND EXISTS(SELECT 1 FROM @slots s JOIN dbo.container_blocks',@definition);
  SET @definition=STUFF(@definition,@anchor,0,${quote(stockGuard)});
  SET @definition=REPLACE(@definition,N'THROW 51004, ''Container blocked: delivery prohibited.'', 1;',${quote(blockStatement)});
  SET @definition=REPLACE(@definition,N'THROW 51004, ''Visit already closed.''',N'THROW 51236, ''Visite deja cloturee ou annulee.''');
  SET @definition=N'ALTER PROCEDURE [api].[move_visit] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
 END;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.force_pickup'));
 IF @definition IS NULL THROW 51100, 'Procedure de prise absente.', 1;
 IF CHARINDEX(N'${marker}',@definition)=0 BEGIN
  SET @anchor=CHARINDEX(N'IF NOT EXISTS(SELECT 1 FROM dbo.truck_visits v JOIN dbo.transport_order_items',@definition);
  SET @parameters=CHARINDEX(N'@ActorId',@definition);
  IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor THROW 51100, 'Contrat prise inconnu.', 1;
  SET @definition=STUFF(@definition,@anchor,0,N'-- ${marker}
  EXEC internal.assert_visit_orders @VisitId;
  ');
  SET @definition=N'ALTER PROCEDURE [api].[force_pickup] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
 END;
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'${patchId}') INSERT internal.application_patches(name) VALUES(N'${patchId}');
 COMMIT;
 SELECT N'CONTROLES ORDRES ET N4 VALIDES : ARMATEUR UNIQUE, ISO AUTORISES ET DATE LIMITE' resultat;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
`;
 await fs.writeFile(path.join(root,'025_order_controls.sql'),sql);
 await fs.writeFile(path.join(root,'deployment/25_CONTROLER_ORDRES_ISO_ECHEANCE.sql'),sql);
 return {ddl,entryGuard,stockGuard,sql};
}
module.exports={generate,marker,patchId};
if(require.main===module)generate().then(()=>console.log(patchId)).catch(e=>{console.error(e.message);process.exitCode=1;});
