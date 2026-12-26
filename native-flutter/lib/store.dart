import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';

import 'api.dart';
import 'models.dart';

const _tokenKey = 'maxandra.token';
const _userKey = 'maxandra.sessionUser';
const _userJsonKey = 'maxandra.userJson.v1';
const _snapshotKey = 'maxandra.snapshot.v1';
const _outboxKey = 'maxandra.outbox.v1';
const _baseKey = 'maxandra.baseUrl';
const _deviceKey = 'maxandra.deviceId';
/// JWT храним в защищённом хранилище ОС (Keychain/Keystore), не в plain prefs.
const _secure = FlutterSecureStorage();

/// Стор пилота: in-memory состояние из снапшота + живые WS-операции.
/// Персистентность (drift/SQLite) — следующий шаг после пилота; здесь токен
/// переживает перезапуск (shared_preferences), данные — нет.
class MessengerStore extends ChangeNotifier {
  MessengerStore({String? initialBaseUrl, String? deviceId})
      : api = ApiClient(baseUrl: initialBaseUrl ?? defaultBaseUrl, deviceId: deviceId) {
    api.onUnauthorized = _handleUnauthorized;
  }

  static const defaultBaseUrl = 'https://maxandra-snipgoat.mia0.amvera.tech';

  final ApiClient api;
  MaxUser? user;
  bool booted = false;
  bool busy = false;
  String? error;
  String? pendingTotpToken;
  MaxUser? pendingTotpUser;
  bool _outboxFlushing = false;
  bool _loggingOut = false;
  bool _wsStarted = false;
  Timer? _snapshotRetry;
  int _snapshotRetryCount = 0;

  final Map<String, MaxUser> _users = {};
  final Map<String, MaxChat> _chats = {};
  final Map<String, List<String>> _members = {};
  final Map<String, MaxMessage> _messages = {}; // id -> message
  final Set<String> _online = {};
  final Map<String, int> _lastSeen = {};

  static Future<MessengerStore> restore() async {
    final prefs = await SharedPreferences.getInstance();
    final base = prefs.getString(_baseKey) ?? defaultBaseUrl;
    var deviceId = prefs.getString(_deviceKey);
    if (deviceId == null || deviceId.isEmpty) {
      deviceId = const Uuid().v4();
      await prefs.setString(_deviceKey, deviceId);
    }
    final store = MessengerStore(initialBaseUrl: base, deviceId: deviceId);
    String? token;
    try { token = await _secure.read(key: _tokenKey); } catch (_) { token = null; }
    if (token != null) {
      store.api.token = token;
      final rawUser = prefs.getString(_userJsonKey);
      if (rawUser != null) {
        try {
          store.user = MaxUser.fromJson(
              Map<String, dynamic>.from(jsonDecode(rawUser) as Map));
        } catch (_) { /* повреждённый кэш пользователя */ }
      }
      final cached = prefs.getString(_snapshotKey);
      if (cached != null) {
        try {
          store._applySnapshot(Snapshot.fromJson(
              Map<String, dynamic>.from(jsonDecode(cached) as Map)));
        } catch (_) { /* повреждённый кэш снапшота */ }
      }
      /* Сеть не блокирует первый кадр: показываем кэш сразу, а снапшот и WS
         догружаем в фоне (с ретраем при офлайне). */
      unawaited(store._refreshAfterRestore());
    }
    store.booted = true;
    store.notifyListeners();
    return store;
  }

  Future<void> _refreshAfterRestore() async {
    if (api.token == null) return;
    _connectWs();
    try {
      await loadSnapshot();
      _snapshotRetryCount = 0;
      if (_snapshotRetry?.isActive ?? false) {
        _snapshotRetry?.cancel();
        _snapshotRetry = null;
      }
      _flushOutbox();
    } catch (_) {
      if (api.token == null) return; // 401 уже обработан onUnauthorized
      _scheduleSnapshotRetry();
    }
  }

  void _scheduleSnapshotRetry() {
    if (api.token == null || _snapshotRetry?.isActive == true) return;
    final seconds = [2, 5, 10, 20, 30][_snapshotRetryCount.clamp(0, 4)];
    _snapshotRetryCount++;
    _snapshotRetry = Timer(Duration(seconds: seconds), () {
      _snapshotRetry = null;
      unawaited(_refreshAfterRestore());
    });
  }

  String _errorText(Object e) {
    if (e is ApiException) return e.message;
    if (e is TimeoutException) {
      return 'Сервер не отвечает. Проверьте подключение и попробуйте ещё раз.';
    }
    if (e is http.ClientException) {
      return 'Нет подключения к серверу. Проверьте интернет и попробуйте ещё раз.';
    }
    return 'Не удалось выполнить запрос. Попробуйте ещё раз.';
  }

  void _handleUnauthorized() {
    if (_loggingOut || user == null) return;
    api.closeWs();
    _snapshotRetry?.cancel();
    _snapshotRetry = null;
    _snapshotRetryCount = 0;
    user = null;
    pendingTotpToken = null;
    pendingTotpUser = null;
    _users.clear();
    _chats.clear();
    _members.clear();
    _messages.clear();
    error = 'Сессия истекла. Войдите снова.';
    unawaited(_persistSession());
    notifyListeners();
  }

  Future<void> _persistSession() async {
    final prefs = await SharedPreferences.getInstance();
    try {
      if (api.token != null) {
        await _secure.write(key: _tokenKey, value: api.token!);
      } else {
        await _secure.delete(key: _tokenKey);
      }
      await prefs.remove(_tokenKey); // на случай токена от старой версии
    } catch (_) { /* защищённое хранилище недоступно — сессия сбросится */ }
    if (user != null) {
      await prefs.setString(_userKey, user!.id);
      await prefs.setString(_userJsonKey, jsonEncode(user!.toJson()));
    } else {
      await prefs.remove(_userKey);
      await prefs.remove(_userJsonKey);
      await prefs.remove(_snapshotKey);
      await prefs.remove(_outboxKey);
    }
    await prefs.setString(_baseKey, api.baseUrl);
    await prefs.setString(_deviceKey, api.deviceId);
  }

  Future<void> login(String baseUrl, String username, String password) async {
    busy = true;
    error = null;
    notifyListeners();
    try {
      api.baseUrl = baseUrl;
      api.csrfToken = null;
      api.csrfCookie = null;
      pendingTotpToken = null;
      pendingTotpUser = null;
      user = await api.login(username, password);
      await _persistSession();
      await loadSnapshot();
      await _flushOutbox();
      _restartWs();
    } on TotpRequiredException catch (e) {
      pendingTotpToken = e.totpToken;
      pendingTotpUser = e.user;
      error = null;
    } catch (e) {
      error = _errorText(e);
    } finally {
      busy = false;
      booted = true;
      notifyListeners();
    }
  }

  Future<void> verifyTotp(String code) async {
    final token = pendingTotpToken;
    final pending = pendingTotpUser;
    if (token == null || pending == null || code.trim().isEmpty) return;
    busy = true;
    error = null;
    notifyListeners();
    try {
      user = await api.verifyTotp(userId: pending.id, code: code.trim(), totpToken: token);
      pendingTotpToken = null;
      pendingTotpUser = null;
      await _persistSession();
      await loadSnapshot();
      await _flushOutbox();
      _restartWs();
    } catch (e) {
      error = _errorText(e);
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  void _applySnapshot(Snapshot snap) {
    _users.clear();
    _chats.clear();
    _members.clear();
    _messages.clear();
    for (final u in snap.users) {
      _users[u.id] = u;
    }
    if (user != null) _users[user!.id] = user!;
    for (final c in snap.chats) {
      _chats[c.id] = c;
    }
    _members.addAll(snap.members);
    for (final m in snap.messages) {
      _messages[m.id] = m;
    }
  }

  Future<void> loadSnapshot() async {
    final snap = await api.fetchSnapshot();
    final pendingIds = await _outboxMessageIds();
    final pendingLocal = <String, MaxMessage>{
      for (final e in pendingIds)
        if (_messages[e] != null) e: _messages[e]!,
    };
    _applySnapshot(snap);
    for (final m in pendingLocal.values) {
      _messages.putIfAbsent(m.id, () => m);
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_snapshotKey, jsonEncode(snap.toJson()));
    } catch (_) { /* кэш необязателен */ }
    notifyListeners();
  }

  Future<List<Map<String, dynamic>>> _outboxLoad() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_outboxKey);
      if (raw == null || raw.isEmpty) return [];
      final arr = jsonDecode(raw);
      if (arr is! List) return [];
      return arr.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    } catch (_) { return []; }
  }

  Future<void> _outboxSave(List<Map<String, dynamic>> list) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final trimmed = list.length > 300 ? list.sublist(list.length - 300) : list;
      await prefs.setString(_outboxKey, jsonEncode(trimmed));
    } catch (_) { /* noop */ }
  }

  Future<Set<String>> _outboxMessageIds() async {
    final ids = <String>{};
    for (final e in await _outboxLoad()) {
      final op = e['op'];
      if (op is Map) {
        final id = op['id'] ?? (op['row'] is Map ? (op['row'] as Map)['id'] : null);
        if (id != null) ids.add(id.toString());
      }
    }
    return ids;
  }

  Future<void> _enqueueOutbox(Map<String, dynamic> op, Map<String, dynamic>? info) async {
    final list = await _outboxLoad();
    final signature = jsonEncode(op);
    list.removeWhere((e) => jsonEncode(e['op']) == signature);
    list.add({'op': op, 'info': info});
    await _outboxSave(list);
  }

  Future<void> _flushOutbox() async {
    if (_outboxFlushing || api.token == null) return;
    _outboxFlushing = true;
    try {
      final list = await _outboxLoad();
      if (list.isEmpty) return;
      final remaining = <Map<String, dynamic>>[];
      for (final e in list) {
        final op = e['op'];
        if (op is! Map) continue;
        final opMap = Map<String, dynamic>.from(op);
        final info = e['info'] is Map ? Map<String, dynamic>.from(e['info'] as Map) : null;
        try {
          await api.syncOp(opMap, info: info);
        } catch (err) {
          final status = err is ApiException ? err.status : 0;
          if (status >= 400 && status < 500 && status != 401 && status != 429) continue;
          remaining.add(e);
        }
      }
      await _outboxSave(remaining);
    } finally {
      _outboxFlushing = false;
    }
  }

  void _connectWs() {
    if (_wsStarted) return;
    _wsStarted = true;
    api.connectWs(
      onOp: _applyOp,
      onReady: () { _flushOutbox(); },
      onPresence: (online, lastSeen) {
        _online
          ..clear()
          ..addAll(online);
        _lastSeen
          ..clear()
          ..addAll(lastSeen);
        notifyListeners();
      },
    );
  }

  void _restartWs() {
    _wsStarted = false;
    api.closeWs();
    _connectWs();
  }

  void _applyOp(Map<String, dynamic> op) {
    final kind = op['kind']?.toString() ?? '';
    if (kind == 'msg.upsert' && op['row'] != null) {
      final m = MaxMessage.fromJson(Map<String, dynamic>.from(op['row'] as Map));
      _messages[m.id] = m;
      notifyListeners();
    } else if (kind == 'msg.delete') {
      final id = (op['id'] ?? (op['row'] as Map?)?['id'])?.toString();
      if (id != null && _messages.remove(id) != null) notifyListeners();
    } else if (kind == 'chat.upsert') {
      final row = op['row'] is Map ? Map<String, dynamic>.from(op['row'] as Map) : op;
      final chat = MaxChat.fromJson(row);
      if (chat.id.isNotEmpty) _chats[chat.id] = chat;
      final members = op['members'];
      if (members is List) {
        _members[chat.id] = members
            .whereType<Map>()
            .map((m) => str(m['user_id'] ?? m['id']))
            .where((id) => id.isNotEmpty)
            .toList();
      }
      notifyListeners();
    } else if (kind == 'chat.delete') {
      final id = str(op['chat_id'] ?? op['id'] ?? (op['row'] is Map ? (op['row'] as Map)['chat_id'] : null));
      if (id.isNotEmpty) {
        _chats.remove(id);
        _members.remove(id);
        _messages.removeWhere((_, m) => m.chatId == id);
        notifyListeners();
      }
    } else if (kind == 'member.add' || kind == 'member.remove') {
      final row = op['row'] is Map ? Map<String, dynamic>.from(op['row'] as Map) : op;
      final cid = str(row['chat_id']);
      final uid = str(row['user_id']);
      if (cid.isNotEmpty && uid.isNotEmpty) {
        final list = List<String>.from(_members[cid] ?? const []);
        if (kind == 'member.add') { if (!list.contains(uid)) list.add(uid); }
        else { list.remove(uid); }
        _members[cid] = list;
        notifyListeners();
      }
    } else if (kind == 'user.upsert' || kind == 'user.patch') {
      final row = op['row'] as Map?;
      if (row != null) {
        final u = MaxUser.fromJson(Map<String, dynamic>.from(row));
        _users[u.id] = u;
        notifyListeners();
      }
    }
  }

  // ---------- производные данные для UI ----------

  bool isOnline(String userId) => _online.contains(userId);
  int lastSeenOf(String userId) => _lastSeen[userId] ?? 0;

  MaxUser? userById(String id) => _users[id];

  /// Собеседник прямого чата: другой участник (не я).
  MaxUser? peerOf(MaxChat chat) {
    final ids = _members[chat.id] ?? const [];
    for (final id in ids) {
      if (id != user?.id) return _users[id];
    }
    return null;
  }

  String chatTitle(MaxChat chat) {
    if (chat.type != 'direct') return chat.title ?? 'Чат';
    final peer = peerOf(chat);
    if (peer == null) return 'Избранное';
    return peer.name;
  }

  List<MaxMessage> messagesOf(String chatId) {
    final list = _messages.values.where((m) => m.chatId == chatId).toList()
      ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
    return list;
  }

  MaxMessage? lastMessageOf(String chatId) {
    final list = messagesOf(chatId);
    return list.isEmpty ? null : list.last;
  }

  List<MaxChat> get chats {
    final list = _chats.values.toList()
      ..sort((a, b) {
        final ta = lastMessageOf(a.id)?.createdAt ?? 0;
        final tb = lastMessageOf(b.id)?.createdAt ?? 0;
        return tb.compareTo(ta);
      });
    return list;
  }

  Future<void> sendText(String chatId, String text) async {
    final me = user;
    if (me == null || text.trim().isEmpty) return;
    final msg = MaxMessage(
      id: const Uuid().v4(),
      chatId: chatId,
      senderId: me.id,
      kind: 'text',
      text: text,
      createdAt: DateTime.now().millisecondsSinceEpoch,
    );
    _messages[msg.id] = msg;
    notifyListeners();
    final op = {'kind': 'msg.upsert', 'row': msg.toRowJson()};
    final info = {
      'chatId': chatId,
      'senderId': me.id,
      'senderName': me.name,
      'preview': text,
      'kind': 'text',
    };
    try {
      await api.syncOp(op, info: info);
    } catch (err) {
      final status = err is ApiException ? err.status : 0;
      final permanent = status >= 400 && status < 500 && status != 401 && status != 429;
      if (!permanent) await _enqueueOutbox(op, info);
    }
  }

  Future<void> logout() async {
    _loggingOut = true;
    try {
      await api.logout(); // отзыв сессии на сервере, пока токен ещё жив
    } finally {
      _loggingOut = false;
    }
    _snapshotRetry?.cancel();
    _snapshotRetry = null;
    _snapshotRetryCount = 0;
    _wsStarted = false;
    api.closeWs();
    api.token = null;
    user = null;
    pendingTotpToken = null;
    pendingTotpUser = null;
    _users.clear();
    _chats.clear();
    _members.clear();
    _messages.clear();
    _online.clear();
    _lastSeen.clear();
    await _outboxSave(const []);
    await _persistSession();
    notifyListeners();
  }
}
