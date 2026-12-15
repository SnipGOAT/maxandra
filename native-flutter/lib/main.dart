import 'package:material_ui/material_ui.dart';

import 'screens.dart';
import 'store.dart';
import 'theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final store = await MessengerStore.restore();
  runApp(MaxandraPilotApp(store: store));
}

/// Пилот C1: нативный клиент MAXandra без WebView (Flutter).
/// Тёмная тема midnight по умолчанию; переключатель тем — в Settings
/// следующего этапа паритета, дизайн-токены всех 5 тем уже в theme.dart.
class MaxandraPilotApp extends StatefulWidget {
  const MaxandraPilotApp({super.key, required this.store});
  final MessengerStore store;

  @override
  State<MaxandraPilotApp> createState() => _MaxandraPilotAppState();
}

class _MaxandraPilotAppState extends State<MaxandraPilotApp> {
  @override
  Widget build(BuildContext context) {
    final theme = MaxTheme.midnight;
    return MaterialApp(
      title: 'MAXandra',
      debugShowCheckedModeBanner: false,
      theme: maxThemeData(theme),
      home: ListenableBuilder(
        listenable: widget.store,
        builder: (context, _) {
          if (widget.store.user == null) {
            return AuthScreen(store: widget.store);
          }
          return ChatsScreen(store: widget.store);
        },
      ),
    );
  }
}
