import { useEffect, useState } from "react";
import * as net from "../../lib/net";
import { useApp } from "../../state/store";
import {
  AdminBadge,
  AdminButton,
  AdminCard,
  AdminEmpty,
  AdminError,
  AdminLoading,
  AdminPageHeader,
  AdminTable,
  EVENT_TYPE_LABEL,
  SEVERITY_LABEL,
  SEVERITY_TONE,
  adminDate,
  adminNum,
} from "./AdminUI";
import { IconActivity, IconRefreshCw, IconShield, IconWarning } from "../ui";

interface SecurityEvent {
  id: string;
  type: string;
  severity: string;
  user_id?: string | null;
  chat_id?: string | null;
  message_id?: string | null;
  details?: string | null;
  status: string;
  created_at: number;
  user_name?: string | null;
  user_username?: string | null;
  chat_title?: string | null;
}

interface EventsResponse {
  events?: SecurityEvent[];
  total?: number;
  page?: number;
  pages?: number;
}

interface StatsResponse {
  open?: number;
  critical?: number;
  last24h?: number;
  bySeverity?: Record<string, number>;
  byType?: Record<string, number>;
}

export function AdminSecurity() {
  const { pushToast } = useApp();
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [stats, setStats] = useState<StatsResponse>({});
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState("open");
  const [severity, setSeverity] = useState("");
  const [type, setType] = useState("");
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");

  const load = async (targetPage = page) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: "30" });
      if (status) params.set("status", status);
      if (severity) params.set("severity", severity);
      if (type) params.set("type", type);
      const [list, summary] = await Promise.all([
        net.adminGet<EventsResponse>(`/security/events?${params}`),
        net.adminGet<StatsResponse>("/security/stats").catch(() => ({})),
      ]);
      setEvents(list.events || []);
      setTotal(list.total || 0);
      setPages(Math.max(1, list.pages || 1));
      setStats(summary || {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить инциденты");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, severity, type]);

  useEffect(() => {
    void load(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const scan = async () => {
    setScanning(true);
    try {
      const res = await net.adminPost<{ created?: number }>("/security/scan", {});
      pushToast("success", "Сканирование завершено", `Новых инцидентов: ${res.created ?? 0}`);
      if (page !== 1) setPage(1);
      else await load(1);
    } catch (err) {
      pushToast("error", "Ошибка сканирования", err instanceof Error ? err.message : "");
    } finally {
      setScanning(false);
    }
  };

  const resolve = async (event: SecurityEvent) => {
    try {
      await net.adminPost(`/security/events/${event.id}/resolve`, {});
      pushToast("success", "Инцидент закрыт");
      await load();
    } catch (err) {
      pushToast("error", "Ошибка", err instanceof Error ? err.message : "");
    }
  };

  const banUser = async (event: SecurityEvent) => {
    if (!event.user_id) return;
    if (!window.confirm("Заблокировать пользователя по этому инциденту?")) return;
    try {
      await net.adminPost(`/users/${event.user_id}/ban`, {});
      await net.adminPost(`/security/events/${event.id}/resolve`, {});
      pushToast("success", "Пользователь заблокирован, инцидент закрыт");
      await load();
    } catch (err) {
      pushToast("error", "Ошибка блокировки", err instanceof Error ? err.message : "");
    }
  };

  return (
    <div className="space-y-4 max-w-[1200px]">
      <AdminPageHeader
        title="Безопасность"
        description="Взломы, фишинг, массовый спам и аномальные входы. Реагируйте до того, как пострадают пользователи."
        actions={
          <>
            <AdminButton onClick={() => void scan()} disabled={scanning}>
              <IconActivity size={15} />
              {scanning ? "Сканируем…" : "Сканировать"}
            </AdminButton>
            <AdminButton onClick={() => void load()}>
              <IconRefreshCw size={15} />
              Обновить
            </AdminButton>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SecurityStat label="Открытые" value={adminNum(stats.open)} tone="warning" />
        <SecurityStat label="Критические" value={adminNum(stats.critical)} tone="danger" />
        <SecurityStat label="За 24 часа" value={adminNum(stats.last24h)} tone="info" />
        <SecurityStat label="Всего событий" value={adminNum(total)} tone="neutral" />
      </div>

      <AdminCard>
        <div className="flex flex-wrap gap-2 md:items-center">
          <select className="field md:w-[190px]" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">Открытые</option>
            <option value="resolved">Закрытые</option>
            <option value="">Все</option>
          </select>
          <select className="field md:w-[170px]" value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="">Любая важность</option>
            <option value="critical">Критично</option>
            <option value="high">Высокий</option>
            <option value="medium">Средний</option>
            <option value="low">Низкий</option>
          </select>
          <select className="field md:w-[220px]" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Все типы</option>
            {Object.entries(EVENT_TYPE_LABEL).map(([id, label]) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </select>
        </div>

        {error && <div className="mt-3"><AdminError text={error} onRetry={() => void load()} /></div>}
        {loading ? (
          <AdminLoading />
        ) : events.length === 0 ? (
          <AdminEmpty text="Инцидентов нет — это хороший знак." action={<AdminButton onClick={() => void scan()}>Запустить проверку</AdminButton>} />
        ) : (
          <div className="mt-2">
            <AdminTable head={["Инцидент", "Важность", "Кто / где", "Когда", "Действия"]}>
              {events.map((e) => (
                <tr key={e.id} className="border-b border-[var(--g-border)] last:border-0 hover:bg-[var(--g-hover)]">
                  <td className="px-3 py-2.5">
                    <div className="text-[12.5px] font-bold text-[var(--tx)]">{EVENT_TYPE_LABEL[e.type] || e.type}</div>
                    <div className="text-[10.5px] text-[var(--tx-faint)] truncate max-w-[320px]">{e.details || e.id}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <AdminBadge tone={SEVERITY_TONE[e.severity] || "neutral"}>{SEVERITY_LABEL[e.severity] || e.severity}</AdminBadge>
                  </td>
                  <td className="px-3 py-2.5 text-[11.5px] text-[var(--tx-dim)]">
                    {e.user_name || e.user_username ? <div className="truncate">@{e.user_username || e.user_name}</div> : <div>—</div>}
                    {e.chat_title && <div className="text-[10.5px] text-[var(--tx-faint)] truncate">{e.chat_title}</div>}
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-[var(--tx-dim)]">{adminDate(e.created_at)}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {e.status === "open" && (
                        <AdminButton variant="ghost" onClick={() => void resolve(e)}>Закрыть</AdminButton>
                      )}
                      {e.user_id && (
                        <AdminButton variant="danger" onClick={() => void banUser(e)}>Забанить</AdminButton>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </AdminTable>

            <div className="flex items-center justify-between mt-3">
              <span className="text-[11px] text-[var(--tx-faint)]">Страница {page} из {pages}</span>
              <div className="flex gap-2">
                <AdminButton disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Назад</AdminButton>
                <AdminButton disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))}>Вперёд</AdminButton>
              </div>
            </div>
          </div>
        )}
      </AdminCard>
    </div>
  );
}

function SecurityStat({ label, value, tone }: { label: string; value: string; tone: "danger" | "warning" | "info" | "neutral" }) {
  const icon = tone === "danger" ? <IconWarning size={18} /> : tone === "warning" ? <IconShield size={18} /> : <IconActivity size={18} />;
  const color = tone === "danger" ? "text-[var(--danger)]" : tone === "warning" ? "text-[var(--warning)]" : tone === "info" ? "text-[var(--info)]" : "text-[var(--acc)]";
  return (
    <div className="glass rounded-[18px] p-4">
      <div className="flex items-center justify-between">
        <span className="text-[10.5px] font-bold text-[var(--tx-faint)]">{label}</span>
        <span className={color}>{icon}</span>
      </div>
      <div className="font-display font-bold text-[25px] text-[var(--tx)] mt-1 leading-none truncate" title={String(value)}>{value}</div>
    </div>
  );
}
