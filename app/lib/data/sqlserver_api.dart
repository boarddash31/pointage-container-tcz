import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import '../domain/transport_order.dart';
import 'sql_session_storage.dart';

/// Application adapter for the private SQL Server API.
/// Sessions may be cached in the browser tab and are revalidated by SQL on reload.
class SqlApiException implements Exception {
  const SqlApiException(this.status, this.code, {this.outcomeUnknown = false,this.detail});
  final int status;
  final String code;
  final String? detail;

  /// A failed write may have committed. Refresh before a manual retry.
  final bool outcomeUnknown;
  @override
  String toString() => outcomeUnknown
      ? 'Réponse non reçue. Actualisez les données avant de recommencer : l’opération peut avoir été enregistrée.'
      : switch (code) {
          'invalid_credentials' => 'Identifiant ou mot de passe incorrect.',
          'navis_reference_unavailable' => 'Référentiel Navis indisponible. Restitution bloquée ; contacter le responsable.',
          'navis_container_missing' => 'Le numéro de conteneur renseigné n’est pas reconnu dans le système (référentiel N4). Restitution bloquée.',
          'navis_operator_unknown' => 'Armateur Navis non reconnu ou inactif. Restitution bloquée ; contacter le responsable.',
          'navis_operator_mismatch' => 'Armateur du TC incompatible avec l’article ERO sélectionné.',
          'navis_length_mismatch' => 'Longueur du TC incompatible avec l’article ERO sélectionné.',
          'navis_iso_mismatch' => 'ISO N4 du conteneur différent de l’ISO de l’article ERO sélectionné.',
          'order_multiple_operators' => 'Un seul armateur est autorisé pour tous les articles du même EDO ou ERO.',
          'iso_not_allowed' => 'Le code ISO renseigné n’est pas reconnu dans le référentiel des types de conteneurs autorisés.',
          'order_deadline_invalid' => 'Date limite requise. Pour un nouvel ordre, elle ne doit pas être déjà dépassée.',
          'order_expired' => 'Ordre expiré : sa date limite est dépassée. Faites prolonger sa validité avant cette opération.',
          'order_quantity_exhausted' => 'Le nombre de conteneurs autorisé dans le cadre du Booking est atteint.',
          'booking_not_found' => 'Le Booking renseigné n’existe pas ou n’est pas reconnu dans le système.',
          'order_inactive' => 'Le Booking concerné est annulé ou clôturé.',
          'ero_expired' => 'La date limite de restitution est dépassée.',
          'edo_expired' => 'La date limite d’enlèvement est dépassée.',
          'order_deadline_before_creation' => 'La date limite renseignée est incohérente avec la date de création de l’ordre.',
          'deadline_edit_disabled' => 'La modification manuelle des dates est désactivée pour ce profil. Contactez l’administrateur.',
          'container_operation_active' => 'Ce conteneur fait déjà l’objet d’un ERO ou EDO actif pour une opération similaire.',
          'container_already_departed' => 'Le conteneur a déjà fait l’objet d’un mouvement de sortie du terminal.',
          'used_order_identity' => 'Cet ordre a déjà été utilisé pour une opération. Sa référence, son armateur et l’ISO des articles utilisés sont conservés ; la date et les quantités restent modifiables selon vos droits.',
          'quantity_below_allocated' => 'La quantité totale ne peut pas être inférieure au nombre de conteneurs déjà réservés ou traités.',
          'invalid_reference' => 'Référence invalide : vérifiez le code, le type, la longueur et l’armateur.',
          'reference_exists' => 'Cette référence existe déjà. Utilisez la fiche existante ; aucun remplacement n’a été effectué.',
          'account_delete_self' => 'Vous ne pouvez pas supprimer votre propre compte.',
          'account_delete_last_admin' => 'Conservez au moins un administrateur actif.',
          'account_deleted' => 'Ce compte a été supprimé. Actualisez la liste.',
          'order_item_unavailable' => 'Article indisponible : ordre ou article introuvable ou inactif.',
          'container_already_received' => 'TC déjà en stock ou enregistré sur une visite active. Une seconde restitution est interdite.',
          'delivery_on_hold' => detail??'Le conteneur fait l’objet d’un blocage opérationnel. Consultez le motif dans Blocages conteneurs.',
          'container_not_in_stock' => 'Livraison impossible : ce TC est absent du stock disponible.',
          'stock_iso_mismatch' => 'Le type ISO du conteneur n’est pas autorisé dans le cadre du Booking concerné. Vérifiez l’article EDO et le stock.',
          'stock_operator_mismatch' => 'Livraison impossible : l’armateur du TC en stock ne correspond pas à l’EDO.',
          'visit_closed' => 'Opération impossible : cette visite est déjà clôturée ou annulée.',
          'twin_size_mismatch' => 'Deux conteneurs exigent deux articles de 20 pieds.',
          'order_direction_mismatch' => 'Mauvais type d’ordre : utilisez un ERO pour la restitution et un EDO pour la livraison.',
          'twin_order_mismatch' => 'Les deux articles doivent appartenir au même client métier et au même ordre client.',
          'invalid_quantity' => 'Quantité invalide : indiquez un entier entre 1 et 1 000 000.',
          'invalid_order' => 'Ordre invalide : vérifiez la référence, les articles et les quantités.',
          'authentication_required' => 'Veuillez vous reconnecter.',
          'password_change_required' =>
            'Veuillez changer votre mot de passe temporaire.',
          'access_denied' => 'Votre compte ne permet pas cette opération.',
          'conflict_refresh_required' =>
            'Les données ont changé. Actualisez avant de recommencer.',
          'duplicate_reference' =>
            'Cette référence existe déjà. Ouvrez l’ordre existant.',
          'invalid_operation' =>
            'Opération refusée. Vérifiez le stock, les blocages, le code ISO et les quantités.',
          'database_unavailable' =>
            'Base de données indisponible. Réessayez plus tard.',
          _ => 'Opération impossible ($code).',
        };
}

class SqlSessionInfo {
  const SqlSessionInfo(this.userId, this.expiresAt, this.mustChangePassword);
  final String userId;
  final DateTime expiresAt;
  final bool mustChangePassword;
}

class SqlOrderLine {
  const SqlOrderLine({
    this.id,
    required this.isoCode,
    required this.armateurId,
    required this.quantity,
  });
  final String? id;
  final String isoCode, armateurId;
  final int quantity;
  Map<String, dynamic> toJson() => {
    if (id != null) 'id': id,
    'iso_code': isoCode,
    'armateur_id': armateurId,
    'quantity': quantity,
  };
}

class SqlOrderCreated {
  const SqlOrderCreated(this.id, this.version);
  final String id;
  final int version;
}

class SqlQuantityChange {
  const SqlQuantityChange(this.quantity, this.version);
  final int quantity, version;
}

class SqlAccountChange {
  const SqlAccountChange(this.id, this.version, this.mustChangePassword);
  final String id;
  final int version;
  final bool? mustChangePassword;
}

class SqlServerApi {
  SqlServerApi({
    required Uri baseUri,
    http.Client? client,
    DateTime Function()? now,
    this.timeout = const Duration(seconds: 30),
    this.storage,
    bool allowInsecureLoopback = false,
    bool allowInsecureHttp = false,
  }) : _client = client ?? http.Client(),
       _ownsClient = client == null,
       _now = now ?? DateTime.now,
       _base = _validateBase(
         baseUri,
         allowInsecureLoopback || allowInsecureHttp,
         allowInsecureHttp,
       ) {
    if (timeout <= Duration.zero) {
      throw ArgumentError('A positive timeout is required.');
    }
  }
  final http.Client _client;
  final bool _ownsClient;
  final DateTime Function() _now;
  final Uri _base;
  final Duration timeout;
  final SqlSessionStorage? storage;
  Future<SqlSessionInfo?>? _restorePending;
  String? _token;
  final _changes = StreamController<SqlSessionInfo?>.broadcast();
  Stream<SqlSessionInfo?> get sessionChanges => _changes.stream;
  String? get sessionToken => session == null ? null : _token;
  SqlSessionInfo? _info;
  bool _closed = false, _loginPending = false;
  int _epoch = 0;
  static final _uuid = RegExp(
    r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
  );
  static Uri _validateBase(Uri uri, bool allowLoopback, bool allowHttp) {
    final local =
        uri.scheme == 'http' &&
        (allowHttp ||
            allowLoopback &&
                ['localhost', '127.0.0.1', '::1'].contains(uri.host));
    if ((!local && uri.scheme != 'https') ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment ||
        uri.pathSegments.any(
          (s) => s == '..' || s == '.' || s.contains('\\') || s.contains('/'),
        )) {
      throw ArgumentError(
        'Provide an HTTPS API base URL without credentials, query or fragment.',
      );
    }
    return Uri.parse('${uri.toString()}${uri.path.endsWith('/') ? '' : '/'}');
  }

  static Never _invalid() => throw const SqlApiException(0, 'invalid_response');
  static Map<String, dynamic> _object(dynamic value) =>
      value is Map<String, dynamic> ? value : _invalid();
  static List<Map<String, dynamic>> _rows(dynamic value) =>
      value is List ? value.map(_object).toList() : _invalid();
  static String _id(dynamic value) =>
      value is String && value.length == 36 && _uuid.hasMatch(value)
      ? value
      : _invalid();
  static int _version(dynamic value) =>
      value is int && value > 0 ? value : _invalid();
  static String _pathId(String id) {
    if (id.length != 36 || !_uuid.hasMatch(id)) {
      throw ArgumentError('A valid UUID is required.');
    }
    return id;
  }

  SqlSessionInfo? get session {
    if (_info != null && !_info!.expiresAt.isAfter(_now().toUtc())) {
      _forget();
    }
    return _info;
  }

  void _forget({bool clearStorage = true}) {
    _epoch++;
    _token = null;
    _info = null;
    if (clearStorage) {
      try {
        storage?.clear();
      } catch (_) {
        /* Storage may be disabled by the browser. */
      }
    }
    if (!_changes.isClosed) _changes.add(null);
  }

  void _rememberSession() {
    if (_token == null || _info == null) return;
    try {
      storage?.write(
        jsonEncode({
          'version': 1,
          'api_base': _base.toString(),
          'token': _token,
          'expires_at': _info!.expiresAt.toUtc().toIso8601String(),
        }),
      );
    } catch (_) {
      /* A blocked tab store must not prevent login. */
    }
  }

  Future<SqlSessionInfo?> restoreSession() {
    if (_closed || _loginPending) {
      throw StateError('Session restoration is unavailable.');
    }
    if (session != null) return Future.value(session);
    return _restorePending ??= _restoreSavedSession().whenComplete(
      () => _restorePending = null,
    );
  }

  Future<SqlSessionInfo?> _restoreSavedSession() async {
    final generation = ++_epoch;
    String? raw;
    try {
      raw = storage?.read();
    } catch (_) {
      return null;
    }
    if (raw == null) return null;
    String token;
    DateTime expires;
    try {
      final data = jsonDecode(raw);
      if (data is! Map ||
          data['version'] != 1 ||
          data['api_base'] != _base.toString() ||
          data['token'] is! String ||
          !RegExp(r'^[A-Za-z0-9_-]{43}$').hasMatch(data['token'] as String) ||
          data['expires_at'] is! String) {
        throw const FormatException();
      }
      token = data['token'] as String;
      expires = DateTime.parse(data['expires_at'] as String).toUtc();
      if (!expires.isAfter(_now().toUtc())) throw const FormatException();
    } catch (_) {
      _forget();
      return null;
    }
    try {
      final data = _object(
        await _send('GET', 'api/auth/session', token: token),
      );
      if (_closed || generation != _epoch) return null;
      if (!expires.isAfter(_now().toUtc())) {
        _forget();
        return null;
      }
      final change = data['must_change_password'];
      if (change is! bool) _invalid();
      final info = SqlSessionInfo(_id(data['user_id']), expires, change);
      _token = token;
      _info = info;
      _rememberSession();
      _changes.add(info);
      return info;
    } on SqlApiException catch (error) {
      if (_closed || generation != _epoch) return null;
      if (error.status == 401) {
        _forget();
        return null;
      }
      rethrow; // Keep a valid cache through a network outage; retry before showing protected screens.
    }
  }

  String _credential({bool allowTemporary = false}) {
    if (_closed) {
      throw StateError('API adapter is closed.');
    }
    final info = session;
    if (info == null) {
      throw const SqlApiException(401, 'authentication_required');
    }
    if (info.mustChangePassword && !allowTemporary) {
      throw const SqlApiException(403, 'password_change_required');
    }
    return _token!;
  }

  Future<dynamic> _send(
    String method,
    String route, {
    String? token,
    Map<String, dynamic>? body,
    Map<String, String>? query,
    int expectedStatus = 200,
  }) async {
    if (_closed) {
      throw StateError('API adapter is closed.');
    }
    final uri = _base.resolve(route).replace(queryParameters: query);
    final request = http.Request(method, uri)
      ..followRedirects = false
      ..headers['accept'] = 'application/json';
    if (token != null) {
      request.headers['authorization'] = 'Bearer $token';
    }
    if (body != null) {
      request.headers['content-type'] = 'application/json; charset=utf-8';
      request.body = jsonEncode(body);
    }
    final write = method != 'GET';
    late http.Response response;
    try {
      response = await (() async => http.Response.fromStream(
        await _client.send(request),
      ))().timeout(timeout);
    } on TimeoutException {
      throw SqlApiException(0, 'request_timeout', outcomeUnknown: write);
    } on http.ClientException {
      throw SqlApiException(0, 'network_error', outcomeUnknown: write);
    }
    if (response.statusCode == 401 && token != null && token == _token) {
      _forget();
    }
    if (response.statusCode != expectedStatus) {
      var code = 'http_error';
      String? detail;
      try {
        final data = jsonDecode(utf8.decode(response.bodyBytes));
        final value = data is Map ? data['error'] : null;
        if (value is String &&
            value.length <= 64 &&
            RegExp(r'^[a-z_]+$').hasMatch(value)) {
          code = value;
        }
        if(code=='delivery_on_hold'&&data is Map&&data['detail'] is String&&(data['detail'] as String).length<=2048)detail=data['detail'] as String;
      } on FormatException {
        /* Never expose a raw proxy/backend response. */
      }
      throw SqlApiException(
        response.statusCode,
        code,
        detail:detail,
        outcomeUnknown:
            write &&
            (response.statusCode >= 500 ||
                response.statusCode == 408 ||
                (response.statusCode >= 200 && response.statusCode < 400)),
      );
    }
    if (expectedStatus == 204) {
      return null;
    }
    try {
      return jsonDecode(utf8.decode(response.bodyBytes));
    } on FormatException {
      throw SqlApiException(
        response.statusCode,
        'invalid_response',
        outcomeUnknown: write,
      );
    }
  }

  Future<SqlSessionInfo> login({
    required String username,
    required String password,
  }) async {
    if (_loginPending || _restorePending != null || session != null) {
      throw StateError('Complete logout before another login.');
    }
    final generation = ++_epoch;
    _loginPending = true;
    try {
      final data = _object(
        await _send(
          'POST',
          'api/auth/login',
          body: {'username': username, 'password': password},
        ),
      );
      final token = data['access_token'];
      if (token is! String ||
          token.length != 43 ||
          !RegExp(r'^[A-Za-z0-9_-]+$').hasMatch(token) ||
          data['token_type'] != 'Bearer') {
        _invalid();
      }
      final expires = data['expires_at'] is String
          ? DateTime.tryParse(data['expires_at'] as String)?.toUtc()
          : null;
      final change = data['must_change_password'];
      if (expires == null ||
          !expires.isAfter(_now().toUtc()) ||
          change is! bool) {
        _invalid();
      }
      final info = SqlSessionInfo(_id(data['user_id']), expires, change);
      if (_epoch != generation || _closed) {
        if (!_closed) {
          try {
            await _send(
              'POST',
              'api/auth/logout',
              token: token,
              expectedStatus: 204,
            );
          } catch (_) {
            /* Session still expires on the server. */
          }
        }
        throw const SqlApiException(0, 'login_cancelled');
      }
      _token = token;
      _info = info;
      _rememberSession();
      _changes.add(info);
      return info;
    } finally {
      _loginPending = false;
    }
  }

  Future<void> logout() async {
    final token = _token;
    _forget(); // A late response cannot restore a locally closed session.
    if (token == null) {
      return;
    }
    try {
      await _send('POST', 'api/auth/logout', token: token, expectedStatus: 204);
    } on SqlApiException catch (error) {
      if (error.status != 401) {
        rethrow;
      }
    }
  }

  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    final token = _credential(allowTemporary: true);
    await _send(
      'POST',
      'api/auth/password',
      token: token,
      expectedStatus: 204,
      body: {'current_password': currentPassword, 'new_password': newPassword},
    );
    if (token == _token) {
      _forget();
    }
  }

  Future<Map<String, dynamic>> currentUser() async =>
      _object(await _send('GET', 'api/me', token: _credential()));
  Future<dynamic> request(
    String method,
    String route, {
    Map<String, dynamic>? body,
    Map<String, String>? query,
    int status = 200,
  }) {
    if (!route.startsWith('api/') ||
        route.contains('..') ||
        route.contains('?') ||
        route.contains('#')) {
      throw ArgumentError('Invalid API route.');
    }
    return _send(
      method,
      route,
      token: _credential(),
      body: body,
      query: query,
      expectedStatus: status,
    );
  }

  Future<List<Map<String, dynamic>>> operators() async =>
      _rows(await _send('GET', 'api/operators', token: _credential()));
  Future<List<TransportOrderItem>> orderItems({String? direction}) async {
    if (direction != null &&
        !['LIVRAISON', 'RESTITUTION'].contains(direction)) {
      throw ArgumentError('Invalid movement direction.');
    }
    final rows = _rows(
      await _send(
        'GET',
        'api/orders/items',
        token: _credential(),
        query: direction == null ? null : {'direction': direction},
      ),
    );
    try {
      return rows.map(TransportOrderItem.fromJson).toList();
    } on TypeError {
      _invalid();
    }
  }

  Future<SqlOrderCreated> createOrder({
    required String kind,
    required String reference,
    required List<SqlOrderLine> items,
    String? validUntil,
  }) async {
    final data = _object(
      await _send(
        'POST',
        'api/orders',
        token: _credential(),
        expectedStatus: 201,
        body: {
          'kind': kind,
          'reference': reference,
          'items': items.map((i) => i.toJson()).toList(),
          'valid_until': validUntil,
        },
      ),
    );
    return SqlOrderCreated(_id(data['id']), _version(data['version']));
  }

  Future<int> updateOrder({
    required String id,
    required int expectedVersion,
    required List<SqlOrderLine> items,
    String? validUntil,
  }) async {
    final data = _object(
      await _send(
        'PUT',
        'api/orders/${_pathId(id)}',
        token: _credential(),
        body: {
          'expected_version': expectedVersion,
          'items': items.map((i) => i.toJson()).toList(),
          'valid_until': validUntil,
        },
      ),
    );
    return _version(data['version']);
  }

  Future<int> updateOrderDeadline({required String id,required int expectedVersion,
    required String validUntil}) async {
    final data=_object(await _send('PUT','api/orders/${_pathId(id)}/deadline',token:_credential(),
      body:{'expected_version':expectedVersion,'valid_until':validUntil}));
    return _version(data['version']);
  }

  Future<SqlQuantityChange> increaseQuantity({
    required String itemId,
    required int quantity,
  }) async {
    final data = _object(
      await _send(
        'POST',
        'api/orders/items/${_pathId(itemId)}/quantity',
        token: _credential(),
        body: {'quantity': quantity},
      ),
    );
    return SqlQuantityChange(
      _version(data['quantity']),
      _version(data['version']),
    );
  }

  Future<List<Map<String, dynamic>>> accounts() async =>
      _rows(await _send('GET', 'api/users/', token: _credential()));
  static SqlAccountChange _accountChange(dynamic result) {
    final data = _object(result), flag = data['must_change_password'];
    if (flag != null && flag is! bool) {
      _invalid();
    }
    return SqlAccountChange(
      _id(data['id']),
      _version(data['version']),
      flag as bool?,
    );
  }

  Future<SqlAccountChange> createAccount({
    required String username,
    required String password,
    required String displayName,
    required List<String> roles,
    String? existingProfileId,
  }) async => _accountChange(
    await _send(
      'POST',
      'api/users/',
      token: _credential(),
      expectedStatus: 201,
      body: {
        'username': username,
        'password': password,
        'display_name': displayName,
        'roles': roles,
        if (existingProfileId != null)
          'existing_profile_id': _pathId(existingProfileId),
      },
    ),
  );
  Future<SqlAccountChange> updateAccount({
    required String id,
    required int expectedVersion,
    required bool active,
    required List<String> roles,
  }) async => _accountChange(
    await _send(
      'PUT',
      'api/users/${_pathId(id)}',
      token: _credential(),
      body: {
        'expected_version': expectedVersion,
        'active': active,
        'roles': roles,
      },
    ),
  );
  Future<SqlAccountChange> resetPassword({
    required String id,
    required int expectedVersion,
    required String password,
  }) async => _accountChange(
    await _send(
      'POST',
      'api/users/${_pathId(id)}/password',
      token: _credential(),
      body: {'expected_version': expectedVersion, 'password': password},
    ),
  );
  void close() {
    _closed = true;
    _forget(clearStorage: false);
    _changes.close();
    if (_ownsClient) {
      _client.close();
    }
  }
}
