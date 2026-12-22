import { useMemo } from "react";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { IconBack, IconShield, IconTrash } from "./ui";

/* Реальные личные чаты с включённым таймером автоудаления (chats.auto_delete_timer).
   Раньше экран читал отдельную таблицу secret_chats, не связанную с перепиской. */
export default function SecretChatsScreen({ onClose, userId }: { onClose: () => void; userId: string }) {
  const { openChat, tick, pushToast } = useApp();
  const chats = useMemo(() => {
    return db.listChats(userId)
      .filter((c) => c.type === "direct")
      .map((c) => ({ item: c, meta: db.getChatMeta(c.id, userId) }))
      .filter((x): x is { item: db.ChatListItem; meta: db.ChatMeta } => !!x.meta && x.meta.autoDeleteTimer > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, tick]);

  const disableAutoDelete = (chatId: string) => {
    db.updateChatMeta(chatId, { autoDeleteTimer: 0 });
    pushToast("success", "Автоудаление отключено");
  };

  const ttlText = (ttl: number) => {
    if (!ttl || ttl <= 0) return "Без таймера";
    if (ttl < 60) return `${ttl} сек`;
    if (ttl < 3600) return `${Math.round(ttl / 60)} мин`;
    if (ttl < 86400) return `${Math.round(ttl / 3600)} ч`;
    return `${Math.round(ttl / 86400)} дн`;
  };

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} aria-label="Назад в настройки" title="Назад в настройки" className="glass p-2 rounded-lg hover:bg-[var(--g-hover)] cursor-pointer">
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
            Сообщения в этих чатах автоматически удаляются с сервера по истечении таймера. Сквозного E2E-шифрования нет.
          </div>
        </div>

        {chats.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <div className="text-[13px] mb-2">Нет чатов с автоудалением</div>
            <div className="text-[11px] text-[var(--tx-dim)]">Создайте такой чат в профиле пользователя</div>
          </div>
        ) : (
          <div className="space-y-2">
            {chats.map(({ item, meta }) => (
              <div key={item.id} className="glass-flat p-3 rounded-xl flex items-center gap-3 border border-[var(--g-border)]">
                <div className="w-10 h-10 rounded-lg bg-[var(--g-hover)] flex items-center justify-center shrink-0">
                  <IconShield size={16} className="text-[var(--danger)]" />
                </div>
                <button
                  onClick={() => { openChat(item.id); onClose(); }}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                  title="Открыть переписку"
                >
                  <span className="block text-[13px] font-medium text-[var(--tx)] truncate">
                    {meta.other ? db.displayName(meta.other) : "Личный чат"}
                  </span>
                  <span className="text-[11px] text-[var(--tx-dim)] flex items-center gap-1">
                    <span>Автоудаление</span>
                    <span>·</span>
                    <span>{ttlText(meta.autoDeleteTimer)}</span>
                  </span>
                </button>
                <button
                  onClick={() => disableAutoDelete(item.id)}
                  aria-label="Отключить автоудаление"
                  title="Отключить автоудаление"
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
