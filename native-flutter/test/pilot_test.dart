import 'package:flutter_test/flutter_test.dart';
import 'package:maxandra_native/models.dart';
import 'package:maxandra_native/theme.dart';

void main() {
  test('все 5 тем имеют токены и градиент акцента', () {
    expect(MaxTheme.all.length, 5);
    for (final t in MaxTheme.all) {
      expect(t.accGrad.colors.length, 2);
      expect(t.glassGrad.colors.length, 2);
      expect(t.waveOpacity, inInclusiveRange(0.4, 0.7));
    }
  });

  test('MaxUser initials и парсинг из JSON снапшота', () {
    final u = MaxUser.fromJson({
      'id': 'u1',
      'name': 'Тест Боб',
      'username': 'bob_test1',
      'is_admin': 0,
    });
    expect(u.initials, 'ТБ');
    expect(u.isAdmin, isFalse);
  });

  test('Snapshot парсит сообщения и thumbFileId', () {
    final snap = Snapshot.fromJson({
      'users': [
        {'id': 'u1', 'name': 'Алиса', 'username': 'alice'}
      ],
      'chats': [
        {'id': 'c1', 'type': 'direct'}
      ],
      'members': [
        {'chat_id': 'c1', 'user_id': 'u1'}
      ],
      'messages': [
        {
          'id': 'm1',
          'chat_id': 'c1',
          'sender_id': 'u1',
          'kind': 'image',
          'file_ref': 'file-main',
          'created_at': 123,
          'extra': '{"size":10,"thumbFileId":"file-thumb"}',
        }
      ],
      'ts': 999,
    });
    expect(snap.chats.single.id, 'c1');
    expect(snap.members['c1'], ['u1']);
    expect(thumbFileIdOf(snap.messages.single), 'file-thumb');
  });

  test('Snapshot toJson/fromJson сохраняет кэш офлайн-режима', () {
    final snap = Snapshot(
      users: const [MaxUser(id: 'u1', name: 'Алиса', username: 'alice')],
      chats: const [MaxChat(id: 'c1', type: 'direct')],
      members: const {
        'c1': ['u1']
      },
      messages: [
        MaxMessage(
          id: 'm1',
          chatId: 'c1',
          senderId: 'u1',
          kind: 'text',
          text: 'привет',
          createdAt: 123,
        ),
      ],
      ts: 999,
    );
    final copy = Snapshot.fromJson(snap.toJson());
    expect(copy.users.single.name, 'Алиса');
    expect(copy.chats.single.id, 'c1');
    expect(copy.members['c1'], ['u1']);
    expect(copy.messages.single.text, 'привет');
    expect(copy.ts, 999);
  });
}
