import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pointage_container/data/document_service.dart';
import 'package:pointage_container/data/pointage_repository.dart';
import 'package:pointage_container/data/gate_out_slip_pdf.dart';
import 'package:pointage_container/data/bon_pdf_builder.dart';
import 'package:pointage_container/domain/gate_out_slip.dart';
import 'package:pointage_container/ui/container_number_field.dart';
import 'package:pointage_container/ui/transport_orders_screen.dart';
import 'package:pointage_container/ui/operational_screens.dart';
import 'package:pointage_container/ui/admin_screen.dart';
import 'navis_receipt_test.dart' as navis;
import 'transport_orders_test.dart' as orders;
import 'sql_application_test.dart' as sql;
import 'gate_out_slip_test.dart' as slips;

Future<void> shortcut(WidgetTester tester,LogicalKeyboardKey key)async{
  await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);await tester.sendKeyEvent(key);await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);await tester.pumpAndSettle();
}
String pdfWords(String content)=>RegExp(r'\[\((.*?)\)\]TJ').allMatches(content).map((match)=>match[1]!).join(' ');
String pdfContent(List<int> bytes){
  final streams=<String>[];
  for(final match in RegExp(r'stream\r?\n(.*?)\r?\nendstream',dotAll:true).allMatches(String.fromCharCodes(bytes))){
    try{streams.add(String.fromCharCodes(zlib.decode(match[1]!.codeUnits)));}catch(_){}
  }
  return streams.join('\n');
}
void main(){
  testWidgets('container editor supports selecting all, deleting, replacing a range and clipboard shortcuts',(tester)async{
    final focus=FocusNode();String value='',clipboard='';
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform,(call)async{
      if(call.method=='Clipboard.getData')return {'text':clipboard};
      if(call.method=='Clipboard.setData')clipboard=call.arguments['text'] as String;
      return null;
    });
    addTearDown(()=>tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform,null));
    await tester.pumpWidget(MaterialApp(home:Scaffold(body:StatefulBuilder(builder:(context,update)=>ContainerNumberField(value:value,focusNode:focus,onChanged:(v)=>update(()=>value=v))))));
    final field=find.byType(TextField);
    await tester.enterText(field,'csqu 3054383');await tester.pumpAndSettle();expect(value,'CSQU3054383');
    await shortcut(tester,LogicalKeyboardKey.keyA);await shortcut(tester,LogicalKeyboardKey.keyC);expect(clipboard,'CSQU3054383');
    await tester.sendKeyEvent(LogicalKeyboardKey.backspace);await tester.pumpAndSettle();expect(value,'');
    await shortcut(tester,LogicalKeyboardKey.keyV);expect(value,'CSQU3054383');
    final controller=tester.widget<TextField>(field).controller!;
    controller.selection=const TextSelection(baseOffset:4,extentOffset:10);
    await tester.sendKeyEvent(LogicalKeyboardKey.backspace);await tester.pumpAndSettle();expect(value,'CSQU3');
    await tester.pumpWidget(const SizedBox.shrink());focus.dispose();
  });
  for(final found in [true,false]){
    testWidgets('Navis popup reports ${found?'compatibility':'new TC pending receipt'} without creating stock',(tester)async{
      final repository=navis.Fixture();if(!found)repository.row=null;
      final dynamic state=await navis.screen(tester,repository);
      final pending=state.lookupNavis(false,notify:true);
      await tester.pumpAndSettle();
      if(found){expect(find.text('Conteneur compatible'),findsOneWidget);}
      else{
        final dialog=tester.widget<AlertDialog>(find.byType(AlertDialog));
        expect(dialog.title,isNull);
        final text=dialog.content! as Text;
        expect(text.data,'TC absent dans N4\nSaisissez ligne et ISO');
        expect(text.style?.color,Colors.red);
      }
      expect(repository.writes,0);
      await tester.tap(find.byKey(const ValueKey('navis-result-close')));await tester.pumpAndSettle();await pending;
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
  testWidgets('clicking the ERO tile selects its available item and create sits beside search',(tester)async{
    final fixture=orders.OrderFixture();String? selected;
    await tester.pumpWidget(MaterialApp(home:Builder(builder:(context)=>Scaffold(body:TextButton(child:const Text('Choisir'),onPressed:()async{
      final result=await Navigator.push(context,MaterialPageRoute(builder:(_)=>TransportOrdersScreen(repository:fixture,direction:'RESTITUTION')));
      selected=result.id as String;
    })))));
    await tester.tap(find.text('Choisir'));await tester.pumpAndSettle();
    expect(find.byType(FloatingActionButton),findsNothing);
    expect(tester.getCenter(find.text('Créer un ERO')).dy,tester.getCenter(find.byType(TextField)).dy);
    await tester.tap(find.text('ERO ERO-B'));await tester.pumpAndSettle();expect(selected,'item-c');
    await tester.pumpWidget(const SizedBox.shrink());
  });
  test('SQL deletion sends only identity and expected version to the admin endpoint',()async{
    final api=sql.apiFor((request)async{
      expect(request.method,'POST');expect(request.url.path,'/api/users/${sql.actor}/delete');
      expect(jsonDecode(request.body),{'expected_version':7});return sql.json({'id':sql.actor,'deleted':true});
    });await sql.login(api);
    await SqlPointageRepository(api).deleteAgent(sql.actor,expectedVersion:7);api.close();
  });
  test('finalizing a document prepares it without invoking printing or download',()async{
    var reads=0;
    final api=sql.apiFor((request)async{
      reads++;
      if(request.url.path.endsWith('/documents'))return sql.json([{'id':sql.visit,'visit_id':sql.visit,'kind':'ENTREE'}]);
      expect(request.url.path,'/api/data/document-context');return sql.json({'agent_name':'Agent test'});
    });await sql.login(api);
    final outcome=await DocumentService.sql(api,renderPdf:({required document,visitData})async=>Uint8List.fromList([37,80,68,70])).finalizeLatest(sql.visit,'ENTREE');
    expect(outcome.printed,isFalse);expect(outcome.warning,isNull);expect(outcome.bytes,isNotNull);expect(reads,2);api.close();
  });
  test('actual gate-out PDF prints username and container data without TC1 prefixes or UUID',()async{
    final document=slips.sample();(document['print_context'] as Map)['agent_username']='agent.gate';
    document['created_by']='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    final slip=GateOutSlip.fromDocument(document);expect(slip.agent,'agent.gate');
    final pdf=String.fromCharCodes(await GateOutSlipPdf.build(slip));
    final streams=<String>[];
    for(final match in RegExp(r'stream\r?\n(.*?)\r?\nendstream',dotAll:true).allMatches(pdf)){
      try{streams.add(String.fromCharCodes(zlib.decode(match[1]!.codeUnits)));}catch(_){}
    }
    final content=streams.join('\n');expect(content,contains('agent.gate'));expect(content,contains('UETU8580329'));
    expect(pdfWords(content),contains('Zenata Port Sec - Parc de conteneurs vides'));
    expect(content,isNot(contains('TC1 :')));expect(content,isNot(contains('aaaaaaaa-bbbb')));
  });
  test('entry, discharge and loading slips keep one A5 page with the new empty-container footer',()async{
    for(final kind in ['ENTREE','DEPOSE','PRISE']){
      final document=slips.sample(receiving:kind!='PRISE')..['kind']=kind;
      final bytes=await BonPdfBuilder.buildA5(document:document);
      expect(RegExp(r'/Type\s*/Page\b').allMatches(String.fromCharCodes(bytes)).length,1);
      expect(pdfWords(pdfContent(bytes)),contains('Zenata Port Sec - Parc de conteneurs vides'));
    }
  });
  testWidgets('history displays actor name instead of technical identifier',(tester)async{
    final fixture=HistoryFixture();await tester.pumpWidget(MaterialApp(home:Scaffold(body:HistoryScreen(repository:fixture))));
    await tester.pumpAndSettle();await tester.tap(find.textContaining('12345-A-06').first);await tester.pumpAndSettle();
    expect(find.textContaining('Agent : agent.gate'),findsOneWidget);expect(find.textContaining('aaaaaaaa-bbbb'),findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('admin confirms profile deletion; handling profile is no longer offered',(tester)async{
    tester.view.devicePixelRatio=1;tester.view.physicalSize=const Size(1500,1100);
    addTearDown((){tester.view.resetPhysicalSize();tester.view.resetDevicePixelRatio();});
    final fixture=AdminFixture();await tester.pumpWidget(MaterialApp(home:AdminScreen(repository:fixture)));await tester.pumpAndSettle();
    final button=find.byTooltip('Supprimer ce compte');await tester.scrollUntilVisible(button,450,scrollable:find.byType(Scrollable).first);await tester.pumpAndSettle();
    await tester.tap(button);await tester.pumpAndSettle();expect(find.textContaining('Les opérations et leur auteur restent'),findsOneWidget);
    await tester.tap(find.text('Annuler'));await tester.pumpAndSettle();expect(fixture.deleted,isFalse);
    await tester.tap(button);await tester.pumpAndSettle();await tester.tap(find.text('Supprimer'));await tester.pumpAndSettle();
    expect(fixture.deleted,isTrue);expect(find.text('Agent à supprimer'),findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
class HistoryFixture extends navis.Fixture{
  @override Future<List<DataTransaction>> transactions()async=>[DataTransaction.fromJson({...sql.row(1),
    'creator_name':'Agent Gate','changer_name':'Agent Gate','changed_at':'2026-12-02T10:00:00Z','transaction_number':'42'})];
  @override Future<List<Map<String,dynamic>>> events(String id)async=>[{'action':'ENTREE','occurred_at':'2026-12-02T10:00:00Z','actor_id':'aaaaaaaa-bbbb','actor_name':'agent.gate','details':{}}];
}
class AdminFixture extends HistoryFixture{
  bool deleted=false;
  @override Future<dynamic> read(String operation,[Map<String,dynamic> p=const {}])async=>operation=='profiles'&&!deleted?[{
    'id':sql.actor,'username':'agent.gate','display_name':'Agent à supprimer','first_name':'Agent','last_name':'Gate','active':true,
    'account_linked':true,'version':7,'user_roles':[{'role':'entree'},{'role':'sortie'}],
  }]:[];
  @override Future<List<Map<String,dynamic>>> forcedActions()async=>[];
  @override Future<List<TruckVisit>> visits({bool insideOnly=true})async=>[];
  @override Future<void> deleteAgent(String id,{required int expectedVersion})async{expect(id,sql.actor);expect(expectedVersion,7);deleted=true;}
}
