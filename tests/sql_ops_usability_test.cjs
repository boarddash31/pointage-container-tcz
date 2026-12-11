'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {generate}=require('../scripts/generate_sql_ops_usability.cjs');let result;const build=()=>result??=generate();
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
test('account deletion is admin-only, transactional, versioned, session-revoking and preserves historical identities',async()=>{
 const {ddl}=await build(),sql=ddl[0];
 assert.equal((sql.match(/api.can_do\(@ActorId,N'admin'\)/g)||[]).length,2);
 for(const text of ['internal.account_admin_lock','@ActorId=@UserId THROW 51300','COALESCE(@version,0)<>@ExpectedVersion','THROW 51301','INSERT internal.deleted_profiles','UPDATE dbo.profiles SET active=0','DELETE internal.application_sessions','SUPPRESSION','ROLLBACK'])assert.ok(sql.includes(text),text);
 assert.ok(!/DELETE\s+(?:FROM\s+)?(?:dbo\.profiles|internal\.local_accounts|dbo\.visit_events|dbo\.generated_documents)/i.test(sql));
 assert.ok(sql.indexOf('THROW 51301')<sql.indexOf('INSERT internal.deleted_profiles'));assert.ok(sql.indexOf('account_admin_lock')<sql.indexOf('UPDATE dbo.profiles'));
});
test('deleted profiles disappear from both account lists and cannot be silently reactivated',async()=>{
 const {sql,ddl}=await build();assert.ok(sql.includes('d.user_id=p.id) ORDER BY a.username'));
 assert.ok(sql.includes('deleted.user_id=p.id) ORDER BY p.created_at'));assert.ok(ddl[1].includes('WHERE p.active=1)'));
 assert.ok(ddl[1].includes('THROW 51302'));assert.equal(sql,read('migration/sqlserver/deployment/28_AJUSTEMENTS_OPS.sql'));
 assert.ok(!sql.includes('EXEC sys.sp_executesql ('));
});
test('event history joins retained account names and document contexts include the connection username',async()=>{
 const {sql,ddl}=await build();assert.ok(ddl[2].includes('LEFT JOIN dbo.profiles p ON p.id=e.actor_id'));
 assert.ok(ddl[2].includes('a.username'));assert.ok(ddl[2].includes('actor_name'));assert.ok(sql.includes('agent_username'));
 // The live read branch remains compatible with the expected V13 source anchor.
 assert.ok(read('migration/sqlserver/012_application_api.sql').includes('p.display_name,CONVERT(nvarchar(36),d.created_by)) agent_name,'));
});
test('handling profiles become Gate once and never grant admin or change passwords',async()=>{
 const {sql}=await build();assert.ok(sql.includes("WHERE r.role=N'engin'"));assert.ok(sql.includes("CROSS JOIN(VALUES(N'entree'),(N'sortie'))"));
 assert.ok(sql.includes('RETRAIT_MANUTENTION'));assert.ok(sql.includes("name=N'ops-usability-20261202-v14'"));
 assert.ok(!sql.includes('password_hash'));assert.ok(!sql.includes("VALUES(N'admin')"));
 assert.ok(!read('app/lib/ui/admin_screen.dart').includes("DropdownMenuItem(value: 'engin'"));
});
test('integration requests keep their shared-key authentication and reselect an active actor after account deletion',()=>{
 for(const file of ['ApplicationEndpoints.cs','NativeSmtpEndpoints.cs']){
  const code=read('backend/Pointage.Api/'+file);assert.ok(code.includes('FixedTimeEquals'));assert.ok(code.includes('db.IntegrationActor(ct)'));
 }
 assert.ok(read('backend/Pointage.Api/PointageDb.cs').includes('Scalar("api.runtime_integration_actor",ct)'));
});
test('saving a visit only prepares its document; printing/downloading are explicit popup actions',()=>{
 const source=read('app/lib/data/document_service.dart'),save=source.slice(source.indexOf('Future<DocumentOutcome> finalizeLatest'),source.indexOf('Future<Map<String,dynamic>?> latest'));
 assert.ok(!save.includes('printPreferredLatest'));assert.ok(save.includes('print:false'));
 const ui=read('app/lib/ui/pointage_screens.dart');assert.ok(!ui.includes('_sendToPrinter('));assert.ok(!ui.includes('btn-print-and-new'));
 const popup=ui.slice(ui.indexOf('class BonConfirmationDialog'),ui.indexOf('class BonPdfScreen'));
 assert.ok(popup.includes('btn-print-only'));assert.ok(popup.includes('btn-download-pdf'));assert.ok(!popup.includes('Aperçu PDF'));
});
