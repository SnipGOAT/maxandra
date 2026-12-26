import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;
import 'package:uuid/uuid.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import 'models.dart';

/// Клиент протокола MAXandra (пилот): тот же контракт, что у веба —
/// CSRF double-submit, JWT, snapshot+since_ts, sync-операции, WS с
/// короткоживущим токеном (см. src/lib/net.ts).
class TotpRequiredException implements Exception {
  TotpRequiredException({required this.totpToken, required this.user});
  final String totpToken;
  final MaxUser user;
  @override
  String toString() => 'Требуется код двухфакторной аутентификации';
}

String normalizeBaseUrl(String raw) {
  var value = raw.trim();
  if (value.isEmpty) return raw;
  if (!value.contains('://')) value = 'https://$value';
  return value.replaceAll(RegExp(r'/+$'), '');
}

class ApiClient {
  ApiClient({required String baseUrl, http.Client? httpClient, String? deviceId})
      : _baseUrl = normalizeBaseUrl(baseUrl),
        deviceId = deviceId ?? const Uuid().v4(),
        _http = httpClient ?? http.Client();

  String _baseUrl;
  String get baseUrl => _baseUrl;
  set baseUrl(String value) => _baseUrl = normalizeBaseUrl(value);
  final String deviceId;
  final http.Client _http;
  final String clientId = const Uuid().v4();
  static const _requestTimeout = Duration(seconds: 15);

  String? token;
  String? csrfToken;
  String? csrfCookie;
  void Function()? onUnauthorized;

  Uri _u(String path) => Uri.parse('$baseUrl$path');

  Future<void> _ensureCsrf() async {
    if (csrfToken != null) return;
    final res = await _http.get(_u('/api/csrf-token')).timeout(_requestTimeout);
    final body = jsonDecode(res.body) as Map<String, dynamic>;
    csrfToken = body['csrfToken']?.toString();
    final cookie = res.headers['set-cookie'];
    if (cookie != null) {
      final m = RegExp(r'csrf_token=([^;]+)').firstMatch(cookie);
      if (m != null) csrfCookie = 'csrf_token=${m.group(1)}';
    }
  }

  Map<String, String> _headers({bool post = false}) {
    final h = <String, String>{};
    if (token != null) h['Authorization'] = 'Bearer $token';
    if (post && csrfToken != null) h['x-csrf-token'] = csrfToken!;
    if (post && csrfCookie != null) h['Cookie'] = csrfCookie!;
    return h;
  }

  void _markUnauthorized() {
    final hadToken = token != null;
    token = null;
    if (hadToken) onUnauthorized?.call();
  }

  Future<Map<String, dynamic>> _getJson(String path) async {
    final res = await _http.get(_u(path), headers: _headers()).timeout(_requestTimeout);
    if (res.statusCode == 401) _markUnauthorized();
    final body = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400) {
      throw ApiException(res.statusCode, body['error']?.toString() ?? 'HTTP ${res.statusCode}');
    }
    return body;
  }

  Future<Map<String, dynamic>> _postJson(
      String path, Map<String, dynamic> payload) async {
    await _ensureCsrf();
    final res = await _http
        .post(
          _u(path),
          headers: {..._headers(post: true), 'Content-Type': 'application/json'},
          body: jsonEncode(payload),
        )
        .timeout(_requestTimeout);
    if (res.statusCode == 401) _markUnauthorized();
    final body = res.body.isEmpty
        ? <String, dynamic>{}
        : jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400) {
      throw ApiException(res.statusCode, body['error']?.toString() ?? 'HTTP ${res.statusCode}');
    }
    return body;
  }

  /// POST /api/auth/login {username,password,deviceId,platform}
  Future<MaxUser> login(String username, String password) async {
    final body = await _postJson('/api/auth/login', {
      'username': username,
      'password': password,
      'deviceId': deviceId,
      'platform': 'flutter',
    });
    if (body['totp_required'] == true) {
      final userMap = body['user'] as Map<String, dynamic>;
      throw TotpRequiredException(
        totpToken: body['totp_token']?.toString() ?? '',
        user: MaxUser.fromJson(userMap),
      );
    }
    token = body['token']?.toString();
    if (token == null || token!.isEmpty) {
      throw ApiException(401, body['error']?.toString() ?? 'Не удалось войти');
    }
    final user = body['user'] as Map<String, dynamic>;
    return MaxUser.fromJson(user);
  }

  /// POST /api/auth/totp/verify — второй шаг входа при включённом 2FA.
  Future<MaxUser> verifyTotp({
    required String userId,
    required String code,
    required String totpToken,
  }) async {
    final body = await _postJson('/api/auth/totp/verify', {
      'userId': userId,
      'code': code,
      'totpToken': totpToken,
      'deviceId': deviceId,
      'platform': 'flutter',
    });
    token = body['token']?.toString();
    if (token == null || token!.isEmpty) {
      throw ApiException(401, body['error']?.toString() ?? 'Неверный код');
    }
    return MaxUser.fromJson(body['user'] as Map<String, dynamic>);
  }

  /// POST /api/auth/logout — отзыв серверной сессии (иначе JWT жил бы до истечения).
  Future<void> logout() async {
    if (token == null || token!.isEmpty) return;
    try {
      await _postJson('/api/auth/logout', {});
    } catch (_) {
      /* сеть недоступна — локальный выход всё равно выполнится */
    }
  }

  Future<Snapshot> fetchSnapshot({int? sinceTs}) async {
    final path = sinceTs == null
        ? '/api/snapshot'
        : '/api/snapshot?since_ts=$sinceTs';
    return Snapshot.fromJson(await _getJson(path));
  }

  /// Одна sync-операция: {op, info, src} — как net.push в вебе.
  Future<void> syncOp(Map<String, dynamic> op,
      {Map<String, dynamic>? info}) {
    return _postJson('/api/sync', {
      'op': op,
      'info': info,
      'src': clientId,
    }).then((_) {});
  }

  Future<String> fetchWsToken() async {
    final body = await _postJson('/api/auth/ws-token', {});
    return body['wsToken']?.toString() ?? '';
  }

  Uri fileUrl(String fileId) => _u('/api/file/$fileId');

  /// WS: кадры {t:'db',op,src} / {t:'presence-all',online,lastSeen} / {t:'info'}.
  /// Реконнект с экспоненциальным бэкоффом и джиттером (как net.ts).
  WebSocketChannel? _ws;
  Timer? _reconnect;
  int _retry = 0;
  bool _closed = false;
  bool _connecting = false;

  void connectWs({
    required void Function(Map<String, dynamic> op) onOp,
    required void Function(List<String> online, Map<String, int> lastSeen)
        onPresence,
    void Function()? onReady,
  }) async {
    _closed = false;
    if (_connecting) return;
    _connecting = true;
    String jwt;
    try {
      jwt = await fetchWsToken();
    } catch (_) {
      jwt = '';
    }
    if (_closed) {
      _connecting = false;
      return;
    }
    if (jwt.isEmpty) {
      _connecting = false;
      _scheduleReconnect(onOp, onPresence, onReady);
      return;
    }
    final base = Uri.parse(baseUrl);
    final wsScheme = base.scheme == 'https' ? 'wss' : 'ws';
    final wsPath = '${base.path.replaceAll(RegExp(r'/+$'), '')}/ws';
    final url = Uri(
      scheme: wsScheme,
      host: base.host,
      port: base.hasPort ? base.port : null,
      path: wsPath,
      queryParameters: {'token': jwt},
    ).toString();
    try {
      final ws = WebSocketChannel.connect(Uri.parse(url));
      _ws = ws;
      ws.ready.then((_) {
        _connecting = false;
        if (_closed) return;
        _retry = 0;
        onReady?.call();
      }).catchError((_) {
        _connecting = false;
        _scheduleReconnect(onOp, onPresence, onReady);
      });
      ws.stream.listen(
        (raw) {
          try {
            final d = jsonDecode(raw as String) as Map<String, dynamic>;
            if (d['t'] == 'db' && d['src'] != clientId && d['op'] != null) {
              onOp(Map<String, dynamic>.from(d['op'] as Map));
            } else if (d['t'] == 'presence-all') {
              final online =
                  ((d['online'] as List?) ?? []).map((e) => e.toString()).toList();
              final lsRaw = (d['lastSeen'] as Map?) ?? {};
              final ls = lsRaw.map((k, v) => MapEntry(k.toString(), numInt(v)));
              onPresence(online, ls);
            }
          } catch (_) {
            // битый кадр игнорируем
          }
        },
        onError: (_) {
          _connecting = false;
          _scheduleReconnect(onOp, onPresence, onReady);
        },
        onDone: () {
          _connecting = false;
          _scheduleReconnect(onOp, onPresence, onReady);
        },
      );
    } catch (_) {
      _connecting = false;
      _scheduleReconnect(onOp, onPresence, onReady);
    }
  }

  void _scheduleReconnect(
    void Function(Map<String, dynamic> op) onOp,
    void Function(List<String> online, Map<String, int> lastSeen) onPresence,
    void Function()? onReady,
  ) {
    if (_closed) return;
    if (_reconnect?.isActive ?? false) return;
    final delay = Duration(
        milliseconds:
            (1000 * pow(2, min(_retry, 6))).toInt() + Random().nextInt(500));
    _retry++;
    _reconnect = Timer(
        delay, () => connectWs(onOp: onOp, onPresence: onPresence, onReady: onReady));
  }

  void closeWs() {
    _closed = true;
    _connecting = false;
    _retry = 0;
    _reconnect?.cancel();
    _reconnect = null;
    _ws?.sink.close();
    _ws = null;
  }
}

class ApiException implements Exception {
  ApiException(this.status, this.message);
  final int status;
  final String message;
  @override
  String toString() => 'ApiException($status): $message';
}
