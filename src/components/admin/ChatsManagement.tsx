import { useEffect, useRef, useState } from "react";
import * as net from "../../lib/net";
import { useApp } from "../../state/store";
import { useRoute } from "../../lib/router";
import {
  AdminAttachment,
  AdminBadge,
  AdminButton,
  AdminCard,
  AdminEmpty,
  AdminError,
  AdminLoading,
  AdminPageHeader,
  AdminTable,
  adminDate,
  adminNum,
} from "./AdminUI";
import { IconClose, IconEye, IconLock, IconLockOpen, IconRefreshCw, IconSearch, IconTrash } from "../ui";

import { translate as __t } from "../../lib/i18n";

type ChatMode = "all" | "group" | "channel";

interface AdminChat {
  id: string;
  type: "direct" | "group" | "channel";
  title: string | null;
  avatar: string | null;
  description?: string;
  privacy?: string;
  members: number;
  created_at: number;
  last_text?: string | null;
  last_at?: number | null;
  frozen?: number;
  reports?: number;
}

interface ChatsResponse {
  chats?: AdminChat[];
  total?: number;
  page?: number;
  pages?: number;
}

interface ChatDetailResponse {
  chat?: AdminChat & { created_by?: string | null };
  members?: Array<{ id: string; name: string; username: string; role: string; joined_at: number }>;
  messages?: Array<{ id: string; sender_id: string; sender_name?: string; kind: string; text?: string | null; file_ref?: string | null; file_name?: string | null; file_mime?: string | null; created_at: number }>;
  reports?: number;
}

export function AdminChats({ mode }: { mode: ChatMode }) {
  const { pushToast } = useApp();
  const route = useRoute();
  const [chats, setChats] = useState<AdminChat[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"all" | "group" | "channel" | "suspicious">(mode === "all" ? "all" : mode);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<AdminChat | null>(null);
  const [detail, setDetail] = useState<ChatDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const detailSeqRef = useRef(0);

  const effectiveType = mode !== "all" ? mode : tab === "suspicious" ? "" : tab;

  const load = async (targetPage = page) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: "25" });
      if (effectiveType) params.set("type", effectiveType);
      if (search.trim()) params.set("search", search.trim());
      if (mode === "all" && tab === "suspicious") params.set("flagged", "1");
      const data = await net.adminGet<ChatsResponse>(`/chats?${params}`);
      setChats(data.chats || []);
      setTotal(data.total || 0);
      setPages(Math.max(1, data.pages || 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : __t("Не удалось загрузить чаты"));
    } finally {
      setLoading(false);
    }
  };

  /* Смена раздела «Чаты → Каналы → Группы» переиспользует компонент: без сброса
     вкладки и перезагрузки таблица оставалась от прошлого раздела. */
  useEffect(() => {
    setSelected(null);
    setDetail(null);
    setTab(mode === "all" ? "all" : mode);
    setSearch("");
    setPage(1);
  }, [mode]);

  useEffect(() => {
    setPage(1);
    const t = window.setTimeout(() => void load(1), 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, tab]);

  useEffect(() => {
    void load(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const openDetail = async (chat: AdminChat) => {
    const seq = ++detailSeqRef.current;
    setSelected(chat);
    setDetail(null);
    setDetailLoading(true);
    try {
      const data = await net.adminGet<ChatDetailResponse>(`/chats/${encodeURIComponent(chat.id)}`);
      if (seq !== detailSeqRef.current) return;
      setDetail(data);
      if (data.chat) setSelected({ ...chat, ...data.chat });
    } catch (err) {
      if (seq !== detailSeqRef.current) return;
      pushToast("error", __t("Не удалось открыть чат"), err instanceof Error ? err.message : "");
    } finally {
      if (seq === detailSeqRef.current) setDetailLoading(false);
    }
  };

  /* Прямой переход /admin/chats/:id открывает карточку чата. */
  useEffect(() => {
    if (route.name !== "adminChatDetail") return;
    let cancelled = false;
    detailSeqRef.current += 1;
    setDetailLoading(true);
    net.adminGet<ChatDetailResponse>(`/chats/${encodeURIComponent(route.chatId)}`)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        if (data.chat) setSelected(data.chat);
      })
      .catch((err) => pushToast("error", __t("Чат не найден"), err instanceof Error ? err.message : ""))
      .finally(() => { if (!cancelled) setDetailLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  const toggleFreeze = async (chat: AdminChat) => {
    const frozen = chat.frozen === 1;
    try {
      await net.adminPost(`/chats/${chat.id}/freeze`, { frozen: !frozen });
      setSelected((s) => (s && s.id === chat.id ? { ...s, frozen: frozen ? 0 : 1 } : s));
      pushToast("success", frozen ? __t("Чат разморожен") : __t("Чат заморожен: отправка сообщений запрещена"));
      await load();
      if (selected?.id === chat.id) void openDetail(chat);
    } catch (err) {
      pushToast("error", __t("Ошибка заморозки"), err instanceof Error ? err.message : "");
    }
  };

  const deleteChat = async (chat: AdminChat) => {
    if (!window.confirm(__t("Удалить чат «{0}» со всеми сообщениями?", { 0: chat.title || chat.id }))) return;
    try {
      await net.adminPost(`/chats/${chat.id}/delete`, {});
      pushToast("success", __t("Чат удалён"));
      setSelected(null);
      await load();
    } catch (err) {
      pushToast("error", __t("Ошибка удаления чата"), err instanceof Error ? err.message : "");
    }
  };

  const removeMember = async (chatId: string, userId: string) => {
    try {
      await net.adminPost(`/chats/${chatId}/members/${userId}/remove`, {});
      pushToast("success", __t("Участник исключён"));
      const chat = chats.find((c) => c.id === chatId) || selected;
      if (chat) void openDetail(chat);
    } catch (err) {
      pushToast("error", __t("Ошибка исключения"), err instanceof Error ? err.message : "");
    }
  };

  const deleteMessage = async (chat: AdminChat, messageId: string) => {
    try {
      await net.adminPost(`/messages/${messageId}/delete`, {});
      pushToast("success", __t("Сообщение удалено"));
      void openDetail(chat);
    } catch (err) {
      pushToast("error", __t("Ошибка удаления сообщения"), err instanceof Error ? err.message : "");
    }
  };

  const changeRole = async (chatId: string, userId: string, role: string) => {
    try {
      await net.adminPost(`/chats/${chatId}/members/${userId}/role`, { role });
      pushToast("success", __t("Роль изменена"));
      const chat = chats.find((c) => c.id === chatId) || selected;
      if (chat) void openDetail(chat);
    } catch (err) {
      pushToast("error", __t("Не удалось изменить роль"), err instanceof Error ? err.message : "");
    }
  };

  const publishToChannel = async (chatId: string, text: string) => {
    try {
      await net.adminPost(`/chats/${chatId}/publish`, { text });
      pushToast("success", __t("Опубликовано"));
      const chat = chats.find((c) => c.id === chatId) || selected;
      if (chat) void openDetail(chat);
    } catch (err) {
      pushToast("error", __t("Не удалось опубликовать"), err instanceof Error ? err.message : "");
    }
  };

  const title = mode === "channel" ? __t("Каналы") : mode === "group" ? __t("Группы") : __t("Чаты");

  return (
    <div className="space-y-4 max-w-[1200px]">
      <AdminPageHeader
        title={title}
        description={__t("Модерация диалогов, групп и каналов: заморозка, удаление, участники и сообщения.")}
        actions={
          <AdminButton onClick={() => void load()}>
            <IconRefreshCw size={15} />
            {__t("Обновить")}</AdminButton>
        }
      />

      <AdminCard>
        <div className="flex flex-col md:flex-row gap-2 md:items-center">
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]">
              <IconSearch size={16} />
            </span>
            <input className="field pl-9" placeholder={__t("Поиск по названию или ID чата")} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {mode === "all" && (
            <div className="flex gap-1.5 flex-wrap">
              {([
                ["all", __t("Все")],
                ["group", __t("Группы")],
                ["channel", __t("Каналы")],
                ["suspicious", __t("Подозрительные")],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => { setTab(id); setPage(1); }}
                  className={`rounded-xl px-3 py-1.5 text-[12px] font-bold cursor-pointer ${
                    tab === id ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)] border border-[var(--g-border)]"
                  }`}
                  style={tab === id ? { background: "var(--acc)" } : undefined}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-3 text-[11px] text-[var(--tx-faint)]">
          {`${__t("Найдено:")} `}<span className="font-bold text-[var(--tx-dim)]">{adminNum(total)}</span>
        </div>

        {error && <div className="mt-3"><AdminError text={error} onRetry={() => void load()} /></div>}
        {loading ? (
          <AdminLoading />
        ) : chats.length === 0 ? (
          <AdminEmpty text={__t("Чаты не найдены.")} />
        ) : (
          <div className="mt-2">
            <AdminTable head={[__t("Чат"), __t("Тип"), __t("Участники"), __t("Последнее"), __t("Статус"), __t("Действия")]}>
              {chats.map((c) => (
                <tr key={c.id} className="border-b border-[var(--g-border)] last:border-0 hover:bg-[var(--g-hover)]">
                  <td className="px-3 py-2.5">
                    <div className="text-[12.5px] font-bold text-[var(--tx)] truncate max-w-[260px]">{c.title || __t("Без названия")}</div>
                    <div className="text-[10.5px] text-[var(--tx-faint)] truncate max-w-[260px]">{c.last_text || c.id}</div>
                  </td>
                  <td className="px-3 py-2.5">
                    <AdminBadge tone={c.type === "channel" ? "info" : c.type === "group" ? "warning" : "neutral"}>
                      {c.type === "channel" ? __t("канал") : c.type === "group" ? __t("группа") : __t("диалог")}
                    </AdminBadge>
                  </td>
                  <td className="px-3 py-2.5 text-[11.5px] text-[var(--tx-dim)]">{adminNum(c.members)}</td>
                  <td className="px-3 py-2.5 text-[11px] text-[var(--tx-dim)]">{adminDate(c.last_at || c.created_at)}</td>
                  <td className="px-3 py-2.5">
                    {c.frozen === 1 ? <AdminBadge tone="warning">{__t("заморожен")}</AdminBadge> : <AdminBadge tone="success">{__t("активен")}</AdminBadge>}
                    {Number(c.reports || 0) > 0 && <span className="ml-1"><AdminBadge tone="danger">{c.reports} {__t("жалоб")}</AdminBadge></span>}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      <AdminButton variant="ghost" onClick={() => void openDetail(c)}>
                        <IconEye size={14} />
                        {__t("Открыть")}</AdminButton>
                      <AdminButton variant={c.frozen === 1 ? "secondary" : "ghost"} onClick={() => void toggleFreeze(c)}>
                        {c.frozen === 1 ? <IconLockOpen size={14} /> : <IconLock size={14} />}
                        {c.frozen === 1 ? __t("Разморозить") : __t("Заморозить")}
                      </AdminButton>
                      <AdminButton variant="danger" onClick={() => void deleteChat(c)}>
                        <IconTrash size={14} />
                      </AdminButton>
                    </div>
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

      {selected && (
        <ChatDrawer
          chat={selected}
          detail={detail}
          loading={detailLoading}
          onClose={() => { setSelected(null); setDetail(null); }}
          onFreeze={() => void toggleFreeze(selected)}
          onDelete={() => void deleteChat(selected)}
          onRemoveMember={(uid) => void removeMember(selected.id, uid)}
          onChangeRole={(uid, role) => void changeRole(selected.id, uid, role)}
          onPublish={(text) => publishToChannel(selected.id, text)}
          onDeleteMessage={(mid) => void deleteMessage(selected, mid)}
        />
      )}
    </div>
  );
}

function ChatDrawer({
  chat,
  detail,
  loading,
  onClose,
  onFreeze,
  onDelete,
  onRemoveMember,
  onChangeRole,
  onPublish,
  onDeleteMessage,
}: {
  chat: AdminChat;
  detail: ChatDetailResponse | null;
  loading: boolean;
  onClose: () => void;
  onFreeze: () => void;
  onDelete: () => void;
  onRemoveMember: (userId: string) => void;
  onChangeRole: (userId: string, role: string) => void;
  onPublish: (text: string) => Promise<void>;
  onDeleteMessage: (messageId: string) => void;
}) {
  const frozen = chat.frozen === 1;
  const [publishText, setPublishText] = useState("");
  const [publishing, setPublishing] = useState(false);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.55)]" onClick={onClose}>
      <div className="glass-panel rounded-[var(--radius-panel)] w-full max-w-[760px] max-h-[85dvh] overflow-y-auto scroll-slim p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display font-bold text-[19px] text-[var(--tx)] truncate">{chat.title || __t("Без названия")}</h2>
            <p className="text-[12px] text-[var(--tx-dim)]">
              {chat.type === "channel" ? __t("канал") : chat.type === "group" ? __t("группа") : __t("диалог")} {`${__t("· участников")} `}{adminNum(chat.members)} · {chat.id}
            </p>
          </div>
          <button onClick={onClose} className="text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer" aria-label={__t("Закрыть")}>
            <IconClose size={20} />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 mt-3">
          {frozen ? <AdminBadge tone="warning">{__t("заморожен")}</AdminBadge> : <AdminBadge tone="success">{__t("активен")}</AdminBadge>}
          {chat.privacy === "private" ? <AdminBadge>{__t("приватный")}</AdminBadge> : <AdminBadge tone="info">{__t("публичный")}</AdminBadge>}
          {Number(detail?.reports || 0) > 0 && <AdminBadge tone="danger">{detail?.reports} {__t("жалоб")}</AdminBadge>}
        </div>

        {loading ? (
          <AdminLoading text={__t("Загружаем участников и сообщения…")} />
        ) : (
          <>
            <h3 className="text-[12px] font-bold text-[var(--tx-faint)] mt-5">{__t("Участники")}</h3>
            {(detail?.members || []).length === 0 ? (
              <p className="text-[12px] text-[var(--tx-dim)] mt-2">{__t("Участников нет.")}</p>
            ) : (
              <ul className="mt-2 space-y-1.5 max-h-[180px] overflow-y-auto scroll-slim">
                {detail!.members!.map((m) => (
                  <li key={m.id} className="rounded-xl border border-[var(--g-border)] px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[12px] font-bold text-[var(--tx)] truncate">{m.name}</div>
                      <div className="text-[10.5px] text-[var(--tx-faint)]">@{m.username} · {m.role === "owner" ? __t("владелец") : m.role === "admin" ? __t("админ") : __t("участник")}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <select value={m.role} onChange={(e) => onChangeRole(m.id, e.target.value)} aria-label={__t("Роль {0}", { 0: m.name })}
                        className="bg-[var(--g-panel)] border border-[var(--g-border)] rounded-lg px-2 py-1.5 text-[11.5px] text-[var(--tx)]">
                        <option value="member">{__t("Участник")}</option>
                        <option value="admin">{__t("Админ")}</option>
                        <option value="owner">{__t("Владелец")}</option>
                      </select>
                      <AdminButton variant="danger" onClick={() => onRemoveMember(m.id)}>{__t("Исключить")}</AdminButton>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {chat.type === "channel" && (
              <div className="mt-5 rounded-xl border border-[var(--g-border)] p-3">
                <h3 className="text-[12px] font-bold text-[var(--tx-faint)] mb-2">{__t("Публикация в канал")}</h3>
                <div className="flex flex-col sm:flex-row gap-2">
                  <textarea value={publishText} onChange={(e) => setPublishText(e.target.value)} rows={2} placeholder={__t("Текст публикации…")} className="flex-1 min-w-0 field resize-none" />
                  <AdminButton variant="primary" disabled={!publishText.trim() || publishing} onClick={async () => {
                    setPublishing(true);
                    try { await onPublish(publishText.trim()); setPublishText(""); } finally { setPublishing(false); }
                  }}>{publishing ? __t("Публикация…") : __t("Опубликовать")}</AdminButton>
                </div>
              </div>
            )}

            <h3 className="text-[12px] font-bold text-[var(--tx-faint)] mt-5">{__t("Последние сообщения")}</h3>
            {(detail?.messages || []).length === 0 ? (
              <p className="text-[12px] text-[var(--tx-dim)] mt-2">{__t("Сообщений нет.")}</p>
            ) : (
              <ul className="mt-2 space-y-1.5 max-h-[220px] overflow-y-auto scroll-slim">
{detail!.messages!.map((m) => (
  <li key={m.id} className="rounded-xl border border-[var(--g-border)] px-3 py-2">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="text-[10.5px] text-[var(--tx-faint)]">{m.sender_name || m.sender_id} · {adminDate(m.created_at)}</div>
        <div className="text-[12px] text-[var(--tx)] break-words">{m.kind === "text" ? m.text : `[${m.kind}]`}</div>
        {m.file_ref && (
          <AdminAttachment fileRef={m.file_ref} image={!!m.file_mime?.startsWith("image/")} name={m.file_name} />
        )}
      </div>
      <AdminButton variant="danger" onClick={() => onDeleteMessage(m.id)}>
        <IconTrash size={13} />
      </AdminButton>
    </div>
  </li>
))}
              </ul>
            )}
          </>
        )}

        <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-[var(--g-border)]">
          <AdminButton variant={frozen ? "secondary" : "danger"} onClick={onFreeze}>
            {frozen ? <IconLockOpen size={14} /> : <IconLock size={14} />}
            {frozen ? __t("Разморозить чат") : __t("Заморозить чат")}
          </AdminButton>
          <AdminButton variant="danger" onClick={onDelete}>
            <IconTrash size={14} />
            {__t("Удалить чат")}</AdminButton>
        </div>
      </div>
    </div>
  );
}
