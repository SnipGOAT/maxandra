import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';

import 'api.dart';
import 'models.dart';

const _tokenKey = 'maxandra.token';
const _userKey = 'maxandra.sessionUser';
const _baseKey = 'maxandra.baseUrl';
/// JWT храним в защищённом хранилище ОС (Keychain/Keystore), не в plain prefs.
const _secure = FlutterSecureStorage();

/// Стор пилота: in-memory состояние из снапшота + живые WS-операции.
/// Персистентность (drift/SQLite) — следующий шаг после пилота; здесь токен
/// переживает перезапуск (shared_preferences), данные — нет.
class MessengerStore extends ChangeNotifier {
  MessengerStore({String? initialBaseUrl})
      : api = ApiClient(baseUrl: initialBaseUrl ?? defaultBaseUrl);

  static const defaultBaseUrl = 'http://localhost:8080';

  final ApiClient api;
  MaxUser? user;
  bool booted = false;
  bool busy = false;
  String? error;

  final Map<String, MaxUser> _users = {};
  final Map<String, MaxChat> _chats = {};
  final Map<String, List<String>> _members = {};
  final Map<String, MaxMessage> _messages = {}; // id -> message
  final Set<String> _online = {};
  final Map<String, int> _lastSeen = {};

  static Future<MessengerStore> restore() async {
    final prefs = await SharedPreferences.getInstance();
    final base = prefs.getString(_baseKey) ?? defaultBaseUrl;
    final store = MessengerStore(initialBaseUrl: base);
    String? token;
    try { token = await _secure.read(key: _tokenKey); } catch (_) { token = null; }
    if (token != null) {
      store.api.token = token;
      try {
        await store.loadSnapshot();
        store._connectWs();
      } catch (_) {
        store.api.token = null;
      }
    }
    store.booted = true;
    store.notifyListeners();
    return store;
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
    if (user != null) await prefs.setString(_userKey, user!.id);
    await prefs.setString(_baseKey, api.baseUrl);
  }

  Future<void> login(String baseUrl, String username, String password) async {
    busy = true;
    error = null;
    notifyListeners();
    try {
      api.baseUrl = baseUrl;
      api.csrfToken = null;
      api.csrfCookie = null;
      user = await api.login(username, password);
      await _persistSession();
      await loadSnapshot();
      _connectWs();
    } catch (e) {
      error = e is ApiException ? e.message : e.toString();
    } finally {
      busy = false;
      booted = true;
      notifyListeners();
    }
  }

  Future<void> loadSnapshot() async {
    final snap = await api.fetchSnapshot();
    for (final u in snap.users) {
      _users[u.id] = u;
    }
    if (user != null) _users[user!.id] = user!;
    for (final c in snap.chats) {
      _chats[c.id] = c;
    }
    _members
      ..clear()
      ..addAll(snap.members);
    for (final m in snap.messages) {
      _messages[m.id] = m;
    }
    notifyListeners();
  }

  void _connectWs() {
    api.connectWs(
      onOp: _applyOp,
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

  void _applyOp(Map<String, dynamic> op) {
    final kind = op['kind']?.toString() ?? '';
    if (kind == 'msg.upsert' && op['row'] != null) {
      final m = MaxMessage.fromJson(Map<String, dynamic>.from(op['row'] as Map));
      _messages[m.id] = m;
      notifyListeners();
    } else if (kind == 'msg.delete') {
      final id = (op['id'] ?? (op['row'] as Map?)?['id'])?.toString();
      if (id != null && _messages.remove(id) != null) notifyListeners();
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
    try {
      await api.syncOp(
        {'kind': 'msg.upsert', 'row': msg.toRowJson()},
        info: {
          'chatId': chatId,
          'senderId': me.id,
          'senderName': me.name,
          'preview': text,
          'kind': 'text',
        },
      );
    } catch (_) {
      // Пилот: без outbox сообщение остаётся локально; повторная отправка —
      // следующим шагом (паритет с web-outbox).
    }
  }

  Future<void> logout() async {
    await api.logout(); // отзыв сессии на сервере, пока токен ещё жив
    api.closeWs();
    api.token = null;
    user = null;
    _users.clear();
    _chats.clear();
    _members.clear();
    _messages.clear();
    await _persistSession();
    notifyListeners();
  }
}
