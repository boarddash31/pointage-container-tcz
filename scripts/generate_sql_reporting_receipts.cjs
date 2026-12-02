'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {targetGuard,quote}=require('./generate_sql_ops_adjustments.cjs');
const patchId='reporting-restitution-20261124-v1';
const autoReceipt=`  -- Receipt confirmation is the validated ERO entry and its discharge slip.
  IF @EntryKind=N'loaded' BEGIN
   DECLARE @receiptBefore nvarchar(max)=(SELECT v.* FROM dbo.truck_visits v WHERE id=@id FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
   DECLARE @receiptDetails nvarchar(max)=N'{"automatic":true,"confirmed_from_entry_slip":true,"physical_exit_observed":false}';
   INSERT dbo.container_stock_intervals(container_number,client_id,armateur_id,iso_code,start_visit_id,arrived_at,position)
    SELECT number,client_id,line,iso,@id,@now,NULL FROM @slots;
   INSERT dbo.yard_operations(visit_id,kind,container_number,position,performed_at,performed_by)
    SELECT @id,N'depose',number,NULL,@now,@ActorId FROM @slots WHERE slot=1;
   UPDATE dbo.truck_visits SET engin_at=@now,engin_by=@ActorId,version=version+1 WHERE id=@id;
   EXEC internal.record_gate_event @id,N'DEPOSE',@ActorId,@now,@receiptDetails,@receiptBefore;
   SET @receiptBefore=(SELECT v.* FROM dbo.truck_visits v WHERE id=@id FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);
   UPDATE dbo.truck_visits SET exited_at=@now,exited_by=@ActorId,version=version+1 WHERE id=@id;
   EXEC internal.record_gate_event @id,N'SORTIE',@ActorId,@now,@receiptDetails,@receiptBefore;
  END;
`;
const oldResponse="  DECLARE @response nvarchar(max)=(SELECT @id AS id,1 AS version FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);";
const newResponse="  DECLARE @response nvarchar(max)=(SELECT id,version,engin_at,exited_at FROM dbo.truck_visits WHERE id=@id FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER);";
async function generate(){
 const root=path.resolve(__dirname,'../migration/sqlserver');
 async function extract(file,prefix){const source=(await fs.readFile(path.join(root,file),'utf8')).replaceAll('\r\n','\n');const index=source.indexOf(prefix);if(index<0)throw Error('Missing '+prefix);return source.slice(index).split(/^\s*GO\s*$/m)[0].trim();}
 const reads=await extract('012_application_api.sql','CREATE OR ALTER PROCEDURE api.app_read ');
 for(const field of ['clients','documents','stock','isoRules','evpRules'])if(!reads.includes('"'+field+'":'))throw Error('Report contract missing '+field);
 const baseline=await extract('015_idempotent_gate_entry.sql','CREATE OR ALTER PROCEDURE api.enter_visit_once ');
 if(!baseline.includes(oldResponse))throw Error('Entry response changed; review receipt integration');
 const entry=baseline.replace(oldResponse,autoReceipt+newResponse);
 const sql=`-- Automatic reports/read contract and receipt-from-entry policy. Run through DEMARRER-ZENATA.cmd.
-- @DeploymentActor is bound by the setup tool, never supplied by the browser.
${targetGuard}
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @lock int;
 EXEC @lock=sys.sp_getapplock @Resource=N'pointage-ops-upgrades',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
 IF @lock<0 THROW 51100, 'Mise a jour occupee.', 1;
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL THROW 51100, 'Installer OPS18 avant cette mise a jour.', 1;
 IF EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'${patchId}') BEGIN COMMIT;SELECT N'RAPPORTS ET RESTITUTIONS DEJA A JOUR' AS resultat;RETURN;END;
 IF @DeploymentActor IS NULL OR api.can_do(@DeploymentActor,N'admin')=0 THROW 51100, 'Administrateur applicatif actif requis pour la mise a jour.', 1;
 EXEC internal.gate_lock;
 EXEC sys.sp_executesql ${quote(reads)};
 EXEC sys.sp_executesql ${quote(entry)};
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
 INSERT internal.application_patches(name) VALUES(N'${patchId}');
 COMMIT;
 SELECT N'RAPPORTS A JOUR - RESTITUTION AUTOMATIQUE DES LE BON DE DECHARGE' AS resultat,@completed restitutions_existantes_reprises;
END TRY BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK;
 THROW;
END CATCH;
`;
 await fs.writeFile(path.join(root,'020_reporting_receipts.sql'),sql);
 await fs.writeFile(path.join(root,'deployment/20_RAPPORTS_RESTITUTION_AUTOMATIQUE.sql'),sql);
 return {patchId};
}
module.exports={generate,autoReceipt,oldResponse,newResponse};
if(require.main===module)generate().then(console.log).catch(error=>{console.error(error.message);process.exitCode=1;});
