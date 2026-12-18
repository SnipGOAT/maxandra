import { useEffect, useState } from "react";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { IconBack, IconShield, IconTrash } from "./ui";

/* Экран секретных чатов. ВНИМАНИЕ: полноценного E2E-шифрования сообщений пока нет —
   секретные чаты сейчас являются organisational списками с таймером; сообщения
   проходят обычный серверный путь. Не вводите пользователей в заблуждение. */
export default function SecretChatsScreen({ onClose, userId }: { onClose: () => void; userId: string }) {
  const { openChat } = useApp();
  const [chats, setChats] = useState<db.SecretChatRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await net.apiSecretChats();
        if (!mounted) return;
        setChats((Array.isArray(res?.secretChats) ? res.secretChats : []) as db.SecretChatRow[]);
      } catch { /* ignored */ } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [userId]);

  const deleteSecret = async (id: string) => {
    await net.apiDeleteSecretChat(id);
    setChats(chats.filter((c) => c.id !== id));
  };

  const ttlText = (ttl: number) => {
    if (!ttl || ttl <= 0) return "Без таймера";
    if (ttl < 60) return `${ttl} сек`;
    if (ttl < 3600) return `${Math.round(ttl / 60)} мин`;
    return `${Math.round(ttl / 3600)} ч`;
  };

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)]">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">Чаты с автоудалением</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        <div className="px-2">
          <div className="flex items-center gap-2">
            <IconShield size={18} className="text-[var(--danger)]" />
            <span className="text-[13px] font-medium text-[var(--tx-dim)]">Чаты с таймером самоуничтожения</span>
          </div>
          <div className="text-[11px] text-[var(--tx-dim)] mt-1">
            Это чаты с автоматическим удалением сообщений через час (сквозного E2E-шифрования нет — сообщения хранятся на сервере, как в обычных чатах).
          </div>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <div className="text-[13px]">Загрузка…</div>
          </div>
        ) : chats.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <div className="text-[13px] mb-2">Нет чатов с автоудалением</div>
            <div className="text-[11px] text-[var(--tx-dim)]">Создайте такой чат в профиле пользователя</div>
          </div>
        ) : (
          <div className="space-y-2">
            {chats.map((chat) => (
              <div
                key={chat.id}
                className="glass-flat p-3 rounded-xl flex items-center gap-3 border border-[var(--g-border)]"
              >
                <div className="w-10 h-10 rounded-lg bg-[var(--g-hover)] flex items-center justify-center shrink-0">
                  <IconShield size={16} className="text-[var(--danger)]" />
                </div>
                <button
                  onClick={() => { const cid = db.openDirectChat(userId, chat.peer_id); openChat(cid); onClose(); }}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                  title="Открыть переписку"
                >
                  <span className="block text-[13px] font-medium text-[var(--tx)]">Чат с автоудалением</span>
                  <span className="text-[11px] text-[var(--tx-dim)] flex items-center gap-1">
                    <span>{chat.state}</span>
                    <span>·</span>
                    <span>{ttlText(chat.ttl)}</span>
                  </span>
                </button>
                <button
                  onClick={() => deleteSecret(chat.id)}
                  className="glass p-1.5 rounded hover:bg-[var(--g-hover)] text-[var(--tx-dim)]"
                >
                  <IconTrash size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
