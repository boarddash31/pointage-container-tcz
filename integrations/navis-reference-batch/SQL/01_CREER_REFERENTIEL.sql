-- Executer tout le script dans toszps. Aucune table metier existante modifiee.
USE [toszps];
SET NOCOUNT ON; SET XACT_ABORT ON;
IF DB_NAME()<>N'toszps' THROW 51200,'Base toszps requise.',1;
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @lock int;
 EXEC @lock=sys.sp_getapplock @Resource=N'zenata.navis.reference.sync',@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=10000;
 IF @lock<0 THROW 51200,'Import en cours. Reessayer plus tard.',1;
 IF OBJECT_ID(N'dbo.navis_reference_schema',N'U') IS NULL
 BEGIN
  IF OBJECT_ID(N'dbo.container_reference',N'U') IS NOT NULL OR OBJECT_ID(N'dbo.container_reference_imports',N'U') IS NOT NULL OR OBJECT_ID(N'dbo.container_reference_changes',N'U') IS NOT NULL
   THROW 51200,'Tables de reference existantes sans version : verifier avant installation.',1;
  CREATE TABLE dbo.container_reference(
   container_number nvarchar(11) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
   navis_key nvarchar(20) COLLATE Latin1_General_100_BIN2 NOT NULL,
   line_operator nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
   length_feet smallint NOT NULL CHECK(length_feet IN(20,40,45)),
   iso_code nvarchar(4) COLLATE Latin1_General_100_BIN2 NOT NULL,
   first_seen_at_utc datetime2(3) NOT NULL,last_seen_at_utc datetime2(3) NOT NULL,
   last_import_id varchar(36) COLLATE Latin1_General_100_BIN2 NOT NULL,
   CHECK(LEN(container_number)=11),CHECK(LEN(iso_code)=4)
  );
  CREATE TABLE dbo.container_reference_imports(
   id varchar(36) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
   fetched_at_utc datetime2(3) NOT NULL,published_at_utc datetime2(3) NOT NULL,
   source_filter varchar(40) COLLATE Latin1_General_100_BIN2 NOT NULL,
   source_rows int NOT NULL,unique_containers int NOT NULL,inserted_count int NOT NULL,
   observed_existing_count int NOT NULL,changed_count int NOT NULL
  );
  CREATE INDEX IX_container_reference_imports_fetched ON dbo.container_reference_imports(fetched_at_utc DESC);
  CREATE TABLE dbo.container_reference_changes(
   id bigint IDENTITY PRIMARY KEY,import_id varchar(36) COLLATE Latin1_General_100_BIN2 NOT NULL,
   container_number nvarchar(11) COLLATE Latin1_General_100_BIN2 NOT NULL,changed_at_utc datetime2(3) NOT NULL,
   old_line_operator nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,new_line_operator nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
   old_length_feet smallint NOT NULL,new_length_feet smallint NOT NULL,
   old_iso_code nvarchar(4) COLLATE Latin1_General_100_BIN2 NOT NULL,new_iso_code nvarchar(4) COLLATE Latin1_General_100_BIN2 NOT NULL
  );
  CREATE INDEX IX_container_reference_changes_tc ON dbo.container_reference_changes(container_number,id);
  CREATE TABLE dbo.navis_reference_schema(id int NOT NULL PRIMARY KEY CHECK(id=1),version int NOT NULL);
  INSERT dbo.navis_reference_schema VALUES(1,1);
 END;
 IF NOT EXISTS(SELECT 1 FROM dbo.navis_reference_schema WHERE id=1 AND version=1) THROW 51200,'Version du referentiel incompatible.',1;
 IF OBJECT_ID(N'dbo.container_reference',N'U') IS NULL OR OBJECT_ID(N'dbo.container_reference_imports',N'U') IS NULL OR OBJECT_ID(N'dbo.container_reference_changes',N'U') IS NULL
  THROW 51200,'Installation du referentiel incomplete.',1;
 COMMIT;
 SELECT N'REFERENTIEL NAVIS PRET - AUCUN IMPORT EFFECTUE' AS resultat;
END TRY BEGIN CATCH
 IF XACT_STATE()<>0 ROLLBACK;
 THROW;
END CATCH;
