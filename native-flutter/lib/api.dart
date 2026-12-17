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
class ApiClient {
  ApiClient({required this.baseUrl, http.Client? httpClient})
      : _http = httpClient ?? http.Client();

  String baseUrl;
  final http.Client _http;
  final String clientId = const Uuid().v4();

  String? token;
  String? csrfToken;
  String? csrfCookie;

  Uri _u(String path) => Uri.parse('$baseUrl$path');

  Future<void> _ensureCsrf() async {
    if (csrfToken != null) return;
    final res = await _http.get(_u('/api/csrf-token'));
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

  Future<Map<String, dynamic>> _getJson(String path) async {
    final res = await _http.get(_u(path), headers: _headers());
    if (res.statusCode == 401) token = null;
    final body = jsonDecode(res.body) as Map<String, dynamic>;
    if (res.statusCode >= 400) {
      throw ApiException(res.statusCode, body['error']?.toString() ?? 'HTTP ${res.statusCode}');
    }
    return body;
  }

  Future<Map<String, dynamic>> _postJson(
      String path, Map<String, dynamic> payload) async {
    await _ensureCsrf();
    final res = await _http.post(
      _u(path),
      headers: {..._headers(post: true), 'Content-Type': 'application/json'},
      body: jsonEncode(payload),
    );
    if (res.statusCode == 401) token = null;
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
      'deviceId': 'flutter-pilot',
      'platform': 'flutter',
    });
    token = body['token']?.toString();
    final user = body['user'] as Map<String, dynamic>;
    return MaxUser.fromJson(user);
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
    try {
      final body = await _postJson('/api/auth/ws-token', {});
      final t = body['wsToken']?.toString();
      if (t != null && t.isNotEmpty) return t;
    } catch (_) {
      // fallback на основной JWT — как в вебе
    }
    return token ?? '';
  }

  Uri fileUrl(String fileId) => _u('/api/file/$fileId');

  /// WS: кадры {t:'db',op,src} / {t:'presence-all',online,lastSeen} / {t:'info'}.
  /// Реконнект с экспоненциальным бэкоффом и джиттером (как net.ts).
  WebSocketChannel? _ws;
  Timer? _reconnect;
  int _retry = 0;
  bool _closed = false;

  void connectWs({
    required void Function(Map<String, dynamic> op) onOp,
    required void Function(List<String> online, Map<String, int> lastSeen)
        onPresence,
    void Function()? onReady,
  }) async {
    _closed = false;
    final jwt = await fetchWsToken();
    if (_closed) return;
    final wsScheme = baseUrl.startsWith('https') ? 'wss' : 'ws';
    final host = Uri.parse(baseUrl).host;
    final port = Uri.parse(baseUrl).hasPort ? ':${Uri.parse(baseUrl).port}' : '';
    final url = '$wsScheme://$host$port/ws?token=${Uri.encodeQueryComponent(jwt)}';
    try {
      _ws = WebSocketChannel.connect(Uri.parse(url));
      _retry = 0;
      _ws!.ready.then((_) { if (!_closed) onReady?.call(); }).catchError((_) {});
      _ws!.stream.listen(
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
        onError: (_) => _scheduleReconnect(onOp, onPresence, onReady),
        onDone: () => _scheduleReconnect(onOp, onPresence, onReady),
      );
    } catch (_) {
      _scheduleReconnect(onOp, onPresence, onReady);
    }
  }

  void _scheduleReconnect(
    void Function(Map<String, dynamic> op) onOp,
    void Function(List<String> online, Map<String, int> lastSeen) onPresence,
    void Function()? onReady,
  ) {
    if (_closed) return;
    _reconnect?.cancel();
    final delay = Duration(
        milliseconds:
            (1000 * pow(2, min(_retry, 6))).toInt() + Random().nextInt(500));
    _retry++;
    _reconnect = Timer(
        delay, () => connectWs(onOp: onOp, onPresence: onPresence, onReady: onReady));
  }

  void closeWs() {
    _closed = true;
    _reconnect?.cancel();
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
