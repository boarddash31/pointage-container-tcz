import 'package:flutter/material.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pointage_container/data/pointage_repository.dart';
import 'package:pointage_container/domain/transport_order.dart';
import 'package:pointage_container/ui/transport_orders_screen.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

TransportOrderItem article(
  String id,
  String arm, {
  String order = 'order-a',
  String ref = 'EDO-A',
  String direction = 'LIVRAISON',
  int used = 1,
  int quantity = 1,
  int version = 3,
  bool canEditDeadline = false,
  String? validUntil,
}) => TransportOrderItem(
  id: id,
  orderId: order,
  version: version,
  reference: ref,
  kind: direction == 'LIVRAISON' ? 'EDO' : 'ERO',
  direction: direction,
  armateur: arm,
  iso: '22G1',
  quantity: quantity,
  reserved: used,
  completed: 0,
  remaining: quantity - used,
  active: true,
  everUsed: used,
  canEditDeadline:canEditDeadline,
  validUntil:validUntil,
);

class OrderFixture extends PointageRepository {
  OrderFixture()
    : super(
        SupabaseClient(
          'https://example.supabase.co',
          'test',
          authOptions: const AuthClientOptions(autoRefreshToken: false),
        ),
      );
  List<TransportOrderItem> rows = [
    article('item-a', 'MAE'),
    article('item-b', 'MSC', used: 0),
    article(
      'item-c',
      'MAE',
      order: 'order-b',
      ref: 'ERO-B',
      direction: 'RESTITUTION',
      used: 0,
    ),
  ];
  List<Map<String, dynamic>>? savedItems;
  String? savedKind, savedDirection, updatedOrder, increasedItem;
  int? expectedVersion, increment;
  String? savedUntil;
  bool stale = false;
  @override
  Future<List<OperatorRecord>> operators() async => [
    const OperatorRecord('MAE', 'Maersk', 'MAEU'),
    const OperatorRecord('MSC', 'MSC', 'MSCU'),
  ];
  @override
  Future<List<TransportOrderItem>> transportOrderItems() async => rows;
  @override
  Future<String> createTransportOrder({
    required String kind,
    required String direction,
    required String reference,
    required String armateur,
    required List<Map<String, dynamic>> items,
    String? validUntil,
  }) async {
    savedKind = kind;
    savedUntil=validUntil;
    savedDirection = direction;
    savedItems = items;
    return 'saved';
  }

  @override
  Future<int> updateTransportOrder({
    required String orderId,
    required int expectedVersion,
    required List<Map<String, dynamic>> items,
    String? validUntil,
  }) async {
    if (stale) {
      throw const PostgrestException(message: 'conflict', code: '40001');
    }
    updatedOrder = orderId;
    savedUntil=validUntil;
    this.expectedVersion = expectedVersion;
    savedItems = items;
    return expectedVersion + 1;
  }

  @override
  Future<int> increaseTransportOrderQuantity({
    required String itemId,
    required int quantity,
  }) async {
    increasedItem = itemId;
    increment = quantity;
    return 1 + quantity;
  }
  @override
  Future<int> updateTransportOrderDeadline({required String orderId,required int expectedVersion,required String validUntil})async{
    if(stale)throw StateError('Ordre modifié par un autre utilisateur. Actualisez.');
    updatedOrder=orderId;this.expectedVersion=expectedVersion;savedUntil=validUntil;return expectedVersion+1;
  }
}

Future<void> press(WidgetTester tester, String label) async {
  if(label.startsWith('Créer l’')||label=='Enregistrer les modifications'){
    final state=tester.state(find.byType(CreateTransportOrderScreen)) as dynamic;
    if(state.validUntil==null){state.setState((){state.validUntil=DateTime(2099,12,31);state.untilText.text='31/12/2099';});await tester.pump();}
  }
  final button = find.text(label);
  if (button.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      button,
      250,
      scrollable: find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first,
    );
  }
  await tester.ensureVisible(button);
  await tester.pumpAndSettle();
  await tester.tap(button);
  await tester.pumpAndSettle();
}
Future<void> chooseIso(WidgetTester tester,int index,String code)async{
  final field=find.descendant(of:find.byKey(ValueKey('order-iso-$index')),matching:find.byType(TextField));
  await tester.ensureVisible(field);await tester.pumpAndSettle();await tester.tap(field);
  await tester.enterText(field,code);await tester.pumpAndSettle();
  await tester.tap(find.widgetWithText(MenuItemButton,code).last);await tester.pumpAndSettle();
}

void main() {
  for(final direction in ['RESTITUTION','LIVRAISON']){
    testWidgets('deadline-only edit preserves used articles and displays the $direction label',(tester)async{
      final kind=direction=='RESTITUTION'?'ERO':'EDO';
      final repo=OrderFixture()..rows=[article('a','MSC',direction:direction,quantity:5,used:1,canEditDeadline:true)];
      await tester.pumpWidget(MaterialApp(home:TransportOrdersScreen(repository:repo,direction:direction)));await tester.pumpAndSettle();
      await tester.tap(find.text('Modifier la date · $kind'));await tester.pumpAndSettle();
      expect(find.text(direction=='RESTITUTION'?'Date de restitution limite':'Date d’enlèvement'),findsOneWidget);
      await tester.tap(find.text('OK'));await tester.pumpAndSettle();
      await tester.tap(find.text('Enregistrer'));await tester.pumpAndSettle();
      expect(repo.updatedOrder,'order-a');expect(repo.expectedVersion,3);expect(repo.savedUntil,matches(RegExp(r'^\d{4}-\d\d-\d\d$')));
      expect(repo.savedItems,isNull);expect(repo.rows.single.quantity,5);expect(repo.rows.single.reserved,1);
    });
  }
  testWidgets('deadline-only action is hidden without the server permission',(tester)async{
    final repo=OrderFixture()..rows=[article('a','MSC',canEditDeadline:false)];
    await tester.pumpWidget(MaterialApp(home:TransportOrdersScreen(repository:repo,direction:'LIVRAISON')));await tester.pumpAndSettle();
    expect(find.textContaining('Modifier la date'),findsNothing);
  });
  testWidgets('deadline is required and selecting its date persists it on the order',(tester)async{
    final repo=OrderFixture()..rows=[];
    await tester.pumpWidget(MaterialApp(home:CreateTransportOrderScreen(repository:repo,direction:'RESTITUTION')));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField,'Référence *'),'ERO-DATE');
    await tester.tap(find.byKey(const ValueKey('order-carrier')));await tester.pumpAndSettle();
    await tester.tap(find.text('MSC · MSC').last);await tester.pumpAndSettle();
    await chooseIso(tester,0,'22G1');
    final save=find.text('Créer l’ERO');await tester.ensureVisible(save);await tester.tap(save);await tester.pumpAndSettle();
    expect(repo.savedItems,isNull);
    final state=tester.state(find.byType(CreateTransportOrderScreen)) as dynamic;
    expect(state.validUntil,isNull);
    final date=find.byKey(const ValueKey('order-valid-until'));
    await tester.ensureVisible(date);await tester.pumpAndSettle();await tester.tap(date);await tester.pumpAndSettle();
    expect(find.byType(DatePickerDialog),findsOneWidget);
    await tester.tap(find.text('OK'));await tester.pumpAndSettle();
    await press(tester,'Créer l’ERO');
    expect(repo.savedUntil,matches(RegExp(r'^\d{4}-\d\d-\d\d$')));
    expect(repo.savedItems!.single['armateur_id'],'MSC');
  });
  testWidgets('typing a new recognized ISO registers it through the order form',(tester)async{
    final repo=OrderFixture()..rows=[];
    await tester.pumpWidget(MaterialApp(home:CreateTransportOrderScreen(repository:repo,direction:'LIVRAISON')));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField,'Référence *'),'EDO-ISO');
    await tester.tap(find.byKey(const ValueKey('order-carrier')));await tester.pumpAndSettle();
    await tester.tap(find.text('MSC · MSC').last);await tester.pumpAndSettle();
    final iso=find.descendant(of:find.byKey(const ValueKey('order-iso-0')),matching:find.byType(TextField));
    await tester.ensureVisible(iso);await tester.pumpAndSettle();await tester.enterText(iso,'45H1');
    await press(tester,'Créer l’EDO');
    expect(repo.savedItems!.single['iso_code'],'45H1');
  });
  for (final scenario in [
    ('RESTITUTION', 'ERO', 'ERO · Restitution'),
    ('LIVRAISON', 'EDO', 'EDO · Livraison'),
  ]) {
    testWidgets(
      '${scenario.$2} list and creation use only their delivery or restitution label',
      (tester) async {
        final repo = OrderFixture()..rows = [];
        await tester.pumpWidget(
          MaterialApp(
            home: TransportOrdersScreen(
              repository: repo,
              direction: scenario.$1,
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(
          find.text(
            '${scenario.$2} · ${scenario.$1 == 'LIVRAISON' ? 'Livraison' : 'Restitution'}',
          ),
          findsOneWidget,
        );
        expect(
          find.text('Aucun ${scenario.$2}. Créez un ${scenario.$2}.'),
          findsOneWidget,
        );
        expect(find.textContaining('un EDO ou un ERO'), findsNothing);
        await tester.tap(find.text('Créer un ${scenario.$2}'));
        await tester.pumpAndSettle();
        expect(
          find.widgetWithText(AppBar, 'Créer un ${scenario.$2}'),
          findsOneWidget,
        );
        expect(find.text('Créer EDO / ERO'), findsNothing);
        await tester.pumpWidget(const SizedBox.shrink());
      },
    );
    testWidgets(
      '${scenario.$1} fixes and disables ${scenario.$2}, including on hover',
      (tester) async {
        final repo = OrderFixture();
        await tester.pumpWidget(
          MaterialApp(
            home: CreateTransportOrderScreen(
              repository: repo,
              direction: scenario.$1,
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.textContaining('Booking'), findsNothing);
        expect(find.text('BOOKING'), findsNothing);
        final typeInput = find.descendant(
          of: find.byKey(const ValueKey('order-type')),
          matching: find.byType(TextField),
        );
        expect(tester.widget<TextField>(typeInput).enabled, false);
        expect(
          tester.widget<TextField>(typeInput).controller!.text,
          scenario.$3,
        );
        expect(
          find.widgetWithText(MenuItemButton, 'EDO · Livraison'),
          findsNothing,
        );
        final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
        await mouse.addPointer(location: Offset.zero);
        await mouse.moveTo(
          tester.getCenter(find.byKey(const ValueKey('order-type'))),
        );
        await tester.pumpAndSettle();
        expect(
          find.widgetWithText(MenuItemButton, 'EDO · Livraison'),
          findsNothing,
        );
        expect(
          find.widgetWithText(MenuItemButton, 'ERO · Restitution'),
          findsNothing,
        );
        await mouse.removePointer();
        await tester.pumpAndSettle();
        await tester.enterText(
          find.widgetWithText(TextFormField, 'Référence *'),
          '${scenario.$2}-NEW',
        );
        await tester.tap(
          find.widgetWithText(DropdownMenuFormField<String>, 'Armateur *'),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('MAE · Maersk').last);
        await tester.pumpAndSettle();
        await chooseIso(tester,0,'22G1');
        await press(tester, 'Créer l’${scenario.$2}');
        expect(repo.savedKind, scenario.$2);
        expect(repo.savedDirection, scenario.$1);
      },
    );
  }
  testWidgets(
    'typing filters carriers case insensitively and Enter selects the match',
    (tester) async {
      final repo = OrderFixture();
      await tester.pumpWidget(
        MaterialApp(
          home: CreateTransportOrderScreen(
            repository: repo,
            direction: 'RESTITUTION',
          ),
        ),
      );
      await tester.pumpAndSettle();
      final input = find.descendant(
        of: find.widgetWithText(DropdownMenuFormField<String>, 'Armateur *'),
        matching: find.byType(TextField),
      );
      await tester.enterText(input, 'm');
      await tester.pumpAndSettle();
      expect(
        find.widgetWithText(MenuItemButton, 'MAE · Maersk'),
        findsOneWidget,
      );
      expect(find.widgetWithText(MenuItemButton, 'MSC · MSC'), findsOneWidget);
      await tester.enterText(input, 'maers');
      await tester.pumpAndSettle();
      expect(
        find.widgetWithText(MenuItemButton, 'MAE · Maersk'),
        findsOneWidget,
      );
      expect(find.widgetWithText(MenuItemButton, 'MSC · MSC'), findsNothing);
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await tester.pumpAndSettle();
      expect(tester.widget<TextField>(input).controller!.text, 'MAE · Maersk');
      await tester.enterText(
        find.widgetWithText(TextFormField, 'Référence *'),
        'ERO-SEARCH',
      );
      await chooseIso(tester,0,'22G1');
      await press(tester, 'Créer l’ERO');
      expect(repo.savedKind, 'ERO');
      expect(repo.savedDirection, 'RESTITUTION');
      expect(repo.savedItems!.first['armateur_id'], 'MAE');
    },
  );
  testWidgets(
    'a newly typed carrier is saved explicitly instead of the previous selection',
    (tester) async {
      final repo = OrderFixture();
      await tester.pumpWidget(
        MaterialApp(
          home: CreateTransportOrderScreen(
            repository: repo,
            direction: 'LIVRAISON',
            order: TransportOrder([repo.rows[1]]),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final input = find.descendant(
        of: find.widgetWithText(DropdownMenuFormField<String>, 'Armateur *'),
        matching: find.byType(TextField),
      );
      await tester.enterText(input, 'unknown');
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextFormField, 'Référence *'));
      await tester.pumpAndSettle();
      await press(tester, 'Enregistrer les modifications');
      expect(repo.savedItems!.single['armateur_id'], 'UNKNOWN');
    },
  );
  testWidgets(
    'one header groups carriers; quantity can only change through Modifier',
    (tester) async {
      final repo = OrderFixture();
      await tester.pumpWidget(
        MaterialApp(
          home: TransportOrdersScreen(repository: repo, direction: 'LIVRAISON'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('EDO EDO-A'), findsOneWidget);
      expect(find.text('ERO ERO-B'), findsNothing);
      expect(find.text('MAE · ISO 22G1'), findsOneWidget);
      expect(find.text('MSC · ISO 22G1'), findsOneWidget);
      final select = tester
          .widgetList<IconButton>(
            find.byWidgetPredicate(
              (w) => w is IconButton && w.tooltip == 'Sélectionner cet article',
            ),
          )
          .toList();
      expect(select.first.onPressed, isNull);
      expect(select.last.onPressed, isNotNull);
      expect(find.byTooltip('Ajouter de la quantité'), findsNothing);
      await tester.tap(find.text('Modifier').first);
      await tester.pumpAndSettle();
      await tester.enterText(
        find.widgetWithText(TextFormField, 'Quantité totale *').first,
        '6',
      );
      await press(tester, 'Enregistrer les modifications');
      expect(repo.updatedOrder, 'order-a');
      expect(repo.expectedVersion, 3);
      expect(repo.savedItems!.first['quantity'], 6);
      expect(repo.increasedItem, isNull);
    },
  );
  testWidgets('one ERO shares a single carrier across distinct ISO articles',(tester)async{
    final repo=OrderFixture();
    await tester.pumpWidget(MaterialApp(home:CreateTransportOrderScreen(repository:repo,direction:'RESTITUTION')));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextFormField,'Référence *'),'ERO-NEW');
    await tester.tap(find.byKey(const ValueKey('order-carrier')));await tester.pumpAndSettle();
    await tester.tap(find.text('MAE · Maersk').last);await tester.pumpAndSettle();
    await chooseIso(tester,0,'22G1');
    await tester.enterText(find.widgetWithText(TextFormField,'Quantité totale *').first,'3');
    await press(tester,'Ajouter un article');await chooseIso(tester,1,'45G1');
    await tester.enterText(find.widgetWithText(TextFormField,'Quantité totale *').last,'4');
    final state=tester.state(find.byType(CreateTransportOrderScreen)) as dynamic;
    expect((state.rows as List).map((dynamic row)=>row.armateur).toSet(),{'MAE'});
    await press(tester,'Créer l’ERO');
    expect(repo.savedKind,'ERO');expect(repo.savedItems,[
      {'iso_code':'22G1','armateur_id':'MAE','quantity':3},
      {'iso_code':'45G1','armateur_id':'MAE','quantity':4},
    ]);
  });
  testWidgets(
    'global duplicate across direction opens existing order instead of creating another',
    (tester) async {
      final repo = OrderFixture();
      await tester.pumpWidget(
        MaterialApp(
          home: CreateTransportOrderScreen(
            repository: repo,
            direction: 'RESTITUTION',
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.enterText(
        find.widgetWithText(TextFormField, 'Référence *'),
        ' edo-a ',
      );
      await tester.tap(
        find.widgetWithText(DropdownMenuFormField<String>, 'Armateur *'),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('MAE · Maersk').last);
      await tester.pumpAndSettle();
      await chooseIso(tester,0,'45G1');
      await press(tester, 'Créer l’ERO');
      expect(repo.savedItems, isNull);
      await press(tester, 'Ouvrir l’ordre existant');
      expect(find.text('Modifier EDO EDO-A'), findsOneWidget);
    },
  );
  testWidgets('editing keeps IDs and version and locks used identity', (
    tester,
  ) async {
    final repo = OrderFixture();
    await tester.pumpWidget(
      MaterialApp(
        home: CreateTransportOrderScreen(
          repository: repo,
          direction: 'LIVRAISON',
          order: TransportOrder(repo.rows.take(2).toList()),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      tester
          .widget<TextField>(
            find.descendant(
              of: find.widgetWithText(TextFormField, 'Référence *'),
              matching: find.byType(TextField),
            ),
          )
          .readOnly,
      true,
    );
    expect(tester.widget<TextField>(find.descendant(of:find.byKey(const ValueKey('order-iso-0')),matching:find.byType(TextField))).enabled,false);
    expect(find.byKey(const ValueKey('order-carrier')),findsNothing);
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Quantité totale *').first,
      '10',
    );
    await press(tester, 'Enregistrer les modifications');
    expect(repo.updatedOrder, 'order-a');
    expect(repo.expectedVersion, 3);
    expect(repo.savedItems!.first, {
      'id': 'item-a',
      'iso_code': '22G1',
      'armateur_id': 'MAE',
      'quantity': 10,
    });
    expect(repo.savedItems!.last['id'], 'item-b');
  });
  testWidgets('cannot reduce total below quantities already allocated', (
    tester,
  ) async {
    final repo = OrderFixture()
      ..rows = [article('item-a', 'MAE', quantity: 5, used: 3)];
    await tester.pumpWidget(
      MaterialApp(
        home: CreateTransportOrderScreen(
          repository: repo,
          direction: 'LIVRAISON',
          order: TransportOrder(repo.rows),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.enterText(
      find.widgetWithText(TextFormField, 'Quantité totale *'),
      '2',
    );
    await press(tester, 'Enregistrer les modifications');
    expect(find.text('De 3 à 1 000 000'), findsOneWidget);
    expect(repo.savedItems, isNull);
  });
  testWidgets('stale edit requires explicit refresh before another save', (
    tester,
  ) async {
    final repo = OrderFixture()..stale = true;
    await tester.pumpWidget(
      MaterialApp(
        home: CreateTransportOrderScreen(
          repository: repo,
          direction: 'LIVRAISON',
          order: TransportOrder([repo.rows.first]),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await press(tester, 'Enregistrer les modifications');
    expect(
      find.textContaining('Ordre modifié par un autre utilisateur'),
      findsOneWidget,
    );
    expect(repo.savedItems, isNull);
    repo.rows = [article('item-a', 'MAE', version: 4, quantity: 8)];
    repo.stale = false;
    await press(tester, 'Actualiser et remplacer le formulaire');
    expect(
      tester
          .widget<TextFormField>(
            find.widgetWithText(TextFormField, 'Quantité totale *'),
          )
          .controller!
          .text,
      '8',
    );
    await press(tester, 'Enregistrer les modifications');
    expect(repo.expectedVersion, 4);
  });
}
