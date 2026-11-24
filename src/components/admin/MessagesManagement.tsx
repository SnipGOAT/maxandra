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
  adminDate,
} from "./AdminUI";
import { IconRefreshCw, IconSearch, IconTrash } from "../ui";

interface AdminMessage {
  id: string;
  chat_id: string;
  chat_title?: string | null;
  chat_type?: string;
  sender_id: string;
  sender_name?: string | null;
  kind: string;
  text?: string | null;
  file_ref?: string | null;
  file_name?: string | null;
  created_at: number;
}

interface MessagesResponse {
  messages?: AdminMessage[];
  total?: number;
  page?: number;
  pages?: number;
}

export function AdminMessages() {
  const { pushToast } = useApp();
  const [messages, setMessages] = useState<AdminMessage[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [search, setSearch] = useState("");
  const [chatId, setChatId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async (targetPage = page) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: "30" });
      if (search.trim()) params.set("search", search.trim());
      if (chatId.trim()) params.set("chat_id", chatId.trim());
      const data = await net.adminGet<MessagesResponse>(`/messages?${params}`);
      setMessages(data.messages || []);
      setTotal(data.total || 0);
      setPages(Math.max(1, data.pages || 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить сообщения");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    const t = window.setTimeout(() => void load(1), 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, chatId]);

  useEffect(() => {
    void load(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const remove = async (m: AdminMessage) => {
    if (!window.confirm("Удалить это сообщение? Действие попадёт в аудит.")) return;
    try {
      await net.adminPost(`/messages/${m.id}/delete`, {});
      pushToast("success", "Сообщение удалено");
      await load();
    } catch (err) {
      pushToast("error", "Ошибка удаления", err instanceof Error ? err.message : "");
    }
  };

  return (
    <div className="space-y-4 max-w-[1200px]">
      <AdminPageHeader
        title="Сообщения"
        description="Поиск по всему контенту мессенджера и удаление спама, фишинга и мошеннических сообщений."
        actions={
          <AdminButton onClick={() => void load()}>
            <IconRefreshCw size={15} />
            Обновить
          </AdminButton>
        }
      />

      <AdminCard>
        <div className="flex flex-col md:flex-row gap-2">
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]">
              <IconSearch size={16} />
            </span>
            <input className="field pl-9" placeholder="Текст сообщения" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <input className="field md:w-[260px]" placeholder="ID чата (необязательно)" value={chatId} onChange={(e) => setChatId(e.target.value)} />
        </div>

        <div className="mt-3 text-[11px] text-[var(--tx-faint)]">
          Найдено: <span className="font-bold text-[var(--tx-dim)]">{total}</span>
        </div>

        {error && <div className="mt-3"><AdminError text={error} onRetry={() => void load()} /></div>}
        {loading ? (
          <AdminLoading />
        ) : messages.length === 0 ? (
          <AdminEmpty text="Сообщений не найдено." />
        ) : (
          <div className="mt-2">
            <AdminTable head={["Сообщение", "Отправитель", "Чат", "Тип", "Дата", ""]}>
              {messages.map((m) => (
                <tr key={m.id} className="border-b border-[var(--g-border)] last:border-0 hover:bg-[rgba(255,255,255,0.03)]">
                  <td className="px-3 py-2.5 max-w-[340px]">
                    <div className="text-[12px] text-[var(--tx)] break-words line-clamp-2">
                      {m.kind === "text" ? m.text || "(пусто)" : `[${m.kind}] ${m.text || ""}`}
                    </div>
                    {m.file_ref && (
                      <a href={net.fileUrl(m.file_ref)} target="_blank" rel="noreferrer" className="text-[11px] text-[var(--acc)] underline break-all">
                        Вложение: {m.file_name || m.file_ref}
                      </a>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[11.5px] text-[var(--tx-dim)] truncate max-w-[160px]">{m.sender_name || m.sender_id}</td>
                  <td className="px-3 py-2.5 text-[11.5px] text-[var(--tx-dim)] truncate max-w-[160px]">{m.chat_title || m.chat_id}</td>
                  <td className="px-3 py-2.5">
                    <AdminBadge tone={m.kind === "text" ? "neutral" : "info"}>{m.kind}</AdminBadge>
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-[var(--tx-dim)]">{adminDate(m.created_at)}</td>
                  <td className="px-3 py-2.5">
                    <AdminButton variant="danger" onClick={() => void remove(m)}>
                      <IconTrash size={14} />
                    </AdminButton>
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
