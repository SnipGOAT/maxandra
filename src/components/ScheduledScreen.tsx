import { useEffect, useState } from "react";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { IconBack, IconClock, IconTrash, Spinner } from "./ui";

import { translate as __t } from "../lib/i18n";
import { uiLocale } from "../lib/utils";

/* Экран запланированных сообщений для конкретного чата.
   Реальная схема — extra.scheduledAt в таблице messages (табличная
   scheduled_messages никем не заполняется и здесь не используется). */
export default function ScheduledScreen({
  chatId,
  onClose,
  userId,
}: { chatId: string; onClose: () => void; userId: string }) {
  const { tick } = useApp();
  const [scheduled, setScheduled] = useState<db.MessageRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    try {
      const rows = db.listPendingScheduled(chatId).filter((m) => m.sender_id === userId);
      if (mounted) setScheduled(rows);
    } catch { /* noop */ } finally {
      if (mounted) setLoading(false);
    }
    return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, userId, tick]);

  const deleteScheduled = (id: string) => {
    db.deleteMessage(id);
    setScheduled((prev) => prev.filter((s) => s.id !== id));
  };

  const formatTime = (ts: number) => new Date(ts).toLocaleString(uiLocale(), {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} aria-label={__t("Назад в настройки")} title={__t("Назад в настройки")} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)] cursor-pointer">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">{__t("Отложенные сообщения")}</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <Spinner size={24} className="text-[var(--acc)] mb-2" />
            <div>{__t("Загрузка…")}</div>
          </div>
        ) : scheduled.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <div className="text-[13px] mb-2">{__t("Нет запланированных сообщений")}</div>
            <div className="text-[11px] text-[var(--tx-dim)]">{__t("Сообщения, запланированные на будущее, появятся здесь")}</div>
          </div>
        ) : (
          <div className="space-y-2">
            {scheduled.map((msg) => (
              <div
                key={msg.id}
                className="glass p-3 rounded-xl flex items-center gap-3 border border-[var(--g-border)]"
              >
                <div className="w-10 h-10 rounded-lg bg-[var(--g-panel)] flex items-center justify-center">
                  <IconClock size={16} className="text-[var(--tx-dim)]" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] text-[var(--tx)] truncate">{msg.text || `[${msg.kind}]`}</div>
                  <div className="text-[11px] text-[var(--tx-dim)]">{formatTime(db.parseExtra(msg).scheduledAt ?? msg.created_at)}</div>
                </div>
                <button
                  onClick={() => deleteScheduled(msg.id)}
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
