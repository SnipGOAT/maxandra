import { useEffect, useState } from "react";
import * as net from "../../lib/net";
import {
  AdminBadge,
  AdminButton,
  AdminCard,
  AdminEmpty,
  AdminError,
  AdminLoading,
  AdminPageHeader,
  AdminTable,
  adminDate,
} from "./AdminUI";
import { IconDownload, IconRefreshCw, IconSearch } from "../ui";

import { translate as __t } from "../../lib/i18n";

interface AuditEntry {
  id: string;
  admin_id: string;
  admin_name?: string | null;
  admin_username?: string | null;
  action: string;
  target_type?: string | null;
  target_id?: string | null;
  details?: string | null;
  ip?: string | null;
  user_agent?: string | null;
  created_at: number;
}

interface AuditResponse {
  logs?: AuditEntry[];
  total?: number;
  page?: number;
  pages?: number;
}

const ACTION_LABEL: Record<string, string> = {
  ban_user: "Блокировка пользователя",
  unban_user: "Разблокировка пользователя",
  make_admin: "Выдача прав админа",
  remove_admin: "Снятие прав админа",
  broadcast: "Рассылка",
  delete_chat: "Удаление чата",
  freeze_chat: "Заморозка чата",
  unfreeze_chat: "Разморозка чата",
  delete_message: "Удаление сообщения",
  revoke_sessions: "Завершение сессий",
  delete_user: "Удаление пользователя",
  resolve_event: "Закрытие инцидента",
  resolve_report: "Обработка жалобы",
  update_settings: "Изменение настроек",
  support_reply: "Ответ поддержки",
  support_status: "Смена статуса обращения",
  security_scan: "Сканирование безопасности",
};

export function AdminAudit() {
  const [logs, setLogs] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [targetType, setTargetType] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async (targetPage = page) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: "40" });
      if (search.trim()) params.set("admin_id", search.trim());
      if (action) params.set("action", action);
      if (targetType) params.set("target_type", targetType);
      const data = await net.adminGet<AuditResponse>(`/audit?${params}`);
      setLogs(data.logs || []);
      setTotal(data.total || 0);
      setPages(Math.max(1, data.pages || 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : __t("Не удалось загрузить аудит"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    const t = window.setTimeout(() => void load(1), 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, action, targetType]);

  useEffect(() => {
    void load(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const [exporting, setExporting] = useState(false);

  const exportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const all: AuditEntry[] = [];
      let total = Infinity;
      for (let p = 1; p <= 500 && all.length < total; p++) {
        const params = new URLSearchParams({ page: String(p), limit: "100" });
        if (search.trim()) params.set("admin_id", search.trim());
        if (action) params.set("action", action);
        if (targetType) params.set("target_type", targetType);
        const data = await net.adminGet<AuditResponse>(`/audit?${params}`);
        total = Number(data.total || 0);
        const chunk = data.logs || [];
        all.push(...chunk);
        if (!chunk.length) break;
      }
      const head = [__t("Время"), __t("Админ"), __t("Действие"), __t("Тип цели"), __t("Цель"), "IP", __t("Детали")];
      const rows = all.map((l) => [
        new Date(l.created_at).toISOString(),
        l.admin_username || l.admin_id,
        __t(ACTION_LABEL[l.action] || l.action),
        l.target_type || "",
        l.target_id || "",
        l.ip || "",
        (l.details || "").replace(/[\r\n;]+/g, " "),
      ]);
      const csv = [head, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\n");
      const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `maxandra-audit-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : __t("Не удалось экспортировать журнал"));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4 max-w-[1200px]">
      <AdminPageHeader
        title={__t("Аудит действий")}
        description={__t("Каждое действие администратора фиксируется: кто, что, когда, с какого IP.")}
        actions={
          <>
            <AdminButton onClick={() => void exportCsv()} disabled={logs.length === 0 || exporting}>
              <IconDownload size={15} />
              {__t("Экспорт CSV")}</AdminButton>
            <AdminButton onClick={() => void load()}>
              <IconRefreshCw size={15} />
              {__t("Обновить")}</AdminButton>
          </>
        }
      />

      <AdminCard>
        <div className="flex flex-col md:flex-row gap-2">
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]">
              <IconSearch size={16} />
            </span>
            <input className="field pl-9" placeholder={__t("ID администратора")} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select className="field md:w-[230px]" value={action} onChange={(e) => setAction(e.target.value)}>
            <option value="">{__t("Все действия")}</option>
            {Object.entries(ACTION_LABEL).map(([id, label]) => (
              <option key={id} value={id}>{__t(label)}</option>
            ))}
          </select>
          <select className="field md:w-[160px]" value={targetType} onChange={(e) => setTargetType(e.target.value)}>
            <option value="">{__t("Все цели")}</option>
            <option value="user">{__t("Пользователь")}</option>
            <option value="chat">{__t("Чат")}</option>
            <option value="message">{__t("Сообщение")}</option>
            <option value="system">{__t("Система")}</option>
            <option value="settings">{__t("Настройки")}</option>
          </select>
        </div>

        <div className="mt-3 text-[11px] text-[var(--tx-faint)]">
          {`${__t("Записей:")} `}<span className="font-bold text-[var(--tx-dim)]">{total}</span>
        </div>

        {error && <div className="mt-3"><AdminError text={error} onRetry={() => void load()} /></div>}
        {loading ? (
          <AdminLoading />
        ) : logs.length === 0 ? (
          <AdminEmpty text={__t("Журнал пока пуст.")} />
        ) : (
          <div className="mt-2">
            <AdminTable head={[__t("Время"), __t("Администратор"), __t("Действие"), __t("Цель"), "IP"]}>
              {logs.map((l) => (
                <tr key={l.id} className="border-b border-[var(--g-border)] last:border-0 hover:bg-[var(--g-hover)]">
                  <td className="px-3 py-2.5 text-[11px] text-[var(--tx-dim)] whitespace-nowrap">{adminDate(l.created_at)}</td>
                  <td className="px-3 py-2.5 text-[11.5px] text-[var(--tx-dim)] truncate max-w-[160px]">@{l.admin_username || l.admin_id}</td>
                  <td className="px-3 py-2.5">
                    <AdminBadge tone={l.action.startsWith("delete") || l.action === "ban_user" ? "danger" : "neutral"}>
                      {__t(ACTION_LABEL[l.action] || l.action)}
                    </AdminBadge>
                    {l.details && <div className="text-[10px] text-[var(--tx-faint)] truncate max-w-[280px] mt-0.5" title={l.details}>{l.details}</div>}
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-[var(--tx-dim)] truncate max-w-[160px]">
                    {l.target_type ? `${l.target_type}: ${l.target_id || "—"}` : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-[10.5px] text-[var(--tx-faint)]">{l.ip || "—"}</td>
                </tr>
              ))}
            </AdminTable>

            <div className="flex items-center justify-between mt-3">
              <span className="text-[11px] text-[var(--tx-faint)]">{`${__t("Страница")} `}{page} {`${__t("из")} `}{pages}</span>
              <div className="flex gap-2">
                <AdminButton disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>{__t("Назад")}</AdminButton>
                <AdminButton disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))}>{__t("Вперёд")}</AdminButton>
              </div>
            </div>
          </div>
        )}
      </AdminCard>
    </div>
  );
}
