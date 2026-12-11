import { useEffect, useState } from "react";
import * as net from "../lib/net";
import { IconBack, IconShield, IconTrash } from "./ui";

/* Экран активных сессий: устройства пользователя (сервер определяет платформу
   и тип клиента — приложение/браузер — при входе, см. deviceName на сервере). */
export default function ActiveSessionsScreen({ onClose, userId }: { onClose: () => void; userId: string }) {
  const [sessions, setSessions] = useState<net.SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await net.apiSessions();
        if (!mounted) return;
        setSessions(res ?? []);
      } catch { /* ignored */ } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [userId]);

  const revoke = async (id: string) => {
    await net.apiRevokeSession(id);
    setSessions((prev) => prev.filter((s) => s.id !== id));
  };

  const formatTime = (ts: number | null | undefined) => {
    if (!ts) return "—";
    return new Date(ts).toLocaleString("ru-RU", {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    });
  };

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)]">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">Активные сессии</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="px-2">
          <div className="flex items-center gap-2">
            <IconShield size={18} className="text-[var(--tx-dim)]" />
            <span className="text-[13px] font-medium text-[var(--tx-dim)]">Ваши устройства</span>
          </div>
          <div className="text-[11px] text-[var(--tx-dim)] mt-1">
            Завершите сессию, чтобы выйти из аккаунта на этом устройстве.
          </div>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <div className="text-[13px]">Загрузка…</div>
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-[var(--tx-dim)]">
            <div className="text-[13px] mb-2">Нет активных сессий</div>
            <div className="text-[11px] text-[var(--tx-dim)]">Только текущее устройство</div>
          </div>
        ) : (
          <div className="space-y-2">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="glass p-3 rounded-xl flex items-center justify-between border border-[var(--g-border)]"
              >
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-[var(--g-panel)] flex items-center justify-center shrink-0">
                    <div className="w-5 h-5 rounded-full bg-[var(--acc)] flex items-center justify-center">
                      <span className="text-[10px] text-white">{(s.device || "?")[0]}</span>
                    </div>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium text-[var(--tx)] truncate">
                      {s.device || "Неизвестное устройство"}
                    </div>
                    <div className="text-[11px] text-[var(--tx-dim)] truncate">
                      {s.app || "MAXandra"} · {s.current ? "Текущая сессия" : formatTime(s.created_at)}
                    </div>
                  </div>
                </div>
                {!s.current && (
                  <button
                    onClick={() => revoke(s.id)}
                    className="glass p-1.5 rounded hover:bg-red/10 text-[var(--tx-dim)] shrink-0"
                    aria-label="Завершить сессию"
                  >
                    <IconTrash size={16} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
