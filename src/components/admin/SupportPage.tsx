import { useEffect, useRef, useState } from "react";
import * as net from "../../lib/net";
import { useApp } from "../../state/store";
import { useRoute } from "../../lib/router";
import {
  AdminBadge,
  AdminButton,
  AdminCard,
  AdminEmpty,
  AdminError,
  AdminLoading,
  AdminPageHeader,
  adminDate,
} from "./AdminUI";
import { IconRefreshCw, IconSend } from "../ui";

import { translate as __t } from "../../lib/i18n";

interface Ticket {
  chat_id: string;
  user_id: string;
  user_name?: string | null;
  user_username?: string | null;
  status: string;
  priority: string;
  assigned_to?: string | null;
  assigned_name?: string | null;
  subject?: string | null;
  last_text?: string | null;
  last_at?: number | null;
}

interface SupportResponse {
  tickets?: Ticket[];
}

interface SupportDetailResponse {
  ticket?: Ticket;
  messages?: Array<{ id: string; sender_id: string; sender_name?: string | null; kind: string; text?: string | null; created_at: number }>;
}

const STATUS_LABEL: Record<string, string> = {
  new: "новое",
  in_progress: "в работе",
  resolved: "решено",
  closed: "закрыто",
};

const STATUS_TONE: Record<string, "info" | "warning" | "success" | "neutral"> = {
  new: "info",
  in_progress: "warning",
  resolved: "success",
  closed: "neutral",
};

export function AdminSupport() {
  const { pushToast } = useApp();
  const route = useRoute();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [detail, setDetail] = useState<SupportDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await net.adminGet<SupportResponse>("/support");
      setTickets(data.tickets || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : __t("Не удалось загрузить обращения"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const hydratedTicketRef = useRef<string | null>(null);

  /* Прямой переход /admin/support/:chatId открывает переписку один раз для каждого URL;
     последующие обновления списка/статуса не должны возвращать выбор на старый тикет. */
  useEffect(() => {
    if (route.name !== "adminSupportTicket") { hydratedTicketRef.current = null; return; }
    const wanted = String(route.ticketId || "");
    if (!wanted || hydratedTicketRef.current === wanted) return;
    const ticket = tickets.find((t) => t.chat_id === wanted);
    if (ticket) {
      hydratedTicketRef.current = wanted;
      if (selected?.chat_id !== ticket.chat_id) void openTicket(ticket);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, tickets]);

  const openSeqRef = useRef(0);
  const openTicket = async (ticket: Ticket) => {
    const seq = ++openSeqRef.current;
    setSelected(ticket);
    setDetail(null);
    setDetailLoading(true);
    setReply("");
    try {
      const data = await net.adminGet<SupportDetailResponse>(`/support/${encodeURIComponent(ticket.chat_id)}`);
      if (seq !== openSeqRef.current) return;
      setDetail(data);
      if (data.ticket) {
        setSelected((s) =>
          s && s.chat_id === data.ticket!.chat_id
            ? { ...s, status: data.ticket!.status, priority: data.ticket!.priority, assigned_to: data.ticket!.assigned_to }
            : s
        );
      }
    } catch (err) {
      if (seq !== openSeqRef.current) return;
      pushToast("error", __t("Не удалось открыть обращение"), err instanceof Error ? err.message : "");
    } finally {
      if (seq === openSeqRef.current) setDetailLoading(false);
    }
  };

  const sendReply = async () => {
    if (!selected || !reply.trim()) return;
    setSending(true);
    try {
      await net.adminPost(`/support/${selected.chat_id}/reply`, { text: reply.trim() });
      setReply("");
      pushToast("success", __t("Ответ отправлен"));
      await openTicket(selected);
      await load();
    } catch (err) {
      pushToast("error", __t("Ошибка отправки"), err instanceof Error ? err.message : "");
    } finally {
      setSending(false);
    }
  };

  const changeStatus = async (ticket: Ticket, status: string) => {
    try {
      await net.adminPost(`/support/${ticket.chat_id}/status`, { status });
      pushToast("success", __t("Статус обновлён"));
      const updated = { ...ticket, status };
      setSelected(updated);
      await load();
    } catch (err) {
      pushToast("error", __t("Ошибка смены статуса"), err instanceof Error ? err.message : "");
    }
  };

  const filtered = filter ? tickets.filter((t) => t.status === filter) : tickets;

  return (
    <div className="space-y-4 max-w-[1200px]">
      <AdminPageHeader
        title={__t("Поддержка")}
        description={__t("Обращения пользователей: отвечайте, назначайте статусы и закрывайте тикеты.")}
        actions={
          <AdminButton onClick={() => void load()}>
            <IconRefreshCw size={15} />
            {__t("Обновить")}</AdminButton>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4 items-start">
        <AdminCard title={__t("Обращения")} hint={__t("Всего: {0}", { 0: tickets.length })}>
          <div className="flex flex-wrap gap-1.5 mb-3">
            {[
              ["", __t("Все")],
              ["new", __t("Новые")],
              ["in_progress", __t("В работе")],
              ["resolved", __t("Решённые")],
              ["closed", __t("Закрытые")],
            ].map(([id, label]) => (
              <button
                key={id || "all"}
                onClick={() => setFilter(id)}
                className={`rounded-xl px-2.5 py-1 text-[11.5px] font-bold cursor-pointer ${
                  filter === id ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)] border border-[var(--g-border)]"
                }`}
                style={filter === id ? { background: "var(--acc)" } : undefined}>
                {label}
              </button>
            ))}
          </div>

          {error && <AdminError text={error} onRetry={() => void load()} />}
          {loading ? (
            <AdminLoading />
          ) : filtered.length === 0 ? (
            <AdminEmpty text={__t("Обращений нет.")} />
          ) : (
            <ul className="space-y-1.5 max-h-[60dvh] overflow-y-auto scroll-slim">
              {filtered.map((t) => (
                <li key={t.chat_id}>
                  <button
                    onClick={() => void openTicket(t)}
                    className={`w-full text-left rounded-xl px-3 py-2.5 border control-motion cursor-pointer ${
                      selected?.chat_id === t.chat_id ? "border-[var(--acc)] bg-[var(--g-hover)]" : "border-[var(--g-border)] hover:bg-[var(--g-hover)]"
                    }`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-bold text-[var(--tx)] truncate">{t.user_name || t.user_username || __t("Пользователь")}</span>
                      <AdminBadge tone={STATUS_TONE[t.status] || "neutral"}>{__t(STATUS_LABEL[t.status] || t.status)}</AdminBadge>
                    </div>
                    <div className="text-[11px] text-[var(--tx-faint)] truncate mt-0.5">{t.last_text || t.subject || __t("Без сообщений")}</div>
                    <div className="text-[10px] text-[var(--tx-faint)] mt-0.5">{adminDate(t.last_at)}</div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </AdminCard>

        <AdminCard>
          {!selected ? (
            <AdminEmpty text={__t("Выберите обращение слева, чтобы открыть переписку.")} />
          ) : (
            <div className="flex flex-col min-h-[420px]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--g-border)]">
                <div className="min-w-0">
                  <h2 className="font-bold text-[15px] text-[var(--tx)] truncate">{selected.user_name || selected.user_username || __t("Пользователь")}</h2>
                  <p className="text-[11px] text-[var(--tx-faint)]">@{selected.user_username || "—"} {`${__t("· чат")} `}{selected.chat_id}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {["new", "in_progress", "resolved", "closed"].map((s) => (
                    <button
                      key={s}
                      onClick={() => void changeStatus(selected, s)}
                      className={`rounded-lg px-2 py-1 text-[10.5px] font-bold cursor-pointer ${
                        selected.status === s ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)] border border-[var(--g-border)]"
                      }`}
                      style={selected.status === s ? { background: "var(--acc)" } : undefined}>
                      {__t(STATUS_LABEL[s])}
                    </button>
                  ))}
                </div>
              </div>

              {detailLoading ? (
                <AdminLoading />
              ) : (
                <div className="flex-1 overflow-y-auto scroll-slim py-3 space-y-2 max-h-[55dvh]">
                  {(detail?.messages || []).length === 0 ? (
                    <p className="text-[12px] text-[var(--tx-dim)] text-center py-6">{__t("Сообщений пока нет.")}</p>
                  ) : (
                    detail!.messages!.map((m) => (
                      <div
                        key={m.id}
                        className={`rounded-xl px-3 py-2 max-w-[80%] ${
                          m.sender_id === selected.user_id ? "bg-[var(--g-hover)]" : "bg-[rgba(59,130,246,0.12)] ml-auto"
                        }`}>
                        <div className="text-[10px] text-[var(--tx-faint)]">{m.sender_name || m.sender_id} · {adminDate(m.created_at)}</div>
                        <div className="text-[12.5px] text-[var(--tx)] break-words whitespace-pre-wrap">{m.kind === "text" ? m.text : `[${m.kind}]`}</div>
                      </div>
                    ))
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-[var(--g-border)] flex gap-2">
                <textarea
                  rows={1}
                  className="field flex-1 resize-none"
                  placeholder={__t("Ответ пользователю…")}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void sendReply(); } }}
                />
                <AdminButton variant="primary" onClick={() => void sendReply()} disabled={sending || !reply.trim()}>
                  <IconSend size={14} />
                  {sending ? __t("Отправка…") : __t("Ответить")}
                </AdminButton>
              </div>
            </div>
          )}
        </AdminCard>
      </div>
    </div>
  );
}
