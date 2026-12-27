import { useEffect, useState } from "react";
import * as net from "../../lib/net";
import { useApp } from "../../state/store";
import { navigate } from "../../lib/router";
import { AdminBadge, AdminButton, AdminCard, AdminError, AdminLoading, AdminPageHeader, EVENT_TYPE_LABEL, SEVERITY_LABEL, SEVERITY_TONE, adminDate, adminNum } from "./AdminUI";
import { IconActivity, IconAlert, IconMessageCircle, IconRefreshCw, IconShield, IconTrendingUp, IconUsers } from "../ui";

import { translate as __t } from "../../lib/i18n";

interface StatsResponse {
  totals?: {
    total_users?: number;
    total_chats?: number;
    total_messages?: number;
    total_admins?: number;
    banned_users?: number;
    avg_dau?: number;
    avg_messages_per_day?: number;
  };
  daily?: Array<{ date: string; dau: number; messages_sent: number }>;
}

interface SecurityEvent {
  id: string;
  type: string;
  severity: string;
  user_id?: string | null;
  created_at: number;
  status: string;
}

export function AdminDashboard() {
  const { pushToast } = useApp();
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [broadcastText, setBroadcastText] = useState("");
  const [broadcasting, setBroadcasting] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [s, e] = await Promise.all([
        net.adminGet<StatsResponse>("/stats"),
        net.adminGet<{ events?: SecurityEvent[] }>("/security/events?limit=5&status=open").catch(() => ({ events: [] })),
      ]);
      setStats(s || {});
      setEvents(e.events || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : __t("Не удалось загрузить статистику"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const sendBroadcast = async () => {
    const text = broadcastText.trim();
    if (!text || broadcasting) return;
    setBroadcasting(true);
    try {
      const res = await net.adminPost<{ sent?: number }>("/broadcast", { text });
      pushToast("success", __t("Рассылка отправлена"), res?.sent != null ? __t("Получателей: {0}", { 0: res.sent }) : undefined);
      setBroadcastText("");
    } catch (err) {
      pushToast("error", __t("Не удалось отправить рассылку"), err instanceof Error ? err.message : undefined);
    } finally {
      setBroadcasting(false);
    }
  };

  const totals = stats?.totals || {};
  const daily = (stats?.daily || []).slice(0, 14).reverse();
  const maxDau = Math.max(1, ...daily.map((d) => Number(d.dau) || 0));

  if (loading && !stats) return <AdminLoading text={__t("Считаем метрики мессенджера…")} />;

  return (
    <div className="space-y-5 max-w-[1200px]">
      <AdminPageHeader
        title={__t("Панель администратора")}
        description={__t("Полный контроль над пользователями, чатами, поддержкой и безопасностью MAXandra.")}
        actions={
          <AdminButton onClick={() => void load()}>
            <IconRefreshCw size={15} />
            {__t("Обновить")}</AdminButton>
        }
      />

      {error && <AdminError text={error} onRetry={() => void load()} />}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Metric title={__t("Пользователи")} value={adminNum(totals.total_users)} hint={__t("всего аккаунтов")} icon={<IconUsers size={20} />} onClick={() => navigate("/admin/users")} />
        <Metric title={__t("Чаты")} value={adminNum(totals.total_chats)} hint={__t("диалоги, группы, каналы")} icon={<IconMessageCircle size={20} />} onClick={() => navigate("/admin/chats")} />
        <Metric title={__t("Сообщения")} value={adminNum(totals.total_messages)} hint={__t("за всё время")} icon={<IconTrendingUp size={20} />} onClick={() => navigate("/admin/messages")} />
        <Metric title={__t("Заблокированы")} value={adminNum(totals.banned_users)} hint={__t("админов: {0}", { 0: adminNum(totals.total_admins) })} icon={<IconShield size={20} />} onClick={() => navigate("/admin/users")} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <AdminCard title={__t("Активность (DAU)")} hint={__t("Последние 14 дней")} className="xl:col-span-2">
          {daily.length === 0 ? (
            <p className="py-8 text-center text-[12.5px] text-[var(--tx-dim)]">{__t("Статистика появится после первого дня работы.")}</p>
          ) : (
            <div className="flex items-end gap-1.5 h-[140px]">
              {daily.map((d) => (
                <div key={d.date} className="flex-1 flex flex-col items-center gap-1 min-w-0" title={__t("{0}: DAU {1}, сообщений {2}", { 0: d.date, 1: d.dau, 2: d.messages_sent })}>
                  <div
                    className="w-full rounded-t bg-[var(--acc)]/40 hover:bg-[var(--acc)]/70 control-motion"
                    style={{ height: `${Math.max(4, (Number(d.dau) / maxDau) * 110)}px` }}
                  />
                  <span className="text-[9px] text-[var(--tx-faint)] truncate w-full text-center">{d.date.slice(5)}</span>
                </div>
              ))}
            </div>
          )}
        </AdminCard>

        <AdminCard
          title={__t("Инциденты безопасности")}
          hint={__t("Свежие нерешённые события")}
          actions={<AdminButton onClick={() => navigate("/admin/security")}>{__t("Открыть")}</AdminButton>}>
          {events.length === 0 ? (
            <p className="py-6 text-center text-[12.5px] text-[var(--tx-dim)]">{__t("Открытых инцидентов нет.")}</p>
          ) : (
            <ul className="space-y-2">
              {events.map((e) => (
                <li key={e.id} className="rounded-xl border border-[var(--g-border)] px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-bold text-[var(--tx)] truncate">{__t(EVENT_TYPE_LABEL[e.type] || e.type)}</span>
                    <AdminBadge tone={SEVERITY_TONE[e.severity] || "neutral"}>{__t(SEVERITY_LABEL[e.severity] || e.severity)}</AdminBadge>
                  </div>
                  <div className="text-[10.5px] text-[var(--tx-faint)] mt-0.5">{adminDate(e.created_at)}</div>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <QuickAction icon={<IconUsers size={18} />} title={__t("Пользователи")} text={__t("Блокировки, роли, сессии")} onClick={() => navigate("/admin/users")} />
        <QuickAction icon={<IconAlert size={18} />} title={__t("Жалобы")} text={__t("Спам, мошенники, взломы")} onClick={() => navigate("/admin/moderation")} />
        <QuickAction icon={<IconActivity size={18} />} title={__t("Безопасность")} text={__t("Фишинг и аномалии")} onClick={() => navigate("/admin/security")} />
        <QuickAction icon={<IconMessageCircle size={18} />} title={__t("Поддержка")} text={__t("Обращения пользователей")} onClick={() => navigate("/admin/support")} />
      </div>

      <AdminCard title={__t("Рассылка пользователям")} hint={__t("Сообщение от администратора всем активным пользователям")}>
        <div className="flex flex-col sm:flex-row gap-2">
          <textarea value={broadcastText} onChange={(e) => setBroadcastText(e.target.value)} rows={2} maxLength={4000}
            placeholder={__t("Текст рассылки…")} className="flex-1 min-w-0 field resize-none" />
          <AdminButton variant="primary" disabled={!broadcastText.trim() || broadcasting} onClick={() => void sendBroadcast()}>
            {broadcasting ? __t("Отправка…") : __t("Отправить")}
          </AdminButton>
        </div>
      </AdminCard>
    </div>
  );
}

function Metric({
  title,
  value,
  hint,
  icon,
  onClick,
}: {
  title: string;
  value: string;
  hint: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button onClick={onClick} className="glass rounded-[var(--radius-panel)] p-4 text-left hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
      <div className="flex items-center justify-between text-[var(--tx-dim)]">
        <span className="text-[11px] font-bold">{title}</span>
        <span className="text-[var(--acc)]">{icon}</span>
      </div>
      <div className="font-display font-bold text-[27px] text-[var(--tx)] mt-1 leading-none truncate" title={String(value)}>{value}</div>
      <div className="text-[10.5px] text-[var(--tx-faint)] mt-1">{hint}</div>
    </button>
  );
}

function QuickAction({ icon, title, text, onClick }: { icon: React.ReactNode; title: string; text: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="glass rounded-[18px] p-3.5 flex items-center gap-3 text-left hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
      <span className="text-[var(--acc)] shrink-0">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[12.5px] font-bold text-[var(--tx)]">{title}</span>
        <span className="block text-[10.5px] text-[var(--tx-faint)] truncate">{text}</span>
      </span>
    </button>
  );
}
