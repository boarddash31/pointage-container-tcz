'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {targetGuard,quote}=require('./generate_sql_ops_adjustments.cjs');
const patchId='navis-receipt-check-20261125-v1';
const marker='NAVIS_RECEIPT_CHECK_V1';
const readBranch=` IF @Operation=N'container-reference' BEGIN
  -- ${marker}: a lookup never changes the reference or the chosen ERO.
  SET @Text=UPPER(TRIM(@Text));
  IF internal.valid_container_number(@Text)=0 THROW 51004, 'Invalid ISO6346 container.', 1;
  SELECT (SELECT r.container_number AS number,r.line_operator,r.length_feet,r.iso_code,
   CONVERT(bit,CASE WHEN r.line_operator<>N'UNK' AND EXISTS(SELECT 1 FROM dbo.armateurs a
    WHERE a.id=r.line_operator COLLATE Latin1_General_100_BIN2 AND a.active=1) THEN 1 ELSE 0 END) operator_known,
   r.last_seen_at_utc,r.last_import_id
   FROM dbo.container_reference r WHERE r.container_number=@Text COLLATE Latin1_General_100_BIN2 FOR JSON PATH);
  RETURN;
 END;
`;
const helper=`CREATE OR ALTER PROCEDURE internal.assert_navis_receipt
 @Container nvarchar(64),@Line nvarchar(64),@Iso nvarchar(4) AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51004, 'Navis receipt check requires a transaction.', 1;
 IF OBJECT_ID(N'dbo.container_reference',N'U') IS NULL THROW 51210, 'Navis reference unavailable.', 1;
 DECLARE @navisLine nvarchar(64),@length smallint,@expected smallint;
 -- HOLDLOCK retains the observed reference until the complete receipt commits.
 SELECT @navisLine=line_operator,@length=length_feet FROM dbo.container_reference WITH(HOLDLOCK)
  WHERE container_number=@Container COLLATE Latin1_General_100_BIN2;
 IF @navisLine IS NULL THROW 51211, 'Container absent from Navis reference.', 1;
 IF @navisLine=N'UNK' OR NOT EXISTS(SELECT 1 FROM dbo.armateurs WITH(HOLDLOCK)
  WHERE id=@navisLine COLLATE Latin1_General_100_BIN2 AND active=1)
  THROW 51212, 'Navis line operator unknown or inactive.', 1;
 IF @navisLine COLLATE Latin1_General_100_BIN2<>@Line COLLATE Latin1_General_100_BIN2
  THROW 51213, 'Navis line operator differs from ERO item.', 1;
 SET @expected=CASE LEFT(@Iso,1) WHEN N'2' THEN 20 WHEN N'4' THEN 40 WHEN N'L' THEN 45 END;
 IF @expected IS NULL OR @length IS NULL OR @length<>@expected
  THROW 51214, 'Navis length differs from ERO item.', 1;
END;`;
// Both slots are validated before the first business write, in the existing gate transaction.
const entryGuard=`  -- ${marker}
  IF @EntryKind=N'loaded' BEGIN
   DECLARE @navisNumber nvarchar(64),@navisLine nvarchar(64),@navisIso nvarchar(4);
   DECLARE navis_receipts CURSOR LOCAL FAST_FORWARD FOR SELECT number,line,iso FROM @slots ORDER BY number;
   OPEN navis_receipts;FETCH NEXT FROM navis_receipts INTO @navisNumber,@navisLine,@navisIso;
   WHILE @@FETCH_STATUS=0 BEGIN
    EXEC internal.assert_navis_receipt @navisNumber,@navisLine,@navisIso;
    FETCH NEXT FROM navis_receipts INTO @navisNumber,@navisLine,@navisIso;
   END;CLOSE navis_receipts;DEALLOCATE navis_receipts;
  END;
`;
const entryAnchor='IF EXISTS(SELECT 1 FROM @slots s CROSS APPLY';
function patchEntry(source){
 if(source.includes(marker))return source;
 if(source.split(entryAnchor).length!==2||!source.includes('BEGIN TRANSACTION;EXEC internal.gate_lock'))throw Error('Unknown entry procedure');
 return source.replace(entryAnchor,entryGuard+'  '+entryAnchor);
}
async function generate(){
 const sql=`-- Controle des restitutions par le referentiel Navis accumule. Aucun appel Navis en ligne.
-- Installer le batch et effectuer son premier import avant cette mise a jour.
-- Aucune modification retroactive des visites, ordres, stocks ou bons.
${targetGuard}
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
 EXEC sys.sp_executesql ${quote(helper)};
 DECLARE @definition nvarchar(max),@parameters int,@anchor int,@proc nvarchar(128),@changed int=0;
 DECLARE @procedures table(name nvarchar(128) PRIMARY KEY);
 INSERT @procedures VALUES(N'api.enter_visit_once'),(N'api.enter_visit');
 DECLARE procedures_to_patch CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM @procedures ORDER BY name;
 OPEN procedures_to_patch;FETCH NEXT FROM procedures_to_patch INTO @proc;
 WHILE @@FETCH_STATUS=0 BEGIN
  SET @definition=OBJECT_DEFINITION(OBJECT_ID(@proc));
  IF @definition IS NULL THROW 51100, 'Procedure entree absente : correction annulee.', 1;
  IF CHARINDEX(N'${marker}',@definition)=0 BEGIN
   SET @anchor=CHARINDEX(N'${entryAnchor}',@definition);
   SET @parameters=CHARINDEX(N'@ActorId',@definition);
   IF @anchor=0 OR CHARINDEX(N'${entryAnchor}',@definition,@anchor+1)>0
    OR CHARINDEX(N'BEGIN TRANSACTION;EXEC internal.gate_lock',@definition)=0
    OR @parameters=0 OR @parameters>=@anchor OR NOT EXISTS(SELECT 1 FROM sys.parameters
     WHERE object_id=OBJECT_ID(@proc) AND parameter_id=1 AND name=N'@ActorId' AND system_type_id=36)
    THROW 51100, 'Contrat entree inconnu : correction annulee.', 1;
   SET @definition=STUFF(@definition,@anchor,0,${quote(entryGuard)});
   SET @definition=N'ALTER PROCEDURE [api].'+QUOTENAME(PARSENAME(@proc,1))+N' '+SUBSTRING(@definition,@parameters,LEN(@definition));
   EXEC sys.sp_executesql @definition;
   SET @changed+=1;
  END;
  FETCH NEXT FROM procedures_to_patch INTO @proc;
 END;CLOSE procedures_to_patch;DEALLOCATE procedures_to_patch;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.app_read'));
 IF @definition IS NULL THROW 51100, 'Procedure de lecture absente.', 1;
 IF CHARINDEX(N'${marker}',@definition)=0 BEGIN
  SET @anchor=CHARINDEX(N'IF @Operation=N''container'' BEGIN',@definition);
  SET @parameters=CHARINDEX(N'@ActorId',@definition);
  IF @anchor=0 OR @parameters=0 OR @parameters>=@anchor OR NOT EXISTS(SELECT 1 FROM sys.parameters
   WHERE object_id=OBJECT_ID(N'api.app_read') AND parameter_id=1 AND name=N'@ActorId' AND system_type_id=36)
   THROW 51100, 'Contrat lecture inconnu : correction annulee.', 1;
  SET @definition=STUFF(@definition,@anchor,0,${quote(readBranch)});
  SET @definition=N'ALTER PROCEDURE [api].[app_read] '+SUBSTRING(@definition,@parameters,LEN(@definition));
  EXEC sys.sp_executesql @definition;
  SET @changed+=1;
 END;
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'${patchId}')
  INSERT internal.application_patches(name) VALUES(N'${patchId}');
 COMMIT;
 SELECT N'CONTROLE NAVIS ACTIF : TC, ARMATEUR ET LONGUEUR A LA RESTITUTION' AS resultat,@changed procedures_corrigees;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
`;
 const root=path.resolve(__dirname,'../migration/sqlserver');
 await fs.writeFile(path.join(root,'024_navis_receipt.sql'),sql);
 await fs.writeFile(path.join(root,'deployment/24_CONTROLER_RESTITUTION_NAVIS.sql'),sql);
 return {patchId,helper,entryGuard,readBranch};
}
module.exports={generate,patchEntry,entryAnchor,entryGuard,helper,readBranch,marker};
if(require.main===module)generate().then(({patchId})=>console.log(patchId)).catch(error=>{console.error(error.message);process.exitCode=1;});
