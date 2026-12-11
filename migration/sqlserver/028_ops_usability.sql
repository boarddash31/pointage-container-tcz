-- OPS02/12 : noms agents, suppression logique audit et retrait du profil manutention.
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
 IF @DeploymentActor IS NULL OR api.can_do(@DeploymentActor,N'admin')=0 THROW 51100, 'Admin applicatif requis.', 1;
 IF OBJECT_ID(N'dbo.container_iso_catalog',N'U') IS NULL THROW 51100, 'Installer27 avant28.', 1;
 IF OBJECT_ID(N'internal.deleted_profiles',N'U') IS NULL CREATE TABLE internal.deleted_profiles(
  user_id uniqueidentifier NOT NULL PRIMARY KEY REFERENCES dbo.profiles(id),deleted_by uniqueidentifier NOT NULL REFERENCES dbo.profiles(id),
  deleted_at datetimeoffset(6) NOT NULL DEFAULT TODATETIMEOFFSET(SYSUTCDATETIME(),'+00:00'));
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.account_delete @ActorId uniqueidentifier,@UserId uniqueidentifier,@ExpectedVersion int AS
BEGIN
 SET NOCOUNT ON;SET XACT_ABORT ON;
 IF api.can_do(@ActorId,N''admin'')=0 THROW 51003, ''Only Admin deletes accounts.'', 1;
 IF @ActorId=@UserId THROW 51300, ''Cannot delete own account.'', 1;
 IF @ExpectedVersion IS NULL OR @ExpectedVersion<0 THROW 51004, ''Version required.'', 1;
 BEGIN TRY
  BEGIN TRANSACTION;EXEC internal.account_admin_lock;
  IF api.can_do(@ActorId,N''admin'')=0 THROW 51003, ''Only Admin deletes accounts.'', 1;
  DECLARE @found bit,@version int,@before nvarchar(max);
  SELECT @found=1 FROM dbo.profiles WITH(UPDLOCK,HOLDLOCK) WHERE id=@UserId;
  IF @found IS NULL THROW 51002, ''Profile not found.'', 1;
  IF EXISTS(SELECT 1 FROM internal.deleted_profiles WHERE user_id=@UserId) THROW 51302, ''Account deleted.'', 1;
  SELECT @version=version FROM internal.local_accounts WITH(UPDLOCK,HOLDLOCK) WHERE user_id=@UserId;
  IF COALESCE(@version,0)<>@ExpectedVersion THROW 51009, ''Account changed; refresh required.'', 1;
  IF EXISTS(SELECT 1 FROM dbo.profiles p JOIN dbo.user_roles r ON r.user_id=p.id WHERE p.id=@UserId AND p.active=1 AND r.role=N''admin'')
   AND NOT EXISTS(SELECT 1 FROM dbo.profiles p JOIN internal.local_accounts a ON a.user_id=p.id JOIN dbo.user_roles r ON r.user_id=p.id
    WHERE p.id<>@UserId AND p.active=1 AND r.role=N''admin'') THROW 51301, ''Keep one active Admin.'', 1;
  SET @before=(SELECT p.id,p.display_name,p.active,a.username,JSON_QUERY((SELECT role FROM dbo.user_roles WHERE user_id=p.id FOR JSON PATH)) roles
    FROM dbo.profiles p LEFT JOIN internal.local_accounts a ON a.user_id=p.id WHERE p.id=@UserId FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
  INSERT internal.deleted_profiles(user_id,deleted_by) VALUES(@UserId,@ActorId);
  UPDATE dbo.profiles SET active=0 WHERE id=@UserId;
  UPDATE internal.local_accounts SET version=version+1 WHERE user_id=@UserId;
  DELETE internal.application_sessions WHERE user_id=@UserId;
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,before_data,after_data)
   VALUES(N''account'',CONVERT(nvarchar(36),@UserId),N''SUPPRESSION'',@ActorId,@before,N''{"deleted":true,"active":false}'');
  COMMIT;SELECT (SELECT @UserId id,CAST(1 AS bit) deleted FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
 END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER TRIGGER dbo.prevent_deleted_profile_access ON dbo.profiles AFTER UPDATE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM inserted p JOIN internal.deleted_profiles d ON d.user_id=p.id WHERE p.active=1)
  THROW 51302, ''Deleted accounts cannot be reactivated.'', 1;
END;';
 EXEC sys.sp_executesql N'CREATE OR ALTER PROCEDURE api.gate_events @ActorId uniqueidentifier,@VisitId uniqueidentifier,@AfterId bigint=0,@PageSize int=200 AS
BEGIN
 SET NOCOUNT ON;
 IF api.can_do(@ActorId,N''read'')=0 THROW 51003, ''Read denied.'', 1;
 IF @PageSize IS NULL OR @PageSize NOT BETWEEN 1 AND 1000 OR @AfterId IS NULL OR @AfterId<0 THROW 51004, ''Invalid page.'', 1;
 SELECT (SELECT TOP(@PageSize) CONVERT(nvarchar(20),e.id) id,e.action,e.occurred_at,e.actor_id,
  COALESCE(NULLIF(a.username,N''''),NULLIF(p.display_name,N''''),N''Agent non renseigne'') actor_name,p.display_name actor_display_name,
  JSON_QUERY(e.details) details FROM dbo.visit_events e LEFT JOIN dbo.profiles p ON p.id=e.actor_id LEFT JOIN internal.local_accounts a ON a.user_id=p.id
  WHERE e.visit_id=@VisitId AND e.id>@AfterId ORDER BY e.id FOR JSON PATH);
END;';
 DECLARE @definition nvarchar(max),@parameters int;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.account_list'));
 IF @definition IS NULL THROW 51100, 'API comptes absente.', 1;
 IF CHARINDEX(N'OPS_ACCOUNT_LIST_V14',@definition)=0 BEGIN
  IF CHARINDEX(N'ORDER BY a.username',@definition)=0 THROW 51100, 'Contrat liste comptes inconnu.', 1;
  SET @definition=REPLACE(@definition,N'ORDER BY a.username',N'WHERE NOT EXISTS(SELECT 1 FROM internal.deleted_profiles d WHERE d.user_id=p.id) ORDER BY a.username');
  SET @parameters=CHARINDEX(N'@ActorId',@definition);IF @parameters=0 THROW 51100, 'Entete comptes inconnu.', 1;
  SET @definition=N'ALTER PROCEDURE [api].[account_list] '+SUBSTRING(@definition,@parameters,LEN(@definition))+N'
-- OPS_ACCOUNT_LIST_V14';EXEC sys.sp_executesql @definition;
 END;
 SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'api.app_read'));
 IF @definition IS NULL THROW 51100, 'API lecture absente.', 1;
 IF CHARINDEX(N'OPS_APP_READ_V14',@definition)=0 BEGIN
  IF CHARINDEX(N'ORDER BY p.created_at DESC,p.id',@definition)=0 OR CHARINDEX(N'p.display_name,CONVERT(nvarchar(36),d.created_by)) agent_name',@definition)=0 THROW 51100, 'Contrat lecture inconnu.', 1;
  SET @definition=REPLACE(@definition,N'ORDER BY p.created_at DESC,p.id',N'WHERE NOT EXISTS(SELECT 1 FROM internal.deleted_profiles deleted WHERE deleted.user_id=p.id) ORDER BY p.created_at DESC,p.id');
  SET @definition=REPLACE(@definition,N'p.display_name,CONVERT(nvarchar(36),d.created_by)) agent_name,',N'p.display_name,CONVERT(nvarchar(36),d.created_by)) agent_name,(SELECT username FROM internal.local_accounts a WHERE a.user_id=d.created_by) agent_username,');
  SET @parameters=CHARINDEX(N'@ActorId',@definition);IF @parameters=0 THROW 51100, 'Entete lecture inconnu.', 1;
  SET @definition=N'ALTER PROCEDURE [api].[app_read] '+SUBSTRING(@definition,@parameters,LEN(@definition))+N'
-- OPS_APP_READ_V14';EXEC sys.sp_executesql @definition;
 END;
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'ops-usability-20261202-v14') BEGIN
  DECLARE @affected table(id uniqueidentifier PRIMARY KEY,before_roles nvarchar(max));
  INSERT @affected SELECT r.user_id,(SELECT role FROM dbo.user_roles x WHERE x.user_id=r.user_id FOR JSON PATH) FROM dbo.user_roles r WHERE r.role=N'engin';
  INSERT dbo.user_roles(user_id,role) SELECT u.id,p.role FROM @affected u CROSS JOIN(VALUES(N'entree'),(N'sortie')) p(role)
   WHERE NOT EXISTS(SELECT 1 FROM dbo.user_roles old WHERE old.user_id=u.id AND old.role=p.role COLLATE Latin1_General_100_BIN2);
  DELETE r FROM dbo.user_roles r JOIN @affected u ON u.id=r.user_id WHERE r.role=N'engin';
  UPDATE a SET version=version+1 FROM internal.local_accounts a JOIN @affected u ON u.id=a.user_id;
  DELETE s FROM internal.application_sessions s JOIN @affected u ON u.id=s.user_id;
  INSERT dbo.audit_logs(entity,entity_id,action,actor_id,before_data,after_data) SELECT N'account',CONVERT(nvarchar(36),u.id),N'RETRAIT_MANUTENTION',@DeploymentActor,u.before_roles,
   (SELECT role FROM dbo.user_roles r WHERE r.user_id=u.id FOR JSON PATH) FROM @affected u;
  INSERT internal.application_patches(name) VALUES(N'ops-usability-20261202-v14');
 END;
 COMMIT;SELECT N'AJUSTEMENTS OPS14 VALIDES' resultat;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
