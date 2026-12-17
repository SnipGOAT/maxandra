import 'dart:convert';

/// Модели пилота — зеркало строк снапшота веба (src/lib/db.ts Row-типы).
/// Коэрсионы повторяют вебовые str()/num(): сервер может отдать null/числа.

String str(dynamic v) => v == null ? '' : v.toString();
int numInt(dynamic v) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  return int.tryParse((v ?? '').toString()) ?? 0;
}

class MaxUser {
  const MaxUser({
    required this.id,
    required this.name,
    required this.username,
    this.avatar,
    this.status = '',
    this.isAdmin = false,
  });

  final String id;
  final String name;
  final String username;
  final String? avatar;
  final String status;
  final bool isAdmin;

  factory MaxUser.fromJson(Map<String, dynamic> j) => MaxUser(
        id: str(j['id']),
        name: str(j['name']),
        username: str(j['username']),
        avatar: j['avatar']?.toString().isNotEmpty == true
            ? j['avatar'].toString()
            : null,
        status: str(j['status']),
        isAdmin: numInt(j['is_admin']) == 1,
      );

  String get initials {
    final parts = name.trim().split(RegExp(r'\s+')).where((s) => s.isNotEmpty);
    if (parts.isEmpty) return '?';
    return parts.take(2).map((s) => s[0].toUpperCase()).join();
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'username': username,
        'avatar': avatar,
        'status': status,
        'is_admin': isAdmin ? 1 : 0,
      };
}

class MaxChat {
  const MaxChat({
    required this.id,
    required this.type,
    this.title,
    this.avatar,
    this.createdBy = '',
  });

  final String id;
  final String type; // direct | group | channel
  final String? title;
  final String? avatar;
  final String createdBy;

  factory MaxChat.fromJson(Map<String, dynamic> j) => MaxChat(
        id: str(j['id']),
        type: str(j['type']),
        title: j['title']?.toString().isNotEmpty == true
            ? j['title'].toString()
            : null,
        avatar: j['avatar']?.toString().isNotEmpty == true
            ? j['avatar'].toString()
            : null,
        createdBy: str(j['created_by']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'type': type,
        'title': title,
        'avatar': avatar,
        'created_by': createdBy,
      };
}

class MaxMessage {
  const MaxMessage({
    required this.id,
    required this.chatId,
    required this.senderId,
    required this.kind,
    this.text = '',
    this.fileName,
    this.fileMime,
    this.fileRef,
    required this.createdAt,
    this.extra,
    this.edited = 0,
  });

  final String id;
  final String chatId;
  final String senderId;
  final String kind; // text | image | file | voice | video_circle | poll ...
  final String text;
  final String? fileName;
  final String? fileMime;
  final String? fileRef;
  final int createdAt;
  final String? extra;
  final int edited;

  factory MaxMessage.fromJson(Map<String, dynamic> j) => MaxMessage(
        id: str(j['id']),
        chatId: str(j['chat_id']),
        senderId: str(j['sender_id']),
        kind: str(j['kind']).isEmpty ? 'text' : str(j['kind']),
        text: str(j['text']),
        fileName: j['file_name']?.toString().isNotEmpty == true
            ? j['file_name'].toString()
            : null,
        fileMime: j['file_mime']?.toString(),
        fileRef: j['file_ref']?.toString().isNotEmpty == true
            ? j['file_ref'].toString()
            : null,
        createdAt: numInt(j['created_at']),
        extra: j['extra']?.toString(),
        edited: numInt(j['edited']),
      );

  Map<String, dynamic> toRowJson() => {
        'id': id,
        'chat_id': chatId,
        'sender_id': senderId,
        'kind': kind,
        'text': text,
        'file_name': fileName,
        'file_mime': fileMime,
        'file_data': null,
        'file_ref': fileRef,
        'created_at': createdAt,
        'reply_to': null,
        'edited': edited,
        'forwarded_from': null,
        'extra': extra,
      };

  Map<String, dynamic> toJson() => toRowJson();
}

class Snapshot {
  const Snapshot({
    required this.users,
    required this.chats,
    required this.members,
    required this.messages,
    this.ts = 0,
  });

  final List<MaxUser> users;
  final List<MaxChat> chats;

  /// chatId -> userIds
  final Map<String, List<String>> members;
  final List<MaxMessage> messages;
  final int ts;

  factory Snapshot.fromJson(Map<String, dynamic> j) {
    List<Map<String, dynamic>> rows(String key) => ((j[key] as List?) ?? [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final members = <String, List<String>>{};
    for (final m in rows('members')) {
      members.putIfAbsent(str(m['chat_id']), () => []).add(str(m['user_id']));
    }
    return Snapshot(
      users: rows('users').map(MaxUser.fromJson).toList(),
      chats: rows('chats').map(MaxChat.fromJson).toList(),
      members: members,
      messages: rows('messages').map(MaxMessage.fromJson).toList(),
      ts: numInt(j['ts']),
    );
  }

  Map<String, dynamic> toJson() => {
        'users': users.map((u) => u.toJson()).toList(),
        'chats': chats.map((c) => c.toJson()).toList(),
        'members': [
          for (final e in members.entries)
            for (final uid in e.value) {'chat_id': e.key, 'user_id': uid},
        ],
        'messages': messages.map((m) => m.toJson()).toList(),
        'ts': ts,
      };
}

/// thumbFileId из extra (фаза A7 веба): отдельная миниатюра файлом.
String? thumbFileIdOf(MaxMessage m) {
  final raw = m.extra;
  if (raw == null || raw.isEmpty) return null;
  try {
    final v = (jsonDecode(raw) as Map<String, dynamic>)['thumbFileId'];
    return v?.toString().isNotEmpty == true ? v.toString() : null;
  } catch (_) {
    return null;
  }
}
