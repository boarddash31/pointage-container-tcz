import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:pointage_container/data/reports_api.dart';
import 'package:pointage_container/ui/reports_screen.dart';

class ReportFixture extends ReportsApi {
  ReportFixture({this.native = false,this.savedSmtp})
    : super(
        SupabaseClient(
          'https://example.supabase.co',
          'test-public',
          authOptions: const AuthClientOptions(autoRefreshToken: false),
        ),
      );
  final bool native;
  final Map<String,dynamic>? savedSmtp;
  final writes = <Map<String, dynamic>>[];
  final jobs = <Map<String, dynamic>>[];
  final runs = <Map<String, dynamic>>[];
  @override
  Future<dynamic> json(String method, String route, [Object? body]) async {
    if (method != 'GET') {
      writes.add({'route': route, 'body': body});
      if (method == 'DELETE') {
        final id = route.split('/').last;
        jobs.removeWhere((job) => job['id'] == id);
        for (final run in runs.where((run) => run['job_id'] == id)) {
          run['job_deleted'] = true;
        }
      }
      return route == 'smtp/test' ? {'accepted': 1, 'rejected': 0} : {};
    }
    if (route == 'clients') {
      return <Map<String, dynamic>>[
        {'id': 'client-a', 'name': 'Client métier A'},
      ];
    }
    if (route == 'operators') {
      return <Map<String, dynamic>>[
        {'id': 'MSC', 'name': 'MSC'},
        {'id': 'CMACGM', 'name': 'CMA CGM'},
      ];
    }
    return {
      'smtp': savedSmtp??{
        'version': 0,
        'host': '',
        'port': 587,
        'from': '',
        'security': 'starttls',
        'username': '',
        'has_password': false,
      },
      'ready': {
        'source': native,
        'smtp': native,
        'smtp_driver': native,
        'smtp_transport': native ? 'dotnet' : 'nodemailer',
      },
      'jobs': jobs,
      'runs': runs,
    };
  }
}

void main() {
  for(final sameMailbox in [true,false]){
    testWidgets('saved SMTP password ${sameMailbox?'can be retained for the same mailbox':'cannot be reused for the new mailbox'}',(tester)async{
      tester.view.physicalSize=const Size(1200,1400);tester.view.devicePixelRatio=1;
      addTearDown(tester.view.resetPhysicalSize);addTearDown(tester.view.resetDevicePixelRatio);
      final api=ReportFixture(native:true,savedSmtp:{'version':4,'host':sameMailbox?'172.17.18.57':'172.17.18.43',
        'port':25,'from':sameMailbox?'ZENATA_MACAS_EMPTY@marsamaroc.co.ma':'e-services@marsamaroc.co.ma',
        'security':'starttls','username':sameMailbox?r'Intra\ZEN_MCS_EMPTY':'old-account','has_password':true});
      await tester.pumpWidget(MaterialApp(home:Scaffold(body:ReportsScreen(api:api))));await tester.pumpAndSettle();
      await tester.tap(find.text('Configuration e-mail'));await tester.pumpAndSettle();
      await tester.tap(find.text('Enregistrer'));await tester.pumpAndSettle();
      if(sameMailbox){
        expect(api.writes.single['body'],containsPair('password',''));
        expect(api.writes.single['body'],containsPair('clear_password',false));
      }else{
        expect(api.writes,isEmpty);expect(find.text('Saisissez le mot de passe de ce compte SMTP'),findsOneWidget);
      }
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
  testWidgets(
    'delete requires confirmation, works while SMTP is unavailable and retains history without retry',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = ReportFixture();
      api.jobs.add({
        'id': 'job-a',
        'version': 7,
        'name': 'Rapport MSC',
        'enabled': false,
        'schedule': {'kind': 'daily'},
        'recipients': ['test@example.invalid'],
        'line_id': 'MSC',
        'client_ids': [],
      });
      api.runs.add({
        'id': 'run-a',
        'job_id': 'job-a',
        'name': 'Ancien envoi MSC',
        'state': 'failed',
        'job_deleted': false,
        'artifact': true,
        'error_code': 'invalid_data_response',
      });
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: ReportsScreen(api: api)),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Supprimer'));
      await tester.pumpAndSettle();
      expect(find.textContaining('historique et les fichiers'), findsOneWidget);
      await tester.tap(find.text('Annuler'));
      await tester.pumpAndSettle();
      expect(api.writes, isEmpty);
      expect(find.text('Rapport MSC'), findsOneWidget);
      await tester.tap(find.text('Supprimer'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Confirmer la suppression'));
      await tester.pumpAndSettle();
      expect(api.writes.single, {
        'route': 'jobs/job-a',
        'body': {'version': 7},
      });
      expect(find.text('Rapport MSC'), findsNothing);
      expect(find.text('Aucun rapport enregistré.'), findsOneWidget);
      expect(find.textContaining('Ancien envoi MSC'), findsOneWidget);
      expect(find.textContaining('Programmation supprimée'), findsOneWidget);
      expect(find.byTooltip('Télécharger Excel'), findsOneWidget);
      expect(find.byTooltip('Réessayer'), findsNothing);
      expect(find.textContaining('données du rapport reçues'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
  testWidgets(
    'Zenata mailbox preset requires the SMS password and explicit save with confirmed STARTTLS',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = ReportFixture(native: true);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: ReportsScreen(api: api)),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Vérifier le SMTP'), findsNothing);
      expect(api.writes, isEmpty);
      await tester.tap(find.text('Configuration e-mail'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Utiliser la boîte Zenata'));
      await tester.pumpAndSettle();
      expect(api.writes, isEmpty);
      await tester.tap(find.text('Enregistrer'));
      await tester.pumpAndSettle();
      expect(api.writes,isEmpty);
      expect(find.text('Saisissez le mot de passe de ce compte SMTP'),findsOneWidget);
      await tester.enterText(find.widgetWithText(TextFormField,'Mot de passe SMTP'),'TEST-SMS-PASSWORD-ONLY');
      await tester.tap(find.text('Enregistrer'));
      await tester.pumpAndSettle();
      final config = api.writes.single['body'] as Map;
      expect(config['host'], '172.17.18.57');
      expect(config['port'], 25);
      expect(config['from'], 'ZENATA_MACAS_EMPTY@marsamaroc.co.ma');
      expect(config['security'], 'starttls');
      expect(config['username'], r'Intra\ZEN_MCS_EMPTY');
      expect(config['password'], 'TEST-SMS-PASSWORD-ONLY');
      expect(config['clear_password'], false);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
  testWidgets(
    'test mail sends only after recipient validation and explicit confirmation',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = ReportFixture(native: true);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: ReportsScreen(api: api)),
        ),
      );
      await tester.pumpAndSettle();
      expect(api.writes, isEmpty);
      await tester.tap(find.text('Envoyer un e-mail de test'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Annuler'));
      await tester.pumpAndSettle();
      expect(api.writes, isEmpty);
      await tester.tap(find.text('Envoyer un e-mail de test'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), 'bad-address');
      await tester.tap(find.text('Envoyer le test'));
      await tester.pumpAndSettle();
      expect(api.writes, isEmpty);
      await tester.enterText(
        find.byType(TextFormField),
        'test@example.invalid',
      );
      await tester.tap(find.text('Envoyer le test'));
      await tester.pumpAndSettle();
      expect(api.writes.single, {
        'route': 'smtp/test',
        'body': {'recipient': 'test@example.invalid'},
      });
      expect(find.textContaining('accepté par le relais'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
  testWidgets(
    'SMTP can be entered later in the application without exposing a saved password',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 1100);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = ReportFixture();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: ReportsScreen(api: api)),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Configuration e-mail'));
      await tester.pumpAndSettle();
      final fields = find.byType(TextFormField);
      await tester.enterText(fields.at(0), 'smtp.example.invalid');
      await tester.enterText(fields.at(1), '587');
      await tester.enterText(fields.at(2), 'zenata@example.invalid');
      await tester.enterText(fields.at(3), '');
      await tester.tap(find.text('Enregistrer'));
      await tester.pumpAndSettle();
      expect(api.writes.single['route'], 'smtp');
      expect(
        (api.writes.single['body'] as Map)['host'],
        'smtp.example.invalid',
      );
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
  testWidgets(
    'new report supports Morocco schedules and business-client filters while sends are disabled',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 1400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final api = ReportFixture();
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: ReportsScreen(api: api)),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Nouveau rapport'));
      await tester.pumpAndSettle();
      expect(find.text('Heure Maroc (HH:mm)'), findsOneWidget);
      await tester.enterText(
        find.byType(TextFormField).at(1),
        'metier@example.invalid',
      );
      await tester.tap(find.byType(DropdownButtonFormField<String>).at(1));
      await tester.pumpAndSettle();
      await tester.tap(find.text('MSC · MSC').last);
      await tester.pumpAndSettle();
      final period = find.byType(DropdownButtonFormField<String>).at(3);
      await tester.ensureVisible(period);
      await tester.tap(period);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Dernier shift terminé').last);
      await tester.pumpAndSettle();
      final start = find.byWidgetPredicate(
        (w) =>
            w is TextField &&
            w.decoration?.labelText == 'Début du shift Maroc (HH:mm)',
      );
      final end = find.byWidgetPredicate(
        (w) =>
            w is TextField &&
            w.decoration?.labelText == 'Fin du shift Maroc (HH:mm)',
      );
      await tester.ensureVisible(start);
      await tester.enterText(start, '22:00');
      await tester.ensureVisible(end);
      await tester.enterText(end, '06:00');
      await tester.ensureVisible(find.byType(CheckboxListTile).first);
      await tester.tap(find.byType(CheckboxListTile).first);
      await tester.pumpAndSettle();
      expect(find.text('Client métier A'), findsOneWidget);
      await tester.ensureVisible(find.text('Client métier A'));
      await tester.tap(find.text('Client métier A'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Enregistrer'));
      await tester.pumpAndSettle();
      final body = api.writes.single['body'] as Map, job = body['job'] as Map;
      expect(job['enabled'], false);
      expect(job['line_id'], 'MSC');
      expect(job['layout'], 'shift_client');
      expect(job['period'], 'shift');
      expect(job['shift_start'], '22:00');
      expect(job['shift_end'], '06:00');
      expect(job['client_ids'], ['client-a']);
      expect((job['schedule'] as Map)['timezone'], 'Africa/Casablanca');
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}
