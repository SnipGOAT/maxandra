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
  REPORT_REASON_LABEL,
  adminDate,
} from "./AdminUI";
import { IconRefreshCw, IconTrash, IconWarning } from "../ui";

import { translate as __t } from "../../lib/i18n";

interface Report {
  id: string;
  reporter_id: string;
  reporter_name?: string | null;
  target_type: "user" | "chat" | "message";
  target_id: string;
  chat_id?: string | null;
  message_id?: string | null;
  reason: string;
  details?: string | null;
  status: string;
  created_at: number;
  target_user_name?: string | null;
  target_chat_title?: string | null;
  target_text?: string | null;
}

interface ReportsResponse {
  reports?: Report[];
  total?: number;
  page?: number;
  pages?: number;
}

export function AdminModeration() {
  const { pushToast } = useApp();
  const [reports, setReports] = useState<Report[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [status, setStatus] = useState("open");
  const [targetType, setTargetType] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async (targetPage = page) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: "30" });
      if (status) params.set("status", status);
      if (targetType) params.set("target_type", targetType);
      const data = await net.adminGet<ReportsResponse>(`/reports?${params}`);
      setReports(data.reports || []);
      setTotal(data.total || 0);
      setPages(Math.max(1, data.pages || 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : __t("Не удалось загрузить жалобы"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    void load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, targetType]);

  useEffect(() => {
    void load(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const act = async (report: Report, action: "dismiss" | "ban_user" | "delete_chat" | "delete_message") => {
    const labels: Record<string, string> = {
      dismiss: __t("Отклонить жалобу?"),
      ban_user: __t("Заблокировать нарушителя?"),
      delete_chat: __t("Удалить чат вместе с сообщениями?"),
      delete_message: __t("Удалить сообщение?"),
    };
    if (!window.confirm(labels[action])) return;
    try {
      await net.adminPost(`/reports/${report.id}/action`, { action });
      pushToast("success", __t("Жалоба обработана"));
      await load();
    } catch (err) {
      pushToast("error", __t("Ошибка обработки жалобы"), err instanceof Error ? err.message : "");
    }
  };

  return (
    <div className="space-y-4 max-w-[1200px]">
      <AdminPageHeader
        title={__t("Жалобы")}
        description={__t("Сигналы от пользователей о спаме, мошенничестве и взломах. Одно действие — и нарушитель остановлен.")}
        actions={
          <AdminButton onClick={() => void load()}>
            <IconRefreshCw size={15} />
            {__t("Обновить")}</AdminButton>
        }
      />

      <AdminCard>
        <div className="flex flex-wrap gap-2">
          <select className="field md:w-[190px]" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">{__t("Открытые")}</option>
            <option value="resolved">{__t("Обработанные")}</option>
            <option value="">{__t("Все")}</option>
          </select>
          <select className="field md:w-[190px]" value={targetType} onChange={(e) => setTargetType(e.target.value)}>
            <option value="">{__t("Все цели")}</option>
            <option value="user">{__t("Пользователь")}</option>
            <option value="chat">{__t("Чат / канал")}</option>
            <option value="message">{__t("Сообщение")}</option>
          </select>
        </div>

        <div className="mt-3 text-[11px] text-[var(--tx-faint)]">
          {`${__t("Жалоб:")} `}<span className="font-bold text-[var(--tx-dim)]">{total}</span>
        </div>

        {error && <div className="mt-3"><AdminError text={error} onRetry={() => void load()} /></div>}
        {loading ? (
          <AdminLoading />
        ) : reports.length === 0 ? (
          <AdminEmpty text={__t("Жалоб нет.")} />
        ) : (
          <div className="mt-2">
            <AdminTable head={[__t("Жалоба"), __t("Причина"), __t("Цель"), __t("От кого"), __t("Когда"), __t("Действие")]}>
              {reports.map((r) => (
                <tr key={r.id} className="border-b border-[var(--g-border)] last:border-0 hover:bg-[var(--g-hover)]">
                  <td className="px-3 py-2.5 max-w-[320px]">
                    <div className="text-[12px] text-[var(--tx)] break-words">
                      {r.target_text || r.details || __t("Тип цели: {0}", { 0: r.target_type })}
                    </div>
                    {r.status !== "open" && <div className="text-[10px] text-[var(--tx-faint)] mt-0.5">{`${__t("статус:")} `}{r.status}</div>}
                  </td>
                  <td className="px-3 py-2.5">
                    <AdminBadge tone={r.reason === "scam" || r.reason === "illegal" ? "danger" : "warning"}>
                      {__t(REPORT_REASON_LABEL[r.reason] || r.reason)}
                    </AdminBadge>
                  </td>
                  <td className="px-3 py-2.5 text-[11.5px] text-[var(--tx-dim)] truncate max-w-[180px]">
                    {r.target_type === "user" ? r.target_user_name || r.target_id : r.target_chat_title || r.chat_id || r.target_id}
                  </td>
                  <td className="px-3 py-2.5 text-[11.5px] text-[var(--tx-dim)] truncate max-w-[140px]">{r.reporter_name || r.reporter_id}</td>
                  <td className="px-3 py-2.5 text-[11px] text-[var(--tx-dim)]">{adminDate(r.created_at)}</td>
                  <td className="px-3 py-2.5">
                    {r.status === "open" ? (
                      <div className="flex flex-wrap gap-1.5">
                        <AdminButton variant="ghost" onClick={() => void act(r, "dismiss")}>{__t("Отклонить")}</AdminButton>
                        {r.target_type === "user" && <AdminButton variant="danger" onClick={() => void act(r, "ban_user")}>{__t("Забанить")}</AdminButton>}
                        {r.target_type === "chat" && (
                          <AdminButton variant="danger" onClick={() => void act(r, "delete_chat")}>
                            <IconTrash size={13} />
                            {__t("Удалить чат")}</AdminButton>
                        )}
                        {r.target_type === "message" && (
                          <AdminButton variant="danger" onClick={() => void act(r, "delete_message")}>
                            <IconTrash size={13} />
                            {__t("Удалить сообщение")}</AdminButton>
                        )}
                      </div>
                    ) : (
                      <span className="text-[11px] text-[var(--tx-faint)]">{__t("обработана")}</span>
                    )}
                  </td>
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

      <AdminCard title={__t("Как это работает")} hint={__t("Быстрая реакция на угрозы")}>
        <div className="flex items-start gap-2.5 text-[12px] text-[var(--tx-dim)] leading-relaxed">
          <span className="text-[var(--warning)] mt-0.5"><IconWarning size={16} /></span>
          <p>
            {__t("При жалобе на пользователя можно сразу заблокировать аккаунт и завершить его сессии. Для каналов и групп доступно удаление вместе с контентом, а для сообщений — точечное удаление. Все действия попадают в журнал аудита.")}</p>
        </div>
      </AdminCard>
    </div>
  );
}
