import 'package:excel/excel.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pointage_container/data/freepool_export.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

void main() {
  test('missing categories use known lengths in EVP and retain all containers without a non-classified column',(){
    final report=FreepoolExport(SupabaseClient('https://example.supabase.co','publishable-test-key'));
    final codes=['22G1','45G1','55G1','L5G1','45R1','22ZZ','????'];
    final rows=[for(final code in codes)<String,dynamic>{
      'container_number':'FALLBACK-$code','armateur_id':'MSC','iso_code':code,
      'arrived_at':'2026-12-11T08:00:00Z',
    }];
    expect(rows.map(FreepoolExport.knownEvp),[1,2,2,2,2,1,null]);
    expect(rows.map(FreepoolExport.category),['20 DV','40 DV HC','40 DV HC','40 DV HC','FRIGO 40','UNCLASSIFIED','UNCLASSIFIED']);
    final book=Excel.decodeBytes(report.workbook(rows,DateTime(2026,12,11),operatorId:'MSC'));
    expect(book['RECAP'].maxColumns,12);
    expect(book['RECAP'].cell(CellIndex.indexByString('K4')).value.toString(),'7');
    expect(book['RECAP'].cell(CellIndex.indexByString('L4')).value.toString(),'10');
    expect(book['AUTRES CONTENEURS'].maxRows,3);
    expect(book['RECAP'].cell(CellIndex.indexByString('A5')).value.toString(),contains('1 conteneur(s)'));
    expect(book.tables.keys,isNot(contains('NON CLASSES')));
    expect(FreepoolExport.knownEvp({...rows.first,'evp':0}),isNull);
  });
  test('a new ISO uses its registered type in the manual workbook',(){
    final report=FreepoolExport(SupabaseClient('https://example.supabase.co','publishable-test-key'));
    final book=Excel.decodeBytes(report.workbook([{'container_number':'FIXTURE-H1','armateur_id':'MSC','iso_code':'45H1',
      'type_code':'RE','category':'FRIGO 40','size_feet':40,'evp':2,'arrived_at':'2026-11-30T08:00:00Z'}],DateTime(2026,11,30),operatorId:'MSC'));
    expect(book['FRIGO 40'].cell(CellIndex.indexByString('D2')).value.toString(),'RE');
  });
  test('manual OPS workbook displays45 formats as40 and22K2 asTK with correct total EVP',(){
    final report=FreepoolExport(SupabaseClient('https://example.supabase.co','publishable-test-key'));
    final rows=[for(final code in ['55G1','L5G1','22K2'])<String,dynamic>{
      'container_number':'FIXTURE-$code','armateur_id':'MSC','iso_code':code,
      'category':code=='22K2'?'OT&FL&HP&CT':'40 DV HC','size_feet':code=='22K2'?20:40,
      'evp':code=='22K2'?1:2,'arrived_at':'2026-11-27T08:00:00Z'}];
    final book=Excel.decodeBytes(report.workbook(rows,DateTime(2026,11,27),operatorId:'MSC'));
    expect(book['40 DV HC'].cell(CellIndex.indexByString('E2')).value.toString(),'40');
    expect(book['OT&FL&HP&CT20_40_45&PW20_40_45'].cell(CellIndex.indexByString('D2')).value.toString(),'TK');
    expect(book['RECAP'].cell(CellIndex.indexByString('L4')).value.toString(),'5');
  });
  test(
    'client template lists stock by type with arrival date/time and horizontal EVP recap',
    () {
      final report = FreepoolExport(
        SupabaseClient('https://example.supabase.co', 'publishable-test-key'),
      );
      final rows = <Map<String, dynamic>>[
        {
          'container_number': 'CSQU3054383',
          'client_id': 'CLIENT-A',
          'armateur_id': 'MAE',
          'iso_code': '22G1',
          'category': '20 DV',
          'arrived_at': '2026-10-19T09:00:00Z',
          'departed_at': null,
          'evp': 1,
          'position': 'A-01',
        },
        {
          'container_number': 'ABCU1234560',
          'client_id': 'CLIENT-A',
          'armateur_id': 'MAE',
          'iso_code': '45G1',
          'category': '40 DV HC',
          'arrived_at': '2026-10-19T11:00:00Z',
          'departed_at': null,
          'evp': 2,
          'position': 'B-03',
        },
      ];
      expect(report.summary(rows)['20 DV'], 1);
      expect(report.summary(rows)['40 DV HC'], 2);
      final bytes = report.workbook(
        rows,
        DateTime(2026, 10, 19),
        operatorId: 'MAE',
      );
      expect(bytes, isNotEmpty);
      final book = Excel.decodeBytes(bytes);
      expect(book.tables.length, 8);
      expect(book['20 DV'].maxRows, 2);
      expect(book['40 DV HC'].maxRows, 2);
      final recap = book['RECAP'];
      expect(
        recap
            .cell(CellIndex.indexByColumnRow(columnIndex: 1, rowIndex: 1))
            .value
            ?.toString(),
        'MAE',
      );
      expect(
        num.parse(
          recap
              .cell(CellIndex.indexByColumnRow(columnIndex: 11, rowIndex: 3))
              .value
              .toString(),
        ),
        3,
      );
      expect(book['20 DV'].maxColumns, 8);
      expect(
        book['20 DV'].cell(CellIndex.indexByString('G2')).value.toString(),
        '2026-10-19',
      );
      expect(
        book['40 DV HC'].cell(CellIndex.indexByString('F2')).value.toString(),
        '9.6',
      );
    },
  );
}
