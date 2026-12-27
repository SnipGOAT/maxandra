import { useEffect, useState } from "react";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { IconBack, IconBan, IconSearch } from "./ui";

import { translate as __t } from "../lib/i18n";

/* Экран заблокированных пользователей. */
export default function BlockedUsersScreen({ onClose, userId }: { onClose: () => void; userId: string }) {
  const { pushToast } = useApp();
  const [blocked, setBlocked] = useState<db.BlockedUserRow[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await net.apiBlockedUsers();
        if (!mounted) return;
        setBlocked((Array.isArray(res?.blocked) ? res.blocked : []) as db.BlockedUserRow[]);
      } catch { /* ignored */ } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [userId]);

  const unblock = async (targetId: string) => {
    if (net.isServer()) {
      try {
        await net.apiUnblockUser(targetId);
      } catch (e) {
        pushToast("error", __t("Не удалось разблокировать"), e instanceof Error ? e.message : undefined);
        return;
      }
    }
    /* и локальную таблицу: ChatView проверяет блокировку через db.isBlocked,
       без этого композер оставался заблокированным после разблокировки */
    db.unblockUser(userId, targetId);
    setBlocked(blocked.filter((b) => b.blocked_user_id !== targetId));
  };

  const displayName = (b: db.BlockedUserRow) => db.getContactName(b.blocked_user_id) || b.name || b.username || b.blocked_user_id;
  const filtered = blocked.filter((b) => {
    if (!query) return true;
    const q = query.toLowerCase();
    return displayName(b).toLowerCase().includes(q) || String(b.username || "").toLowerCase().includes(q) || b.blocked_user_id.toLowerCase().includes(q);
  });

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} aria-label={__t("Назад в настройки")} title={__t("Назад в настройки")} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)] cursor-pointer">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">{__t("Заблокированные")}</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Поиск */}
        <div className="glass p-2 rounded-lg border border-[var(--g-border)]">
          <div className="flex items-center gap-2">
            <IconSearch size={18} className="text-[var(--tx-dim)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={__t("Поиск по блокировкам…")}
              className="flex-1 bg-transparent border-none text-[13px] text-[var(--tx)] focus:outline-none"
            />
          </div>
        </div>

        {/* Список */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <div className="text-[13px]">{__t("Загрузка…")}</div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <div className="text-[13px] mb-2">{__t("Нет заблокированных пользователей")}</div>
            <div className="text-[11px] text-[var(--tx-dim)]">{__t("Заблокированные пользователи не смогут вам писать")}</div>
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((b) => (
              <div
                key={b.blocked_user_id}
                className="glass-flat p-3 rounded-xl flex items-center justify-between border border-[var(--g-border)]"
              >
                <div className="flex items-center gap-3 flex-1">
                  <div className="w-9 h-9 rounded-full bg-[var(--g-panel)] flex items-center justify-center">
                    <IconBan size={16} className="text-[var(--tx-dim)]" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium text-[var(--tx)] truncate" title={String(b.blocked_user_id)}>
                      {displayName(b)}
                    </div>
                    <div className="text-[11px] text-[var(--tx-dim)]">
                      {b.username ? ("@" + b.username) : " "} {__t("Заблокирован")}</div>
                  </div>
                </div>
                <button
                  onClick={() => unblock(b.blocked_user_id)}
                  className="glass px-3 py-1.5 rounded text-[12px] font-medium text-[var(--success)] hover:bg-[var(--g-hover)]"
                >
                  {__t("Разблокировать")}</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
