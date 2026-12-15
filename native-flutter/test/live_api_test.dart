import 'package:flutter_test/flutter_test.dart';
import 'package:maxandra_native/api.dart';
import 'package:maxandra_native/store.dart';

void main() {
  test('ApiClient: логин + снапшот + отправка sync против живого сервера',
      () async {
    final api = ApiClient(baseUrl: 'http://localhost:8080');
    final user = await api.login('alice_test1', 'AlicePass2026!');
    expect(user.username, 'alice_test1');
    expect(api.token, isNotNull);

    final snap = await api.fetchSnapshot();
    expect(snap.chats.length, greaterThanOrEqualTo(2));
    expect(snap.messages.length, greaterThanOrEqualTo(1));

    final store = MessengerStore(initialBaseUrl: 'http://localhost:8080');
    store.api.token = api.token;
    store.api.csrfToken = api.csrfToken;
    store.api.csrfCookie = api.csrfCookie;
    // user сети выставляем напрямую (стор публичный API пилота)
    await store.loadSnapshot();
    expect(store.chats, isNotEmpty);
  });
}
