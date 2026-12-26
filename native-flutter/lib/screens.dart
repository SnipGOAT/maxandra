import 'package:material_ui/material_ui.dart';

import 'glass.dart';
import 'models.dart';
import 'store.dart';
import 'theme.dart';

String _fmtTime(int ms) {
  final d = DateTime.fromMillisecondsSinceEpoch(ms);
  final h = d.hour.toString().padLeft(2, '0');
  final m = d.minute.toString().padLeft(2, '0');
  return '$h:$m';
}

class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key, required this.store});
  final MessengerStore store;

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  final _base = TextEditingController(text: MessengerStore.defaultBaseUrl);
  final _login = TextEditingController();
  final _pass = TextEditingController();
  final _totp = TextEditingController();

  @override
  void dispose() {
    _base.dispose();
    _login.dispose();
    _pass.dispose();
    _totp.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = MaxTheme.of(context);
    return ListenableBuilder(
      listenable: widget.store,
      builder: (context, _) {
        final s = widget.store;
        return Scaffold(
          body: LiquidBackground(
            child: Center(
              child: SingleChildScrollView(
                padding: const EdgeInsets.all(20),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 420),
                  child: GlassPanel(
                    deep: true,
                    radius: 28,
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          'MAXandra',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 26,
                            fontWeight: FontWeight.w800,
                            color: t.tx,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Пилот нативного клиента (Flutter)',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: t.txDim, fontSize: 13),
                        ),
                        const SizedBox(height: 20),
                        TextField(
                          controller: _base,
                          style: TextStyle(color: t.tx),
                          decoration: const InputDecoration(
                            labelText: 'Адрес сервера',
                            hintText: 'Например: https://maxandra-snipgoat.mia0.amvera.tech',
                          ),
                        ),
                        const SizedBox(height: 12),
                        TextField(
                          controller: _login,
                          style: TextStyle(color: t.tx),
                          decoration: const InputDecoration(labelText: 'Логин'),
                        ),
                        const SizedBox(height: 12),
                        TextField(
                          controller: _pass,
                          obscureText: true,
                          style: TextStyle(color: t.tx),
                          decoration: const InputDecoration(labelText: 'Пароль'),
                        ),
                        if (s.pendingTotpToken != null) ...[
                          const SizedBox(height: 12),
                          TextField(
                            controller: _totp,
                            keyboardType: TextInputType.number,
                            maxLength: 6,
                            style: TextStyle(color: t.tx),
                            decoration: const InputDecoration(
                              labelText: 'Код 2FA',
                              hintText: '6 цифр из приложения-аутентификатора',
                            ),
                          ),
                        ],
                        if (s.error != null) ...[
                          const SizedBox(height: 12),
                          Text(s.error!,
                              style: const TextStyle(color: Color(0xFFFF5C7A))),
                        ],
                        const SizedBox(height: 18),
                        FilledButton(
                          onPressed: s.busy
                              ? null
                              : () => s.pendingTotpToken != null
                                  ? s.verifyTotp(_totp.text)
                                  : s.login(
                                      _base.text.trim(),
                                      _login.text.trim(),
                                      _pass.text,
                                    ),
                          style: FilledButton.styleFrom(
                            backgroundColor: t.acc,
                            foregroundColor: t.accInk,
                            padding: const EdgeInsets.symmetric(vertical: 14),
                          ),
                          child: s.busy
                              ? const SizedBox(
                                  height: 18,
                                  width: 18,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                )
                              : Text(s.pendingTotpToken != null ? 'Подтвердить код' : 'Войти'),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class ChatsScreen extends StatelessWidget {
  const ChatsScreen({super.key, required this.store});
  final MessengerStore store;

  @override
  Widget build(BuildContext context) {
    final t = MaxTheme.of(context);
    return ListenableBuilder(
      listenable: store,
      builder: (context, _) {
        final chats = store.chats;
        return Scaffold(
          body: LiquidBackground(
            child: SafeArea(
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
                    child: Row(
                      children: [
                        Text('Чаты',
                            style: TextStyle(
                                fontSize: 24,
                                fontWeight: FontWeight.w800,
                                color: t.tx)),
                        const Spacer(),
                        IconButton(
                          onPressed: store.logout,
                          icon: Icon(Icons.logout, color: t.txDim),
                          tooltip: 'Выйти',
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    child: chats.isEmpty
                        ? Center(
                            child: Text('Нет чатов',
                                style: TextStyle(color: t.txDim)))
                        : ListView.builder(
                            itemCount: chats.length,
                            itemBuilder: (context, i) {
                              final chat = chats[i];
                              final title = store.chatTitle(chat);
                              final peer = store.peerOf(chat);
                              final last = store.lastMessageOf(chat.id);
                              final online =
                                  peer != null && store.isOnline(peer.id);
                              return InkWell(
                                onTap: () => Navigator.of(context).push(
                                  MaterialPageRoute(
                                    builder: (_) =>
                                        ChatScreen(store: store, chat: chat),
                                  ),
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 12, vertical: 5),
                                  child: GlassChip(
                                    padding: const EdgeInsets.symmetric(
                                        horizontal: 12, vertical: 10),
                                    child: Row(
                                      children: [
                                        CircleAvatar(
                                          radius: 24,
                                          backgroundColor: t.acc2,
                                          child: Text(
                                            peer?.initials ??
                                                title.characters.first,
                                            style: TextStyle(
                                                color: t.accInk,
                                                fontWeight: FontWeight.w700),
                                          ),
                                        ),
                                        const SizedBox(width: 12),
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                              Text(title,
                                                  maxLines: 1,
                                                  overflow: TextOverflow.ellipsis,
                                                  style: TextStyle(
                                                      color: t.tx,
                                                      fontWeight: FontWeight.w600,
                                                      fontSize: 15)),
                                              const SizedBox(height: 2),
                                              Text(
                                                last?.text.isNotEmpty == true
                                                    ? last!.text
                                                    : (last != null
                                                        ? 'Вложение'
                                                        : ''),
                                                maxLines: 1,
                                                overflow: TextOverflow.ellipsis,
                                                style: TextStyle(
                                                    color: t.txDim, fontSize: 13),
                                              ),
                                            ],
                                          ),
                                        ),
                                        if (online)
                                          Container(
                                            width: 10,
                                            height: 10,
                                            decoration: const BoxDecoration(
                                              color: Color(0xFF34D399),
                                              shape: BoxShape.circle,
                                            ),
                                          ),
                                        if (last != null) ...[
                                          const SizedBox(width: 8),
                                          Text(_fmtTime(last.createdAt),
                                              style: TextStyle(
                                                  color: t.txFaint, fontSize: 12)),
                                        ],
                                      ],
                                    ),
                                  ),
                                ),
                              );
                            },
                          ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.store, required this.chat});
  final MessengerStore store;
  final MaxChat chat;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _text = TextEditingController();
  final _scroll = ScrollController();

  @override
  void dispose() {
    _text.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _send() {
    final v = _text.text;
    if (v.trim().isEmpty) return;
    _text.clear();
    widget.store.sendText(widget.chat.id, v);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.animateTo(
          _scroll.position.maxScrollExtent,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOut,
        );
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = MaxTheme.of(context);
    final store = widget.store;
    final meId = store.user?.id;
    return Scaffold(
      body: LiquidBackground(
        child: SafeArea(
          child: ListenableBuilder(
            listenable: store,
            builder: (context, _) {
              final messages = store.messagesOf(widget.chat.id);
              return Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(8, 10, 16, 8),
                    child: Row(
                      children: [
                        IconButton(
                          onPressed: () => Navigator.of(context).pop(),
                          icon: Icon(Icons.arrow_back, color: t.tx),
                        ),
                        Text(
                          store.chatTitle(widget.chat),
                          style: TextStyle(
                              color: t.tx,
                              fontSize: 17,
                              fontWeight: FontWeight.w700),
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    child: ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.symmetric(
                          horizontal: 12, vertical: 8),
                      itemCount: messages.length,
                      itemBuilder: (context, i) {
                        final m = messages[i];
                        final mine = m.senderId == meId;
                        final label = m.kind == 'text'
                            ? m.text
                            : (m.fileName ?? 'Вложение');
                        return Align(
                          alignment:
                              mine ? Alignment.centerRight : Alignment.centerLeft,
                          child: Container(
                            constraints: BoxConstraints(
                              maxWidth: MediaQuery.of(context).size.width * 0.78,
                            ),
                            margin: const EdgeInsets.symmetric(vertical: 3),
                            padding: const EdgeInsets.symmetric(
                                horizontal: 12, vertical: 8),
                            decoration: BoxDecoration(
                              gradient: mine ? t.accGrad : null,
                              color: mine ? null : t.bg1.withValues(alpha: 0.92),
                              borderRadius: BorderRadius.circular(18),
                              border: Border.all(color: t.glassBorder),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                if (m.kind == 'image' && m.fileRef != null)
                                  ClipRRect(
                                    borderRadius: BorderRadius.circular(12),
                                    child: Image.network(
                                      store.api
                                          .fileUrl(thumbFileIdOf(m) ?? m.fileRef!)
                                          .toString(),
                                      headers: {
                                        'Authorization':
                                            'Bearer ${store.api.token ?? ''}'
                                      },
                                      width: 220,
                                      fit: BoxFit.cover,
                                      errorBuilder: (_, _, _) => const SizedBox(
                                        height: 60,
                                        child: Center(
                                            child: Icon(Icons.image_not_supported_outlined)),
                                      ),
                                    ),
                                  ),
                                if (label.isNotEmpty) ...[
                                  if (m.kind == 'image')
                                    const SizedBox(height: 6),
                                  Text(label,
                                      style: TextStyle(
                                          color: mine ? t.accInk : t.tx,
                                          fontSize: 15)),
                                ],
                                const SizedBox(height: 2),
                                Text(_fmtTime(m.createdAt),
                                    style: TextStyle(
                                        color: mine
                                            ? t.accInk.withValues(alpha: 0.7)
                                            : t.txFaint,
                                        fontSize: 11)),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 6, 12, 12),
                    child: GlassPanel(
                      radius: 24,
                      padding: const EdgeInsets.symmetric(
                          horizontal: 8, vertical: 4),
                      child: Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: _text,
                              style: TextStyle(color: t.tx),
                              decoration: const InputDecoration(
                                hintText: 'Сообщение…',
                                border: InputBorder.none,
                              ),
                              onSubmitted: (_) => _send(),
                            ),
                          ),
                          IconButton(
                            onPressed: _send,
                            icon: Icon(Icons.send, color: t.acc),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}
