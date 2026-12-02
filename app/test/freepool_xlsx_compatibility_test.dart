import 'dart:convert';
import 'dart:io';

import 'package:archive/archive.dart';
import 'package:excel/excel.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pointage_container/data/freepool_export.dart';
import 'package:pointage_container/data/pointage_repository.dart';
import 'package:xml/xml.dart';

Map<String, dynamic> container(int index, {bool unknown = false}) => {
  'container_number': 'FIXTURE$index',
  'armateur_id': 'MSC',
  'iso_code': unknown
      ? '22ZZ'
      : index == 0
      ? '22G1'
      : '45G1',
  'category': unknown
      ? null
      : index == 0
      ? '20 DV'
      : '40 DV HC',
  'size_feet': unknown
      ? null
      : index == 0
      ? 20
      : 40,
  'evp': unknown
      ? null
      : index == 0
      ? 1
      : 2,
  'arrived_at': '2026-11-24T08:00:00Z',
  'departed_at': null,
  'position': 'A & B <test>',
};

void validatePackage(List<int> bytes) {
  final archive = ZipDecoder().decodeBytes(bytes, verify: true);
  final documents = <String, XmlDocument>{};
  for (final part in archive.files.where(
    (file) => file.name.endsWith('.xml') || file.name.endsWith('.rels'),
  )) {
    documents[part.name] = XmlDocument.parse(
      utf8.decode(part.content as List<int>),
    );
  }
  final styles = documents['xl/styles.xml']!;
  final styleCount = styles
      .findAllElements('cellXfs')
      .single
      .findElements('xf')
      .length;
  final stringCount = documents['xl/sharedStrings.xml']!
      .findAllElements('si')
      .length;
  for (final entry in documents.entries.where(
    (entry) => entry.key.startsWith('xl/worksheets/'),
  )) {
    const sequence = [
      'dimension',
      'sheetViews',
      'sheetFormatPr',
      'cols',
      'sheetData',
      'mergeCells',
      'pageMargins',
    ];
    var previous = -1;
    for (final child in entry.value.rootElement.childElements) {
      final position = sequence.indexOf(child.name.local);
      if (position < 0) continue;
      expect(
        position,
        greaterThanOrEqualTo(previous),
        reason: '${entry.key}: invalid worksheet order at ${child.name}',
      );
      previous = position;
    }
    for (final format in entry.value.findAllElements('sheetFormatPr')) {
      // Required by SpreadsheetML, even when only the column width is set.
      final height = double.tryParse(
        format.getAttribute('defaultRowHeight') ?? '',
      );
      expect(
        height,
        isNotNull,
        reason: '${entry.key}: missing defaultRowHeight',
      );
      expect(height, greaterThan(0));
    }
    for (final cell in entry.value.findAllElements('c')) {
      final style = int.tryParse(cell.getAttribute('s') ?? '0');
      expect(style, inInclusiveRange(0, styleCount - 1));
      if (cell.getAttribute('t') == 's') {
        expect(
          int.tryParse(cell.findElements('v').single.innerText),
          inInclusiveRange(0, stringCount - 1),
        );
      }
    }
  }
}

void main() {
  final fixtures = <String, List<Map<String, dynamic>>>{
    'four-containers-seven-evp': List.generate(4, (index) => container(index)),
    'empty-stock': [],
    'unknown-equipment': [container(0, unknown: true)],
  };
  for (final fixture in fixtures.entries) {
    test('Excel compatible XLSX package: ${fixture.key}', () {
      final report = FreepoolExport.repository(PointageRepository.detached());
      final bytes = report.workbook(
        fixture.value,
        DateTime(2026, 11, 24),
        operatorId: 'MSC',
        operatorNames: {'MSC': 'MSC & MAROC'},
      );
      const output = String.fromEnvironment('FREEPOOL_FIXTURE_DIR');
      if (output.isNotEmpty) {
        File('$output/${fixture.key}.xlsx').writeAsBytesSync(bytes);
      }
      validatePackage(bytes);
      final decoded = Excel.decodeBytes(bytes);
      expect(decoded.getDefaultSheet(), '20 DV');
      if (fixture.value.length == 4) {
        expect(
          num.parse(
            decoded['RECAP']
                .cell(CellIndex.indexByColumnRow(columnIndex: 11, rowIndex: 3))
                .value
                .toString(),
          ),
          7,
        );
      }
    });
  }
}
