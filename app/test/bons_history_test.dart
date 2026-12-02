import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pointage_container/data/document_service.dart';
import 'package:pointage_container/data/pointage_repository.dart';
import 'package:pointage_container/ui/pointage_screens.dart';

class BonsFixture extends PointageRepository {
  BonsFixture() : super.detached();
  int reads = 0;
  @override
  DocumentService get documentService =>
      throw StateError('History must not open a PDF service');
  @override
  Future<List<Map<String, dynamic>>> documents() async {
    reads++;
    return [
      {
        'id': 'doc-1',
        'visit_id': 'visit-1',
        'kind': 'ENTREE',
        'created_at': '2026-11-23T08:00:00Z',
        'status': 'pending',
      },
      {
        'id': 'doc-2',
        'visit_id': 'visit-2',
        'kind': 'SORTIE',
        'created_at': '2026-11-23T09:00:00Z',
        'status': 'uploaded',
      },
    ];
  }
}

void main() {
  testWidgets(
    'old transactions are visible and refreshable without any PDF, download, share or print action',
    (tester) async {
      final repository = BonsFixture();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: BonsScreen(repository: repository)),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('ENTREE · visit-1'), findsOneWidget);
      expect(find.text('SORTIE · visit-2'), findsOneWidget);
      expect(find.text('Réimpression indisponible'), findsOneWidget);
      for (final label in [
        'Aperçu',
        'Télécharger / partager',
        'Imprimer…',
        'Archive réseau / relance',
      ]) {
        expect(find.text(label), findsNothing);
      }
      expect(find.byType(FilledButton), findsNothing);
      expect(find.byType(OutlinedButton), findsNothing);
      expect(find.textContaining('Supabase Storage'), findsNothing);
      await tester.tap(find.byTooltip('Actualiser'));
      await tester.pumpAndSettle();
      expect(repository.reads, 2);
      expect(find.text('ENTREE · visit-1'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
