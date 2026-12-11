import 'package:excel/excel.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pointage_container/data/freepool_export.dart';
import 'package:pointage_container/data/pointage_repository.dart';
import 'package:pointage_container/ui/pointage_screens.dart';

Map<String, dynamic> row(
  String carrier,
  String number, {
  String? category = '20 DV',
  num? evp = 1,
}) => {
  'container_number': number,
  'client_id': 'client-fixture',
  'armateur_id': carrier,
  'iso_code': '22G1',
  'category': category,
  'arrived_at': '2026-11-24T08:00:00Z',
  'departed_at': null,
  'evp': evp,
};
String cell(Sheet sheet, int r, int c) =>
    sheet
        .cell(CellIndex.indexByColumnRow(columnIndex: c, rowIndex: r))
        .value
        ?.toString() ??
    '';

class FreepoolFixture extends PointageRepository {
  FreepoolFixture() : super.detached();
  @override
  bool get usesSql => true;
  final rows = [
    row('MSC', 'MSCU0000001'),
    row('MSC', 'MSCU0000002', category: '40 DV HC', evp: 2),
    row('MAE', 'MAEU0000001'),
  ];
  @override
  Future<List<OperatorRecord>> operators() async => [
    const OperatorRecord('MAE', 'Maersk', 'MAEU'),
    const OperatorRecord('MSC', 'MSC MAROC', 'MSCM'),
    const OperatorRecord('ZIMAG', 'ZIMAG', 'ZIM'),
  ];
  @override
  Future<dynamic> read(
    String operation, [
    Map<String, dynamic> p = const {},
  ]) async {
    expect(operation, 'freepool');
    return rows;
  }
}

Future<void> chooseOperator(
  WidgetTester tester,
  String code,
  String label,
) async {
  final input = find
      .descendant(
        of: find.byKey(const ValueKey('freepool-operator-filter')),
        matching: find.byType(TextField),
      )
      .first;
  await tester.ensureVisible(input);
  await tester.tap(input);
  await tester.enterText(input, code);
  await tester.pumpAndSettle();
  await tester.tap(find.widgetWithText(MenuItemButton, label).last);
  await tester.pumpAndSettle();
}

void main() {
  test('Freepool export requires a single explicit carrier', () {
    final report = FreepoolExport.repository(FreepoolFixture());
    expect(
      () => report.workbook([], DateTime(2026, 11, 24), operatorId: '  '),
      throwsArgumentError,
    );
  });
  test(
    'manual Freepool follows client workbook with horizontal recap and separate 20/40 tabs',
    () {
      final report = FreepoolExport.repository(FreepoolFixture());
      final rows = [
        row('MSC', 'MSCU1'),
        row('MSC', 'MSCU2'),
        {
          ...row('MSC', 'MSCU3', category: '40 DV HC', evp: 2),
          'iso_code': '45G1',
          'size_feet': 40,
        },
        {
          ...row('MSC', 'MSCU4', category: '40 DV HC', evp: 2),
          'iso_code': '45G1',
          'size_feet': 40,
        },
      ];
      final book = Excel.decodeBytes(
        report.workbook(rows, DateTime(2026, 11, 24), operatorId: 'MSC'),
      );
      expect(book.getDefaultSheet(), '20 DV');
      expect(num.parse(cell(book['RECAP'], 3, 11)), 6);
      expect(num.parse(cell(book['RECAP'], 3, 10)), 4);
      expect(num.parse(cell(book['RECAP'], 3, 0)), 2);
      expect(num.parse(cell(book['RECAP'], 3, 2)), 2);
      expect(book['40 DV HC'].maxRows, 3);
      expect(book['20 DV'].maxRows, 3);
      expect(cell(book['RECAP'], 5, 0), contains('40 pieds : 2'));
      expect(book['20 DV'].getColumnWidth(6), greaterThanOrEqualTo(30));
    },
  );
  test(
    'manual Excel counts a known length without category and removes the unclassified column',
    () {
      final report = FreepoolExport.repository(FreepoolFixture());
      final rows = [
        row('MSC', 'KNOWN', evp: 1.25),
        {
          ...row('MSC', 'UNKNOWN', category: null, evp: null),
          'iso_code': '22ZZ',
        },
      ];
      final book = Excel.decodeBytes(
        report.workbook(rows, DateTime(2026, 11, 24), operatorId: 'MSC'),
      );
      expect(cell(book['RECAP'], 5, 0), contains('20 pieds : 1.25 / 1'));
      expect(num.parse(cell(book['RECAP'], 3, 11)), 2.25);
      expect(cell(book['RECAP'], 4, 0), isEmpty);
      expect(cell(book['RECAP'], 2, 11), 'EVP');
      expect(book['RECAP'].maxColumns,12);
      expect(book.tables.keys,isNot(contains('NON CLASSES')));
      expect(book['AUTRES CONTENEURS'].maxRows, 2);
      expect(FreepoolExport.missingEvp(rows), 0);
    },
  );
  testWidgets(
    'unclassified stock is counted but cannot be mistaken for a complete zero EVP total',
    (tester) async {
      final repo = FreepoolFixture();
      repo.rows
        ..clear()
        ..addAll(
          List.generate(
            4,
            (index) => {...row('MSC', 'UNKNOWN$index', category: null, evp: null),'iso_code':'????'},
          ),
        );
      await tester.pumpWidget(
        MaterialApp(home: FreepoolScreen(repository: repo)),
      );
      await tester.pumpAndSettle();
      await chooseOperator(tester, 'MSC', 'MSC · MSC MAROC');
      expect(find.text('4 conteneurs'), findsOneWidget);
      expect(find.textContaining('4 conteneur(s) à vérifier'), findsOneWidget);
      expect(find.text('Total EVP : 0.00'), findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
  test(
    'each carrier gets a separate workbook with only its containers and totals',
    () {
      final repo = FreepoolFixture(),
          report = FreepoolExport.repository(FreepoolFixture());
      final groups = report.byOperator(repo.rows);
      expect(groups.keys, ['MAE', 'MSC']);
      expect(report.summary(groups['MSC']!)['40 DV HC'], 2);
      for (final carrier in ['MSC', 'MAE']) {
        final book = Excel.decodeBytes(
          report.workbook(
            repo.rows,
            DateTime(2026, 11, 24),
            operatorId: carrier,
          ),
        );
        final other = carrier == 'MSC' ? 'MAE' : 'MSC';
        expect(book.tables.keys, containsAll(['20 DV', '40 DV HC', 'RECAP']));
        expect(cell(book['RECAP'], 1, 1), carrier);
        expect(num.parse(cell(book['RECAP'], 3, 11)), carrier == 'MSC' ? 3 : 1);
        for (final sheet in book.tables.values) {
          final values = sheet.rows
              .expand((row) => row)
              .whereType<Data>()
              .map((data) => data.value?.toString())
              .toList();
          for (final foreign in repo.rows.where(
            (row) => row['armateur_id'] == other,
          )) {
            expect(values, isNot(contains(foreign['container_number'])));
          }
        }
      }
    },
  );
  test(
    'selected carrier filters every sheet, not just the visible summary',
    () {
      final repo = FreepoolFixture(),
          report = FreepoolExport.repository(FreepoolFixture());
      final book = Excel.decodeBytes(
        report.workbook(
          repo.rows,
          DateTime(2026, 11, 24),
          operatorId: 'MSC',
          operatorNames: {'MSC': 'MSC MAROC'},
        ),
      );
      expect(book['20 DV'].maxRows, 2);
      expect(book['40 DV HC'].maxRows, 2);
      expect(cell(book['RECAP'], 6, 0), contains('MSC MAROC'));
      for (final name in ['20 DV', '40 DV HC']) {
        expect(cell(book[name], 1, 1), 'MSC');
      }
    },
  );
  test('empty carrier remains identifiable in the exported report', () {
    final report = FreepoolExport.repository(FreepoolFixture());
    final book = Excel.decodeBytes(
      report.workbook([], DateTime(2026, 11, 24), operatorId: 'ZIMAG'),
    );
    expect(book['20 DV'].maxRows, 1);
    expect(cell(book['RECAP'], 1, 1), 'ZIMAG');
    expect(num.parse(cell(book['RECAP'], 3, 11)), 0);
    expect(num.parse(cell(book['RECAP'], 3, 10)), 0);
  });
  test(
    'unclassified rows are retained and arbitrary carrier codes never create invalid sheet names',
    () {
      final report = FreepoolExport.repository(FreepoolFixture());
      final prefix = 'CARRIER_WITH_A_VERY_LONG_IDENTIFIER_';
      final rows = [
        {...row('${prefix}ONE', 'fixture1', category: 'unknown', evp: null),'iso_code':'22ZZ'},
        row('${prefix}TWO', 'fixture2'),
        row('A/B', 'fixture3'),
        row('A:B', 'fixture4'),
      ];
      for (final selected in rows) {
        final book = Excel.decodeBytes(
          report.workbook(
            rows,
            DateTime(2026, 11, 24),
            operatorId: selected['armateur_id'] as String,
          ),
        );
        expect(
          book.tables.keys.every(
            (name) =>
                name.length <= 31 && !RegExp(r'[\\/:?*\[\]]').hasMatch(name),
          ),
          isTrue,
        );
        expect(num.parse(cell(book['RECAP'], 3, 10)), 1);
        expect(cell(book['RECAP'], 1, 1), selected['armateur_id']);
        if (selected == rows.first) expect(book['AUTRES CONTENEURS'].maxRows, 2);
      }
      expect(report.summary([rows.first])['UNCLASSIFIED'], 1);
    },
  );
  testWidgets(
    'freepool requires a carrier and invalidates the old choice when its search text is edited',
    (tester) async {
      tester.view.physicalSize = const Size(1400, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(home: FreepoolScreen(repository: FreepoolFixture())),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('freepool-operator-MSC')), findsNothing);
      expect(find.byKey(const ValueKey('freepool-operator-MAE')), findsNothing);
      expect(
        tester
            .widget<FilledButton>(find.byKey(const ValueKey('freepool-export')))
            .onPressed,
        isNull,
      );
      expect(find.text('Tous les armateurs'), findsNothing);
      await chooseOperator(tester, 'MSC', 'MSC · MSC MAROC');
      expect(
        find.byKey(const ValueKey('freepool-operator-MSC')),
        findsOneWidget,
      );
      expect(find.byKey(const ValueKey('freepool-operator-MAE')), findsNothing);
      expect(find.text('2 conteneurs'), findsOneWidget);
      expect(find.text('Exporter XLSX · MSC'), findsOneWidget);
      final input = find
          .descendant(
            of: find.byKey(const ValueKey('freepool-operator-filter')),
            matching: find.byType(TextField),
          )
          .first;
      await tester.ensureVisible(input);
      await tester.tap(input);
      await tester.enterText(input, 'MAE');
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<FilledButton>(find.byKey(const ValueKey('freepool-export')))
            .onPressed,
        isNull,
      );
      await tester.tap(
        find.widgetWithText(MenuItemButton, 'MAE · Maersk').last,
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('freepool-operator-MSC')), findsNothing);
      expect(
        find.byKey(const ValueKey('freepool-operator-MAE')),
        findsOneWidget,
      );
      expect(find.text('1 conteneurs'), findsOneWidget);
      expect(find.text('Exporter XLSX · MAE'), findsOneWidget);
    },
  );
}
