'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {targetGuard,quote}=require('./generate_sql_ops_adjustments.cjs');
const patchId='freepool-rules-20261124-v1';
// Explicit mappings only; unknown equipment is never classified from its first character alone.
// Dimensions/type: BIC SizeAndType-Table1-3.pdf. Factors: existing approved Freepool model.
const iso=[
 ['22G0','20 DV',20],['22G1','20 DV',20],
 ['42G0','40 DV ST',40],['42G1','40 DV ST',40],
 ['45G0','40 DV HC',40],['45G1','40 DV HC',40],
 ['L2G1','45 DV',45],['L5G1','45 DV',45],
 ['22R1','FRIGO 20',20],['42R1','FRIGO 40',40],['45R1','FRIGO 40',40],
];
const factors=[[20,1],[40,2],[45,2.25]],effectiveFrom='2026-10-19';
async function generate(){
 const root=path.resolve(__dirname,'../migration/sqlserver');
 const source=(await fs.readFile(path.join(root,'012_application_api.sql'),'utf8')).replaceAll('\r\n','\n');
 const start=source.indexOf('CREATE OR ALTER PROCEDURE api.app_read ');if(start<0)throw Error('Read contract missing');
 const read=source.slice(start).split(/^\s*GO\s*$/m)[0].trim();
 if(!read.includes('t.category,t.size_feet'))throw Error('Freepool must return its actual configured size');
 const sql=`-- Initialize missing ISO/EVP reference rules, without changing business stock or custom rules.
-- Executed by DEMARRER-ZENATA.cmd with @DeploymentActor bound by setup.
${targetGuard}
BEGIN TRY
 BEGIN TRANSACTION;
 DECLARE @lock int;
 EXEC @lock=sys.sp_getapplock @Resource=N'pointage-ops-upgrades',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
 IF @lock<0 THROW 51100, 'Mise a jour occupee.', 1;
 IF OBJECT_ID(N'internal.application_patches',N'U') IS NULL THROW 51100, 'Installer les mises a jour precedentes.', 1;
 IF EXISTS(SELECT 1 FROM internal.application_patches WHERE name=N'${patchId}') BEGIN COMMIT;SELECT N'REGLES FREEPOOL DEJA INSTALLEES' AS resultat;RETURN;END;
 IF @DeploymentActor IS NULL OR api.can_do(@DeploymentActor,N'admin')=0 THROW 51100, 'Administrateur applicatif actif requis.', 1;
 DECLARE @iso table(code nvarchar(4) COLLATE Latin1_General_100_BIN2 PRIMARY KEY,category nvarchar(32) COLLATE Latin1_General_100_BIN2,size_feet int);
 INSERT @iso VALUES ${iso.map(([code,category,size])=>`(${quote(code)},${quote(category)},${size})`).join(',')};
 INSERT dbo.iso_report_types(iso_code,effective_from,category,size_feet,source_note)
  SELECT s.code,CONVERT(date,'${effectiveFrom}'),s.category,s.size_feet,N'BIC size/type reference; terminal Freepool report categories'
  FROM @iso s WHERE NOT EXISTS(SELECT 1 FROM dbo.iso_report_types t WITH(UPDLOCK,HOLDLOCK) WHERE t.iso_code=s.code AND t.effective_from<=CONVERT(date,'${effectiveFrom}'));
 DECLARE @isoAdded int=@@ROWCOUNT;
 DECLARE @evp table(size_feet int PRIMARY KEY,factor decimal(38,18));
 INSERT @evp VALUES ${factors.map(([size,factor])=>`(${size},${factor})`).join(',')};
 INSERT dbo.evp_rules(effective_from,size_feet,factor,source_note,created_by)
  SELECT CONVERT(date,'${effectiveFrom}'),s.size_feet,s.factor,N'Existing approved Modele_REP_FREEPOOL_automatique.xlsx PARAMETRES factors',@DeploymentActor
  FROM @evp s WHERE NOT EXISTS(SELECT 1 FROM dbo.evp_rules r WITH(UPDLOCK,HOLDLOCK) WHERE r.size_feet=s.size_feet AND r.effective_from<=CONVERT(date,'${effectiveFrom}'));
 DECLARE @evpAdded int=@@ROWCOUNT;
 EXEC sys.sp_executesql ${quote(read)};
 DECLARE @audit nvarchar(max)=(SELECT @isoAdded iso_rules_added,@evpAdded evp_rules_added,CONVERT(date,'${effectiveFrom}') baseline_effective_from FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
 INSERT dbo.audit_logs(entity,entity_id,action,actor_id,after_data) VALUES(N'report_rules',N'${patchId}',N'INITIALISATION',@DeploymentActor,@audit);
 INSERT internal.application_patches(name) VALUES(N'${patchId}');
 COMMIT;
 SELECT N'REGLES ISO/EVP FREEPOOL INITIALISEES' AS resultat,@isoAdded iso_ajoutes,@evpAdded facteurs_ajoutes;
END TRY BEGIN CATCH IF XACT_STATE()<>0 ROLLBACK;THROW;END CATCH;
`;
 await fs.writeFile(path.join(root,'021_freepool_reference_rules.sql'),sql);
 await fs.writeFile(path.join(root,'deployment/21_INITIALISER_REGLES_FREEPOOL.sql'),sql);
 return {patchId,iso:iso.length,factors:factors.length};
}
module.exports={generate,iso,factors,effectiveFrom};
if(require.main===module)generate().then(console.log).catch(error=>{console.error(error.message);process.exitCode=1;});
