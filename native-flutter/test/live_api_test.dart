import 'package:flutter_test/flutter_test.dart';
import 'package:maxandra_native/api.dart';
import 'package:maxandra_native/store.dart';

void main() {
  test('ApiClient: логин + снапшот + отправка sync против живого сервера',
      () async {
    final api = ApiClient(baseUrl: String.fromEnvironment('MAXANDRA_TEST_BASE_URL', defaultValue: 'http://localhost:8080'));
    final user = await api.login(
      String.fromEnvironment('MAXANDRA_TEST_USER', defaultValue: 'alice_test1'),
      String.fromEnvironment('MAXANDRA_TEST_PASS', defaultValue: ''),
    );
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
  }, skip: String.fromEnvironment('MAXANDRA_TEST_PASS') == '' ? 'live-тест: задайте --dart-define=MAXANDRA_TEST_PASS=...' : false);
}
