part of 'freepool_export.dart';

List<int> _clientFreepoolWorkbook(
  List<Map<String, dynamic>> input,
  DateTime day, {
  required String operatorId,
  bool anyTime = false,
  Map<String, String> operatorNames = const {},
}) {
  operatorId = operatorId.trim();
  if (operatorId.isEmpty) {
    throw ArgumentError('Choisissez un armateur pour exporter son Freepool.');
  }
  final rows =
      input
          .where((row) => FreepoolExport.operatorCode(row) == operatorId)
          .toList()
        ..sort((a, b) {
          final date = DateTime.parse(
            a['arrived_at'] as String,
          ).compareTo(DateTime.parse(b['arrived_at'] as String));
          return date != 0
              ? date
              : '${a['container_number']}'.compareTo(
                  '${b['container_number']}',
                );
        });
  final book = Excel.createExcel();
  book.rename('Sheet1', FreepoolTemplate.categories.first);
  final border = Border(
    borderStyle: BorderStyle.Thin,
    borderColorHex: ExcelColor.black,
  );
  final body = CellStyle(
    fontFamily: 'Calibri',
    fontSize: 11,
    leftBorder: border,
    rightBorder: border,
    topBorder: border,
    bottomBorder: border,
    verticalAlign: VerticalAlign.Center,
  );
  final header = body.copyWith(
    boldVal: true,
    backgroundColorHexVal: ExcelColor.fromHexString('FFCCFFFF'),
    horizontalAlignVal: HorizontalAlign.Center,
    textWrappingVal: TextWrapping.WrapText,
  );
  final total = body.copyWith(
    boldVal: true,
    horizontalAlignVal: HorizontalAlign.Center,
  );
  void write(Sheet sheet, int r, int c, Object? value, [CellStyle? style]) {
    final cell = sheet.cell(
      CellIndex.indexByColumnRow(columnIndex: c, rowIndex: r),
    );
    cell.value = switch (value) {
      int v => IntCellValue(v),
      double v => DoubleCellValue(v),
      _ => TextCellValue(value?.toString() ?? ''),
    };
    if (style != null) cell.cellStyle = style;
  }

  final unknown = rows
      .where((row) => FreepoolExport.category(row) == 'UNCLASSIFIED')
      .toList();
  final categories = [
    ...FreepoolTemplate.categories,
    if (unknown.isNotEmpty) 'UNCLASSIFIED',
  ];
  for (final category in categories) {
    final name = category == 'OT&FL&HP&CT'
        ? FreepoolTemplate.specialSheet
        : category == 'UNCLASSIFIED'
        ? FreepoolTemplate.unknownSheet
        : category;
    final sheet = book[name];
    for (var c = 0; c < FreepoolTemplate.headers.length; c++) {
      write(sheet, 0, c, FreepoolTemplate.headers[c], header);
      // Explicit widths avoid the invalid sheetFormatPr emitted by excel 4.x defaults.
      sheet.setColumnWidth(c, FreepoolTemplate.widths[c].toDouble());
    }
    sheet.setRowHeight(0, 36);
    var index = 1;
    for (final row in rows.where(
      (row) => FreepoolExport.category(row) == category,
    )) {
      final iso = '${row['iso_code'] ?? ''}'.trim().toUpperCase();
      final validIso = RegExp(r'^[A-Z0-9]{4}$').hasMatch(iso);
      final timestamp = terminalTime(
        DateTime.parse(row['arrived_at'] as String),
      );
      final values = [
        row['container_number'],
        operatorId,
        iso,
        row['type_code'] ?? (validIso ? FreepoolTemplate.typeCodes[iso[2]] ?? '' : ''),
        FreepoolExport.sizeFeet(row) ??
            (validIso ? FreepoolTemplate.lengthCodes[iso[0]] : null) ??
            '',
        validIso ? FreepoolTemplate.heightCodes[iso[1]] ?? '' : '',
        timestamp.date,
        timestamp.time,
      ];
      for (var c = 0; c < values.length; c++) {
        write(sheet, index, c, values[c], body);
      }
      sheet.setRowHeight(index++, 18);
    }
  }
  final recap = book['RECAP'];
  final width = unknown.isEmpty ? 12 : 13;
  for (var c = 0; c < width; c++) {
    recap.setColumnWidth(
      c,
      c == 0
          ? 20
          : c == 11
          ? 17
          : 14,
    );
    write(recap, 2, c, '', header);
    write(recap, 3, c, '', total);
  }
  write(
    recap,
    0,
    0,
    FreepoolTemplate.title,
    CellStyle(
      bold: true,
      fontSize: 14,
      horizontalAlign: HorizontalAlign.Center,
    ),
  );
  write(recap, 1, 0, 'Client / armateur');
  write(recap, 1, 1, operatorId);
  write(recap, 1, 4, 'Date');
  write(
    recap,
    1,
    7,
    '${day.day.toString().padLeft(2, '0')}/${day.month.toString().padLeft(2, '0')}/${day.year}',
  );
  for (var i = 0; i < FreepoolTemplate.categories.length; i++) {
    final column = FreepoolTemplate.recapColumns[i];
    write(recap, 2, column, FreepoolTemplate.recapLabels[i], header);
    write(
      recap,
      3,
      column,
      rows
          .where(
            (row) =>
                FreepoolExport.category(row) == FreepoolTemplate.categories[i],
          )
          .length,
      total,
    );
  }
  final pending = FreepoolExport.missingEvp(rows);
  write(recap, 2, 10, 'Recap', header);
  write(recap, 3, 10, rows.length, total);
  write(recap, 2, 11, pending == 0 ? 'EVP' : 'EVP connus', header);
  write(
    recap,
    3,
    11,
    rows.fold<num>(0, (sum, row) => sum + (FreepoolExport.knownEvp(row) ?? 0)),
    total,
  );
  if (unknown.isNotEmpty) {
    write(recap, 2, 12, 'NON CLASSES', header);
    write(recap, 3, 12, unknown.length, total);
  }
  final note = CellStyle(
    fontFamily: 'Calibri',
    fontSize: 11,
    textWrapping: TextWrapping.WrapText,
  );
  if (pending > 0) {
    write(
      recap,
      4,
      0,
      '$pending conteneur(s) : ISO ou facteur EVP à vérifier ; total EVP incomplet.',
      note,
    );
  }
  final factors = [
    for (final size in [20, 40, 45])
      () {
        final values = rows
            .where((row) => FreepoolExport.sizeFeet(row) == size)
            .map(FreepoolExport.knownEvp)
            .whereType<num>()
            .toSet();
        return '$size pieds : ${values.isEmpty ? 'Non utilisé' : values.join(' / ')}';
      }(),
  ];
  write(
    recap,
    5,
    0,
    'Facteurs EVP utilisés : ${factors.join('; ')}. HT : notation pieds.pouces (8.6 = 8 pieds 6 pouces).',
    note,
  );
  write(
    recap,
    6,
    0,
    '${operatorNames[operatorId] ?? operatorId} · ${anyTime ? 'Présence au cours de la journée' : 'Stock en fin de journée'} · Heure du terminal (Maroc).',
    note,
  );
  for (final merge in FreepoolTemplate.recapMerges) {
    final range =
        merge.endsWith('L1') || merge.endsWith('L6') || merge.endsWith('L7')
        ? merge.replaceFirst('L', unknown.isEmpty ? 'L' : 'M')
        : merge;
    final cells = range.split(':');
    recap.merge(
      CellIndex.indexByString(cells[0]),
      CellIndex.indexByString(cells[1]),
    );
  }
  recap.merge(
    CellIndex.indexByString('A5'),
    CellIndex.indexByString(unknown.isEmpty ? 'L5' : 'M5'),
  );
  recap.setRowHeight(0, 28);
  recap.setRowHeight(2, 34);
  recap.setRowHeight(3, 24);
  recap.setRowHeight(5, 28);
  recap.setRowHeight(6, 24);
  book.setDefaultSheet(FreepoolTemplate.categories.first);
  return book.encode() ?? <int>[];
}
