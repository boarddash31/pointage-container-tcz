'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {targetGuard,quote}=require('./generate_sql_ops_adjustments.cjs');
const {iso,factors,effectiveFrom}=require('./generate_sql_freepool_rules.cjs');
const repairId='freepool-repair-20261124-v1';

async function generate(){
 const root=path.resolve(__dirname,'../migration/sqlserver');
 const source=(await fs.readFile(path.join(root,'012_application_api.sql'),'utf8')).replaceAll('\r\n','\n');
 const index=source.indexOf('CREATE OR ALTER PROCEDURE api.app_read ');
 if(index<0)throw Error('Read contract missing');
 const read=source.slice(index).split(/^\s*GO\s*$/m)[0].trim();
 if(!read.includes('t.category,t.size_feet')||!read.includes("@Operation=N'report-snapshot'"))throw Error('Complete Freepool read contract required');
 const sql=`-- CORRECTION FREEPOOL / EVP - 24/11/2026 - DBeaver, connexion toszps.
-- Executer TOUT le fichier en une seule requete (Ctrl+A, puis Ctrl+Entree).
-- Auto-commit requis. Aucun mot de passe a ajouter. Aucun mode SQLCMD.
-- Ajoute seulement les regles manquantes; conserve les regles personnalisees.
-- Ne modifie aucun conteneur, stock, mouvement, ordre ou compte.
-- Le controle porte sur le 24/11/2026, date du rapport signale.
-- Les controles API et Excel sont effectues AVANT validation de la transaction.
${targetGuard}
IF DB_NAME()<>N'toszps' THROW 51100, 'Base attendue : toszps.', 1;
IF COALESCE(IS_ROLEMEMBER(N'db_owner'),0)<>1 AND COALESCE(IS_SRVROLEMEMBER(N'sysadmin'),0)<>1
 THROW 51100, 'Compte SQL de deploiement requis.', 1;
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @lock int;
 EXEC @lock=sys.sp_getapplock @Resource=N'pointage-ops-upgrades',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
 IF @lock<0 THROW 51100, 'Mise a jour occupee. Reessayer apres la fin du demarrage.', 1;
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL THROW 51100, 'Mises a jour OPS precedentes requises.', 1;
 -- Meme administrateur actif que le service de rapports; aucune creation de compte.
 DECLARE @actor uniqueidentifier;
 SELECT TOP(1) @actor=a.user_id FROM internal.local_accounts a JOIN dbo.profiles p ON p.id=a.user_id
  JOIN dbo.user_roles r ON r.user_id=p.id WHERE p.active=1 AND r.role=N'admin' ORDER BY a.created_at,a.user_id;
 IF @actor IS NULL OR api.can_do(@actor,N'admin')=0 THROW 51100, 'Administrateur applicatif actif requis pour verifier la lecture.', 1;
 DECLARE @jour date=CONVERT(date,'20261124',112);
 DECLARE @debut datetimeoffset(6)=CONVERT(datetime2,@jour) AT TIME ZONE 'Morocco Standard Time',
  @fin datetimeoffset(6)=CONVERT(datetime2,DATEADD(day,1,@jour)) AT TIME ZONE 'Morocco Standard Time';
 DECLARE @iso table(code nvarchar(4) COLLATE Latin1_General_100_BIN2 PRIMARY KEY,category nvarchar(32) COLLATE Latin1_General_100_BIN2,size_feet int);
 INSERT @iso VALUES ${iso.map(([code,category,size])=>`(${quote(code)},${quote(category)},${size})`).join(',')};
 -- Pas de sortie anticipee sur le marqueur21 : reparation possible meme apres une installation incomplete.
 INSERT dbo.iso_report_types(iso_code,effective_from,category,size_feet,source_note)
  SELECT s.code,CONVERT(date,'${effectiveFrom}'),s.category,s.size_feet,N'BIC size/type reference; terminal Freepool report categories'
  FROM @iso s WHERE NOT EXISTS(SELECT 1 FROM dbo.iso_report_types t WITH(UPDLOCK,HOLDLOCK) WHERE t.iso_code=s.code AND t.effective_from<=CONVERT(date,'${effectiveFrom}'));
 DECLARE @isoAdded int=@@ROWCOUNT;
 DECLARE @evp table(size_feet int PRIMARY KEY,factor decimal(38,18));
 INSERT @evp VALUES ${factors.map(([size,factor])=>`(${size},${factor})`).join(',')};
 INSERT dbo.evp_rules(effective_from,size_feet,factor,source_note,created_by)
  SELECT CONVERT(date,'${effectiveFrom}'),s.size_feet,s.factor,N'Existing approved Modele_REP_FREEPOOL_automatique.xlsx PARAMETRES factors',@actor
  FROM @evp s WHERE NOT EXISTS(SELECT 1 FROM dbo.evp_rules r WITH(UPDLOCK,HOLDLOCK) WHERE r.size_feet=s.size_feet AND r.effective_from<=CONVERT(date,'${effectiveFrom}'));
 DECLARE @evpAdded int=@@ROWCOUNT;
 IF EXISTS(SELECT 1 FROM @iso i
  OUTER APPLY(SELECT TOP(1) category,size_feet FROM dbo.iso_report_types t WHERE t.iso_code=i.code AND effective_from<=@jour ORDER BY effective_from DESC)t
  OUTER APPLY(SELECT TOP(1) factor FROM dbo.evp_rules r WHERE r.size_feet=t.size_feet AND effective_from<=@jour ORDER BY effective_from DESC)r
  WHERE t.category IS NULL OR t.size_feet IS NULL OR r.factor IS NULL OR r.factor<=0)
  THROW 51100, 'Referentiel ISO/EVP incomplet pour la date du rapport. Correction annulee.', 1;
 -- Lecture V4 complete : Freepool avec categorie/taille/EVP et source des Excel automatiques.
 EXEC sys.sp_executesql ${quote(read)};
 DECLARE @expected table(iso nvarchar(4) COLLATE Latin1_General_100_BIN2,armateur nvarchar(64) COLLATE Latin1_General_100_BIN2,
  categorie nvarchar(64) COLLATE Latin1_General_100_BIN2,taille int,facteur decimal(38,18));
 INSERT @expected
 SELECT s.iso_code,s.armateur_id,t.category,t.size_feet,r.factor FROM dbo.container_stock_intervals s WITH(HOLDLOCK)
 OUTER APPLY(SELECT TOP(1) category,size_feet FROM dbo.iso_report_types t WITH(HOLDLOCK) WHERE t.iso_code=s.iso_code AND effective_from<=@jour ORDER BY effective_from DESC)t
 OUTER APPLY(SELECT TOP(1) factor FROM dbo.evp_rules r WITH(HOLDLOCK) WHERE r.size_feet=t.size_feet AND effective_from<=@jour ORDER BY effective_from DESC)r
 WHERE s.arrived_at<@fin AND (s.departed_at IS NULL OR s.departed_at>@debut);
 DECLARE @freepool table(payload nvarchar(max));
 INSERT @freepool EXEC api.app_read @ActorId=@actor,@Operation=N'freepool',@Day=@jour,@AnyTime=1;
 IF (SELECT COUNT(*) FROM @freepool)<>1 THROW 51100, 'Reponse Freepool absente ou multiple. Correction annulee.', 1;
 DECLARE @json nvarchar(max)=(SELECT payload FROM @freepool);
 IF COALESCE(ISJSON(@json,ARRAY),0)<>1 THROW 51100, 'JSON Freepool invalide. Correction annulee.', 1;
 DECLARE @result table(iso nvarchar(4) COLLATE Latin1_General_100_BIN2,armateur nvarchar(64) COLLATE Latin1_General_100_BIN2,
  categorie nvarchar(64) COLLATE Latin1_General_100_BIN2,taille int,facteur decimal(38,18));
 INSERT @result SELECT iso,armateur,categorie,taille,facteur FROM OPENJSON(@json) WITH(
  iso nvarchar(4) '$.iso_code',armateur nvarchar(64) '$.armateur_id',categorie nvarchar(64) '$.category',taille int '$.size_feet',facteur decimal(38,18) '$.evp');
 IF EXISTS(SELECT 1 FROM @result r JOIN @iso i ON i.code=r.iso WHERE r.categorie IS NULL OR r.taille IS NULL OR r.facteur IS NULL OR r.facteur<=0)
  THROW 51100, 'Un ISO pris en charge reste sans classement/EVP. Correction annulee.', 1;
 IF EXISTS(SELECT iso,armateur,categorie,taille,facteur,COUNT_BIG(*) n FROM @expected GROUP BY iso,armateur,categorie,taille,facteur
  EXCEPT SELECT iso,armateur,categorie,taille,facteur,COUNT_BIG(*) FROM @result GROUP BY iso,armateur,categorie,taille,facteur)
 OR EXISTS(SELECT iso,armateur,categorie,taille,facteur,COUNT_BIG(*) n FROM @result GROUP BY iso,armateur,categorie,taille,facteur
  EXCEPT SELECT iso,armateur,categorie,taille,facteur,COUNT_BIG(*) FROM @expected GROUP BY iso,armateur,categorie,taille,facteur)
  THROW 51100, 'Lecture API differente du stock SQL. Correction annulee.', 1;
 -- Controle du contrat utilise pour les pieces jointes Excel des rapports programmes.
 DECLARE @snapshot table(payload nvarchar(max));
 INSERT @snapshot EXEC api.app_read @ActorId=@actor,@Operation=N'report-snapshot',@From=@debut,@To=@fin;
 IF (SELECT COUNT(*) FROM @snapshot)<>1 THROW 51100, 'Source Excel absente ou multiple. Correction annulee.', 1;
 DECLARE @snapshotJson nvarchar(max)=(SELECT payload FROM @snapshot);
 IF COALESCE(ISJSON(@snapshotJson,OBJECT),0)<>1 THROW 51100, 'Source Excel JSON invalide. Correction annulee.', 1;
 IF COALESCE(ISJSON(JSON_QUERY(@snapshotJson,'$.isoRules'),ARRAY),0)<>1
  OR COALESCE(ISJSON(JSON_QUERY(@snapshotJson,'$.evpRules'),ARRAY),0)<>1
  THROW 51100, 'Regles ISO/EVP absentes de la source Excel. Correction annulee.', 1;
 IF EXISTS(SELECT iso_code,effective_from,category,size_feet FROM dbo.iso_report_types
  EXCEPT SELECT iso_code COLLATE Latin1_General_100_BIN2,effective_from,category COLLATE Latin1_General_100_BIN2,size_feet
  FROM OPENJSON(@snapshotJson,'$.isoRules') WITH(iso_code nvarchar(4),effective_from date,category nvarchar(max),size_feet int))
 OR EXISTS(SELECT size_feet,effective_from,factor FROM dbo.evp_rules
  EXCEPT SELECT size_feet,effective_from,factor FROM OPENJSON(@snapshotJson,'$.evpRules') WITH(size_feet int,effective_from date,factor decimal(38,18)))
  THROW 51100, 'Regles incompletes dans la source Excel. Correction annulee.', 1;
 DECLARE @audit nvarchar(max)=(SELECT ORIGINAL_LOGIN() sql_login,N'SQL maintenance; active integration admin used for read checks' execution_context,
  @isoAdded iso_rules_added,@evpAdded evp_rules_added,@jour verified_report_day FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
 INSERT dbo.audit_logs(entity,entity_id,action,actor_id,reason,after_data)
  VALUES(N'report_rules',N'${repairId}',N'REPARATION',@actor,N'Maintenance SQL executee par le login indique dans after_data; controle Freepool et source Excel.',@audit);
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'freepool-rules-20261124-v1')
  INSERT internal.application_patches(name) VALUES(N'freepool-rules-20261124-v1');
 IF NOT EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'${repairId}')
  INSERT internal.application_patches(name) VALUES(N'${repairId}');
 COMMIT;
 SELECT N'CORRECTION FREEPOOL VALIDEE - SOURCE EXCEL VALIDEE' AS resultat,@jour jour_controle,
  @isoAdded regles_iso_ajoutees,@evpAdded facteurs_ajoutes;
 -- Resultats reels de la lecture API controlee, sans identifiants de conteneur ni donnees personnelles.
 SELECT armateur,iso,categorie,taille AS taille_pieds,facteur AS facteur_evp,COUNT(*) AS conteneurs,
  SUM(CASE WHEN categorie IS NOT NULL AND facteur>0 THEN facteur ELSE 0 END) AS evp_connus
 FROM @result GROUP BY armateur,iso,categorie,taille,facteur ORDER BY armateur,iso;
 SELECT COUNT(*) AS conteneurs,COALESCE(SUM(CASE WHEN categorie IS NOT NULL AND facteur>0 THEN facteur ELSE 0 END),0) AS evp_connus,
  COALESCE(SUM(CASE WHEN categorie IS NULL OR taille IS NULL OR facteur IS NULL OR facteur<=0 THEN 1 ELSE 0 END),0) AS conteneurs_a_verifier
 FROM @result;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
`;
 const destination=path.join(root,'deployment/22_REPARER_FREEPOOL_DBEAVER.sql');
 await fs.writeFile(destination,sql,'utf8');
 return {destination,repairId,iso:iso.length,factors:factors.length};
}
module.exports={generate,repairId};
if(require.main===module)generate().then(console.log).catch(error=>{console.error(error.message);process.exitCode=1;});
