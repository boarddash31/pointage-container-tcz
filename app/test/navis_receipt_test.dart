import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pointage_container/domain/order_iso.dart';
import 'package:pointage_container/domain/gate_role.dart';
import 'package:pointage_container/data/pointage_repository.dart';
import 'package:pointage_container/domain/navis_receipt.dart';
import 'package:pointage_container/domain/container_number.dart';
import 'package:pointage_container/domain/transport_order.dart';
import 'package:pointage_container/data/sqlserver_api.dart';
import 'package:pointage_container/ui/pointage_screens.dart';

Map<String,dynamic> reference({String line='MSC',int length=20,bool known=true}) => {
  'line_operator':line,'length_feet':length,'operator_known':known,'iso_code':length==20?'22G1':length==40?'45G1':'L5G1',
};
const item=TransportOrderItem(id:'item-1',reference:'ERO-TEST',kind:'ERO',direction:'RESTITUTION',
  armateur:'MSC',iso:'22G1',quantity:10,reserved:0,completed:0,remaining:10,active:true);
class Fixture extends PointageRepository {
  Fixture():super.detached();
  Map<String,dynamic>? row=reference();
  final lookups=<String>[];
  bool unavailable=false;
  int writes=0;
  String? missingNumber;
  @override bool get usesSql=>true;
  @override Future<List<OperatorRecord>> operators() async=>[const OperatorRecord('MSC','MSC','MSCU')];
  @override Future<dynamic> read(String operation,[Map<String,dynamic> p=const {}]) async {
    expect(operation,'container-reference');lookups.add(p['number'] as String);
    if(unavailable)throw StateError('source unavailable');
    return row==null||p['number']==missingNumber?[]:[row!];
  }
  // An attempted write on this detached fixture fails the test instead of reaching a service.
  @override Future<String> enter({required String plate,required String cin,required String kind,
    required String iso,required String armateur,String? containerNumber,String? booking,bool isTwin=false,
    String? containerNumber2,String? iso2,String? armateur2,String? booking2,String? orderItemId,
    String? orderItemId2,Map<String,dynamic> operationalDetails=const {}}) async {
    writes++;throw StateError('fixture: write attempted');
  }
}
Future<dynamic> screen(WidgetTester tester,Fixture repository,{bool twin=false}) async {
  await tester.pumpWidget(MaterialApp(home:Scaffold(body:EntryScreen(repository:repository,canCorrect:false))));
  await tester.pumpAndSettle();
  final dynamic state=tester.state(find.byType(EntryScreen));
  state.setState(() {
    state.plate.text='12345-A-5';state.cin.text='AB12345';
    state.orderItem=item;state.operator=const OperatorRecord('MSC','MSC','MSCU');
    state.iso='22G1';state.isoController.text='22G1';
    state.isTwin=twin;
    if(twin){state.orderItem2=item;state.operator2=state.operator;state.iso2='22G1';state.iso2Controller.text='22G1';}
  });
  state.setContainerText('CSQU3054383');
  if(twin)state.setContainerText2('MSCU663987${ContainerNumber.expectedCheckDigit('MSCU6639870')}');
  await tester.pumpAndSettle();repository.lookups.clear();return state;
}
void main(){
  testWidgets('new TC ISO and line remain editable in the existing receipt form without a new section',(tester)async{
    final repository=Fixture()..row=null,state=await screen(tester,repository);
    expect(tester.widgetList<TextField>(find.byType(TextField)).where((f)=>f.controller==state.isoController).single.readOnly,isFalse);
    final line=find.byKey(const ValueKey('manual-line-1'));await tester.ensureVisible(line);await tester.pumpAndSettle();
    await tester.enterText(line,'MSC');await tester.pumpAndSettle();
    expect(find.text('Référentiels'),findsNothing);await state.submit();await tester.pumpAndSettle();expect(repository.writes,1);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  test('Gate is one logical profile without adding administration',(){
    expect(GateRole.display(['entree','sortie']),['gate']);expect(GateRole.display(['viewer']),['viewer']);
    expect(GateRole.label('gate'),contains('Entrée et Sortie'));
    expect(NavisReceipt.canRegister('45H1'),isTrue);expect(NavisReceipt.canRegister('42G1'),isTrue);
    expect(NavisReceipt.canRegister('ABCD'),isFalse);expect(NavisReceipt.canRegister('22GZ'),isFalse);
  });
  test('OPS catalogue preserves physical N4 lengths but groups 45-foot codes as 40 for reports',(){
    expect(OrderIso.codes.length,13);
    for(final code in ['55G1','L5G1']){
      expect(NavisReceipt.length(code),45);expect(OrderIso.reportSizes[code],40);
      expect(NavisReceipt.error({...reference(length:45),'iso_code':code},operator:'MSC',iso:code),isNull);
    }
    expect(NavisReceipt.length('45R1'),40);expect(OrderIso.reportSizes['45R1'],40);
    expect(OrderIso.allowed('42G1'),isFalse);expect(OrderIso.allowed('22K2'),isTrue);
  });
  test('refusals expose their business cause and delivery hold keeps its reason',(){
    expect(const SqlApiException(409,'order_expired').toString(),contains('date limite'));
    expect(const SqlApiException(409,'order_quantity_exhausted').toString(),contains('nombre de conteneurs'));
    expect(const SqlApiException(409,'stock_operator_mismatch').toString(),contains('armateur'));
    expect(const SqlApiException(409,'delivery_on_hold',detail:'Livraison bloquee : TC - controle documentaire').toString(),contains('controle documentaire'));
  });
  test('carrier and length use Navis, including 45G1 as 40 feet',(){
    expect(NavisReceipt.error(reference(),operator:'MSC',iso:'22G1'),isNull);
    expect(NavisReceipt.error(reference(length:40),operator:'MSC',iso:'45G1'),isNull);
    expect(NavisReceipt.error(reference(length:45),operator:'MSC',iso:'L5G1'),isNull);
    expect(NavisReceipt.error(reference(line:'CMA'),operator:'MSC',iso:'22G1'),contains('Armateur incompatible'));
    expect(NavisReceipt.error(reference(length:40),operator:'MSC',iso:'22G1'),contains('Longueur incompatible'));
    expect(NavisReceipt.error(reference(length:40),operator:'MSC',iso:'45R1'),contains('ISO incompatible'));
    expect(NavisReceipt.error({...reference(length:40),'iso_code':'45H1'},operator:'MSC',iso:'45G1'),contains('ISO incompatible'));
  });
  testWidgets('known TC autocompletes the N4 operator and ISO without replacing the ERO',(tester)async{
    final repository=Fixture(),state=await screen(tester,repository);
    repository.row=reference(line:'CMA',length:40);
    await state.lookup();await tester.pumpAndSettle();
    expect(state.iso,'45G1');expect(state.isoController.text,'45G1');expect(state.operator.id,'CMA');
    expect(state.orderItem,same(item));expect(state.lookupHint,contains('Armateur incompatible'));
    await state.submit();await tester.pumpAndSettle();expect(repository.writes,0);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  test('missing, unknown, inactive and malformed reference cannot pass',(){
    expect(NavisReceipt.error(null,operator:'MSC',iso:'22G1'),isNull);
    for(final row in [reference(line:'UNK'),reference(known:false),reference(line:'')]) {
      expect(NavisReceipt.error(row,operator:'MSC',iso:'22G1'),contains('non reconnu'));
    }
    for(final iso in ['',' ','X2G1','22','é2G1']) {
      expect(NavisReceipt.length(iso),isNull);
      expect(NavisReceipt.error(reference(),operator:'MSC',iso:iso),contains('Longueur incompatible'));
    }
  });
  testWidgets('lookup preserves the selected ERO; submit rechecks the latest operator', (tester) async {
    final actual=Fixture(),state=await screen(tester,actual);
    await state.lookup();expect(state.lookupHint,contains('conforme'));
    expect(state.orderItem,same(item));expect(state.iso,'22G1');expect(state.operator.id,'MSC');
    expect(tester.widgetList<TextField>(find.byType(TextField)).where((field)=>field.controller==state.isoController).single.readOnly,isTrue);
    actual.row=reference(line:'CMA');
    await state.submit();await tester.pumpAndSettle();
    expect(actual.lookups.length,2);expect(find.textContaining('Armateur incompatible'),findsOneWidget);
    expect(actual.writes,0);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('missing N4 and unavailable lookup allow the manual receipt to reach SQL', (tester) async {
    final repository=Fixture()..row=null,state=await screen(tester,repository);
    await state.submit();await tester.pumpAndSettle();expect(repository.writes,1);
    repository.unavailable=true;await state.submit();await tester.pumpAndSettle();
    expect(repository.lookups.length,2);
    expect(repository.writes,2);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('twin restitution checks the second TC independently before writing', (tester) async {
    final repository=Fixture(),state=await screen(tester,repository,twin:true);
    // The first is valid; the second is absent. SQL will also enforce both atomically.
    repository.missingNumber=state.number2 as String;
    await state.submit();await tester.pumpAndSettle();
    expect(repository.lookups,['CSQU3054383',state.number2]);
    expect(repository.writes,1);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
