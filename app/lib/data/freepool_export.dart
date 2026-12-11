import 'dart:typed_data';
import 'package:excel/excel.dart';
import 'package:share_plus/share_plus.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'pointage_repository.dart';
import 'freepool_template.g.dart';
import '../utils/terminal_time.dart';

part 'freepool_client_workbook.dart';

class FreepoolExport {
  FreepoolExport(SupabaseClient client) : _client = client, repository = null;
  FreepoolExport.repository(this.repository) : _client = null;
  final SupabaseClient? _client;
  SupabaseClient get client => _client!;
  final PointageRepository? repository;
  static const categories = [
    '20 DV',
    '40 DV ST',
    '40 DV HC',
    '45 DV',
    'FRIGO 20',
    'FRIGO 40',
    'OT&FL&HP&CT',
    'UNCLASSIFIED',
  ];

  static String operatorCode(Map<String, dynamic> row) {
    final code = (row['armateur_id'] as String?)?.trim();
    return code == null || code.isEmpty ? 'NON RENSEIGNÉ' : code;
  }

  static String category(Map<String, dynamic> row) {
    final stored = row['category'];
    if (categories.contains(stored) && stored != 'UNCLASSIFIED')
      return stored as String;
    final iso = '${row['iso_code'] ?? ''}'.trim().toUpperCase(),
        size = sizeFeet(row);
    final valid = RegExp(r'^[A-Z0-9]{4}$').hasMatch(iso);
    final type =
        row['type_code'] ?? (valid ? FreepoolTemplate.typeCodes[iso[2]] : null);
    if (size == null) return 'UNCLASSIFIED';
    return switch (type) {
      'DV' =>
        size == 20
            ? '20 DV'
            : valid && iso[1] == '2'
            ? '40 DV ST'
            : '40 DV HC',
      'RE' => size == 20 ? 'FRIGO 20' : 'FRIGO 40',
      'OT' || 'CF' || 'TK' || 'CT' => 'OT&FL&HP&CT',
      _ => 'UNCLASSIFIED',
    };
  }

  static num? knownEvp(Map<String, dynamic> row) {
    final value = row['evp'];
    if (value is num && value.isFinite && value > 0) return value;
    if (value != null) return null;
    return FreepoolTemplate.fallbackEvp['${sizeFeet(row)}'];
  }

  static int? sizeFeet(Map<String, dynamic> row) {
    final raw = row['report_size_feet'] ?? row['size_feet'];
    if (raw is int && [20, 40, 45].contains(raw))
      return raw == 45 && row['category'] != '45 DV' ? 40 : raw;
    final iso = '${row['iso_code'] ?? ''}'.trim().toUpperCase();
    if (RegExp(r'^[A-Z0-9]{4}$').hasMatch(iso)) {
      final size = FreepoolTemplate.lengthCodes[iso[0]];
      if (size != null) return size == 45 ? 40 : size;
    }
    return switch (row['category']) {
      '20 DV' || 'FRIGO 20' => 20,
      '40 DV ST' || '40 DV HC' || 'FRIGO 40' => 40,
      '45 DV' => 45,
      _ => null,
    };
  }

  static int missingEvp(List<Map<String, dynamic>> rows) =>
      rows.where((row) => knownEvp(row) == null).length;

  List<Map<String, dynamic>> selectRows(
    List<Map<String, dynamic>> rows, {
    String? operatorId,
  }) => operatorId == null
      ? rows
      : rows.where((row) => operatorCode(row) == operatorId).toList();

  Map<String, List<Map<String, dynamic>>> byOperator(
    List<Map<String, dynamic>> rows,
  ) {
    final codes = rows.map(operatorCode).toSet().toList()..sort();
    return {
      for (final code in codes)
        code: rows.where((row) => operatorCode(row) == code).toList(),
    };
  }

  Future<List<Map<String, dynamic>>> rows(
    DateTime day, {
    String? clientId,
    bool anyTime = false,
  }) async {
    final date =
        '${day.year}-${day.month.toString().padLeft(2, '0')}-${day.day.toString().padLeft(2, '0')}';
    if (repository?.usesSql == true) {
      return List<Map<String, dynamic>>.from(
        await repository!.read('freepool', {
          'day': date,
          'clientId': clientId,
          'anyTime': anyTime,
        }),
      );
    }
    if (repository != null) {
      return FreepoolExport(
        repository!.client,
      ).rows(day, clientId: clientId, anyTime: anyTime);
    }
    final result = <Map<String, dynamic>>[];
    var offset = 0;
    while (true) {
      final batch = List<Map<String, dynamic>>.from(
        await client
            .rpc(
              'freepool_rows',
              params: {
                'p_day': date,
                'p_client': clientId,
                'p_any_time': anyTime,
              },
            )
            .range(offset, offset + 999),
      );
      result.addAll(batch);
      if (batch.length < 1000) break;
      offset += 1000;
    }
    return result;
  }

  Map<String, num> summary(List<Map<String, dynamic>> rows) {
    final totals = {for (final category in categories) category: 0.0};
    for (final row in rows) {
      final type = category(row);
      totals[type] = (totals[type] ?? 0) + (knownEvp(row) ?? 0);
    }
    return totals;
  }

  List<int> workbook(
    List<Map<String, dynamic>> rows,
    DateTime day, {
    String clientName = 'Tous les clients',
    bool anyTime = false,
    required String operatorId,
    Map<String, String> operatorNames = const {},
  }) => _clientFreepoolWorkbook(
    rows,
    day,
    operatorId: operatorId,
    anyTime: anyTime,
    operatorNames: operatorNames,
  );

  Future<void> share(
    List<int> bytes,
    DateTime day, {
    required String operatorId,
  }) async {
    if (bytes.isEmpty) throw StateError('Classeur vide');
    if (operatorId.trim().isEmpty) throw ArgumentError('Armateur requis');
    final suffix = '_${operatorId.replaceAll(RegExp(r'[^A-Za-z0-9_-]'), '_')}';
    final name =
        'Freepool${suffix}_${day.year}-${day.month.toString().padLeft(2, '0')}-${day.day.toString().padLeft(2, '0')}.xlsx';
    await SharePlus.instance.share(
      ShareParams(
        files: [
          XFile.fromData(
            Uint8List.fromList(bytes),
            mimeType:
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          ),
        ],
        fileNameOverrides: [name],
      ),
    );
  }
}
