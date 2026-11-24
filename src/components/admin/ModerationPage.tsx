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
      setError(err instanceof Error ? err.message : "Не удалось загрузить жалобы");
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
      dismiss: "Отклонить жалобу?",
      ban_user: "Заблокировать нарушителя?",
      delete_chat: "Удалить чат вместе с сообщениями?",
      delete_message: "Удалить сообщение?",
    };
    if (!window.confirm(labels[action])) return;
    try {
      await net.adminPost(`/reports/${report.id}/action`, { action });
      pushToast("success", "Жалоба обработана");
      await load();
    } catch (err) {
      pushToast("error", "Ошибка обработки жалобы", err instanceof Error ? err.message : "");
    }
  };

  return (
    <div className="space-y-4 max-w-[1200px]">
      <AdminPageHeader
        title="Жалобы"
        description="Сигналы от пользователей о спаме, мошенничестве и взломах. Одно действие — и нарушитель остановлен."
        actions={
          <AdminButton onClick={() => void load()}>
            <IconRefreshCw size={15} />
            Обновить
          </AdminButton>
        }
      />

      <AdminCard>
        <div className="flex flex-wrap gap-2">
          <select className="field md:w-[190px]" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">Открытые</option>
            <option value="resolved">Обработанные</option>
            <option value="">Все</option>
          </select>
          <select className="field md:w-[190px]" value={targetType} onChange={(e) => setTargetType(e.target.value)}>
            <option value="">Все цели</option>
            <option value="user">Пользователь</option>
            <option value="chat">Чат / канал</option>
            <option value="message">Сообщение</option>
          </select>
        </div>

        <div className="mt-3 text-[11px] text-[var(--tx-faint)]">
          Жалоб: <span className="font-bold text-[var(--tx-dim)]">{total}</span>
        </div>

        {error && <div className="mt-3"><AdminError text={error} onRetry={() => void load()} /></div>}
        {loading ? (
          <AdminLoading />
        ) : reports.length === 0 ? (
          <AdminEmpty text="Жалоб нет." />
        ) : (
          <div className="mt-2">
            <AdminTable head={["Жалоба", "Причина", "Цель", "От кого", "Когда", "Действие"]}>
              {reports.map((r) => (
                <tr key={r.id} className="border-b border-[var(--g-border)] last:border-0 hover:bg-[rgba(255,255,255,0.03)]">
                  <td className="px-3 py-2.5 max-w-[320px]">
                    <div className="text-[12px] text-[var(--tx)] break-words">
                      {r.target_text || r.details || `Тип цели: ${r.target_type}`}
                    </div>
                    {r.status !== "open" && <div className="text-[10px] text-[var(--tx-faint)] mt-0.5">статус: {r.status}</div>}
                  </td>
                  <td className="px-3 py-2.5">
                    <AdminBadge tone={r.reason === "scam" || r.reason === "illegal" ? "danger" : "warning"}>
                      {REPORT_REASON_LABEL[r.reason] || r.reason}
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
                        <AdminButton variant="ghost" onClick={() => void act(r, "dismiss")}>Отклонить</AdminButton>
                        {r.target_type === "user" && <AdminButton variant="danger" onClick={() => void act(r, "ban_user")}>Забанить</AdminButton>}
                        {r.target_type === "chat" && (
                          <AdminButton variant="danger" onClick={() => void act(r, "delete_chat")}>
                            <IconTrash size={13} />
                            Удалить чат
                          </AdminButton>
                        )}
                        {r.target_type === "message" && (
                          <AdminButton variant="danger" onClick={() => void act(r, "delete_message")}>
                            <IconTrash size={13} />
                            Удалить сообщение
                          </AdminButton>
                        )}
                      </div>
                    ) : (
                      <span className="text-[11px] text-[var(--tx-faint)]">обработана</span>
                    )}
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

      <AdminCard title="Как это работает" hint="Быстрая реакция на угрозы">
        <div className="flex items-start gap-2.5 text-[12px] text-[var(--tx-dim)] leading-relaxed">
          <span className="text-[#f5a623] mt-0.5"><IconWarning size={16} /></span>
          <p>
            При жалобе на пользователя можно сразу заблокировать аккаунт и завершить его сессии. Для каналов и групп доступно удаление
            вместе с контентом, а для сообщений — точечное удаление. Все действия попадают в журнал аудита.
          </p>
        </div>
      </AdminCard>
    </div>
  );
}
