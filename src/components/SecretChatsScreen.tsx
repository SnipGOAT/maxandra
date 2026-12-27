import { useMemo } from "react";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { IconBack, IconShield, IconTrash } from "./ui";

import { translate as __t } from "../lib/i18n";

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
    pushToast("success", __t("Автоудаление отключено"));
  };

  const ttlText = (ttl: number) => {
    if (!ttl || ttl <= 0) return __t("Без таймера");
    if (ttl < 60) return __t("{0} сек", { 0: ttl });
    if (ttl < 3600) return __t("{0} мин", { 0: Math.round(ttl / 60) });
    if (ttl < 86400) return __t("{0} ч", { 0: Math.round(ttl / 3600) });
    return __t("{0} дн", { 0: Math.round(ttl / 86400) });
  };

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} aria-label={__t("Назад в настройки")} title={__t("Назад в настройки")} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)] cursor-pointer">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">{__t("Чаты с автоудалением")}</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        <div className="px-2">
          <div className="flex items-center gap-2">
            <IconShield size={18} className="text-[var(--danger)]" />
            <span className="text-[13px] font-medium text-[var(--tx-dim)]">{__t("Чаты с таймером самоуничтожения")}</span>
          </div>
          <div className="text-[11px] text-[var(--tx-dim)] mt-1">
            {__t("Сообщения в этих чатах автоматически удаляются с сервера по истечении таймера. Сквозного E2E-шифрования нет.")}</div>
        </div>

        {chats.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <div className="text-[13px] mb-2">{__t("Нет чатов с автоудалением")}</div>
            <div className="text-[11px] text-[var(--tx-dim)]">{__t("Создайте такой чат в профиле пользователя")}</div>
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
                  title={__t("Открыть переписку")}
                >
                  <span className="block text-[13px] font-medium text-[var(--tx)] truncate">
                    {meta.other ? db.displayName(meta.other) : __t("Личный чат")}
                  </span>
                  <span className="text-[11px] text-[var(--tx-dim)] flex items-center gap-1">
                    <span>{__t("Автоудаление")}</span>
                    <span>·</span>
                    <span>{ttlText(meta.autoDeleteTimer)}</span>
                  </span>
                </button>
                <button
                  onClick={() => disableAutoDelete(item.id)}
                  aria-label={__t("Отключить автоудаление")}
                  title={__t("Отключить автоудаление")}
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
