import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useAppState, useAppActions } from "../state/store";
import type { TypingInfo } from "../state/store";
import { formatListTime, plural, isVibrationEnabled } from "../lib/utils";
import { typingPreviewMany } from "../lib/realtime";
import { stickerPreviewText } from "../lib/stickers";
import {
  Avatar, ConfirmModal, EmptyState, GlassButton, IconArchive, IconBellOff, IconBookmark, IconChats, IconCheck, IconChecks,
  IconClose, IconMegaphone, IconPin, IconPlus, IconSearch, IconTrash, IconUsers, MenuRow, MODAL_BACKDROP, ModalPortal, Spinner, useEscapeClose,
} from "./ui";
import { NotificationBell } from "./NotificationBell";
import { StoriesBar } from "./Stories";
import { BirthdayFriendsBanner } from "./BirthdayEffects";

type Folder = "all" | "direct" | "group" | "channel" | `custom:${string}`;
interface CustomFolder { id: string; title: string; emoji: string; chat_ids: string[] }

export default function ChatsList() {
  const { user, tick, chatId, presence, typing, unreadNotificationsCount, notifications } = useAppState();
  const { openChat, pushToast, setTab, markNotificationRead, markAllNotificationsRead, deleteNotification, clearAllNotifications, loadNotifications } = useAppActions();
  const [query, setQuery] = useState("");
  const [folder, setFolder] = useState<Folder>("all");
  /* Пользовательские папки (сервер): вкладки в списке чатов + фильтр по chat_ids. */
  const [customFolders, setCustomFolders] = useState<CustomFolder[]>([]);
  useEffect(() => {
    if (!user || !net.isServer()) return;
    let alive = true;
    const load = () => {
      void net.apiChatFolders().then((res) => {
        if (!alive) return;
        const rows = (Array.isArray(res?.folders) ? res.folders : []) as Array<Record<string, unknown>>;
        setCustomFolders(rows.map((f) => ({
          id: String(f.id), title: String(f.title || "Папка"), emoji: String(f.emoji || "📁"),
          chat_ids: Array.isArray(f.chat_ids) ? (f.chat_ids as string[]).map(String) : [],
        })));
      }).catch(() => { /* нет сети */ });
    };
    load();
    const onChange = () => load();
    window.addEventListener("maxandra:folders-changed", onChange);
    return () => { alive = false; window.removeEventListener("maxandra:folders-changed", onChange); };
  }, [user]);
  const [showNew, setShowNew] = useState(false);
  useEffect(() => {
    const onNew = () => setShowNew(true);
    window.addEventListener("maxandra:new-chat", onNew);
    return () => window.removeEventListener("maxandra:new-chat", onNew);
  }, []);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [chatMenu, setChatMenu] = useState<{
    id: string; pinned: boolean; archived: boolean; muted: boolean;
    type: "direct" | "group" | "channel"; saved: boolean; title: string; x: number; y: number;
  } | null>(null);
  const [confirmDel, setConfirmDel] = useState<{ id: string; title: string; type: string } | null>(null);

  const chats = useMemo(() => (user ? db.listChats(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setChatMenu(null); }, [chats.length]);
  /* Скрывшие время входа: «в сети» им не показываем, даже если запись presence
     ещё не успела устареть (сервер убирает их из списка онлайн, но не мгновенно). */
  const hiddenSeen = useMemo(() => {
    const s = new Set<string>();
    for (const c of chats) {
      if (c.other && db.getSettings(c.other.id).prefs.hideLastSeen) s.add(c.other.id);
    }
    return s;
  }, [chats]);

  if (!user) return null;

  const visible = chats.filter((c) => !c.archived);
  const archived = chats.filter((c) => c.archived);
  const q = query.trim().toLowerCase();
  const inFolder = (c: db.ChatListItem) => {
    if (folder === "all") return true;
    if (folder.startsWith("custom:")) {
      const id = folder.slice(7);
      return !!customFolders.find((f) => f.id === id)?.chat_ids.includes(c.id);
    }
    return c.type === folder;
  };
  const filtered = visible.filter((c) => {
    if (!inFolder(c)) return false;
    if (!q) return true;
    const name = c.type === "direct" && !c.other ? "Избранное" : c.type === "direct" ? (c.other?.name ?? "") : c.title;
    const uname = c.type === "direct" ? (c.other?.username ?? "") : "";
    return name.toLowerCase().includes(q) || uname.toLowerCase().includes(q);
  });

  const folders: Array<{ id: Folder; label: string; count: number }> = [
    { id: "all", label: "Все", count: visible.length },
    { id: "direct", label: "Личные", count: visible.filter((c) => c.type === "direct").length },
    { id: "group", label: "Группы", count: visible.filter((c) => c.type === "group").length },
    { id: "channel", label: "Каналы", count: visible.filter((c) => c.type === "channel").length },
    ...customFolders.map((f) => ({
      id: `custom:${f.id}` as Folder,
      label: `${f.emoji} ${f.title}`,
      count: visible.filter((c) => f.chat_ids.includes(c.id)).length,
    })),
  ];

  const openMenuFor = (c: db.ChatListItem, x: number, y: number) =>
    setChatMenu({
      id: c.id, pinned: c.pinned, archived: c.archived, muted: c.muted, type: c.type,
      saved: c.type === "direct" && !c.other,
      title: c.type === "direct" && !c.other ? "Избранное" : c.type === "direct" ? (c.other?.name ?? "Диалог") : c.title,
      x, y,
    });

  return (
    <div className="flex flex-col h-full min-h-0" onClick={() => { setChatMenu(null); }}>
      {/* Шапка */}
      <div className="px-5 pt-5 pb-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button type="button" onClick={() => setTab("profile")}
            aria-label="Мой профиль" title="Мой профиль"
            className="shrink-0 rounded-full cursor-pointer control-motion hover:opacity-90">
            <Avatar name={user.name} avatar={user.avatar} video={user.video_avatar} size={34} />
          </button>
          <h2 className="font-display font-bold text-[21px] text-[var(--tx)] truncate">Чаты</h2>
        </div>
        <div className="flex items-center gap-1.5">
          <NotificationBell
            count={unreadNotificationsCount}
            notifications={notifications.slice(0, 50)}
            onMarkRead={markNotificationRead}
            onMarkAllRead={markAllNotificationsRead}
            onDelete={deleteNotification}
            onClearAll={clearAllNotifications}
            onOpenChat={(cid) => openChat(cid)}
          />
          <button type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("maxandra:open-search"))} aria-label="Глобальный поиск" title="Глобальный поиск (Ctrl+K)"
            className="glass-soft rounded-xl p-2.5 text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer hover:border-[var(--g-border-hi)] control-motion">
            <IconSearch size={20} sw={2} />
          </button>
          <button type="button"
            onClick={() => setShowNew(true)} aria-label="Новый чат"
            className="glass-soft rounded-xl p-2.5 text-[var(--acc)] cursor-pointer hover:border-[var(--g-border-hi)] control-motion">
            <IconPlus size={20} sw={2.2} />
          </button>
        </div>
      </div>

      {/* Поиск */}
      <div className="px-4 pb-2">
        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={17} /></span>
          <input className="field pl-10" placeholder="Поиск чатов и людей" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {/* Папки */}
      <div className="px-4 pb-2 flex gap-1.5 overflow-x-auto scroll-slim">
        {folders.map((f) => (
          <button key={f.id} onClick={() => setFolder(f.id)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-bold control-motion cursor-pointer border ${
              folder === f.id
                ? "text-[var(--acc-ink)] border-transparent"
                : "glass-flat text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}
            style={folder === f.id ? { background: "var(--acc)" } : undefined}>
            {f.label}{f.count > 0 && <span className="ml-1.5 opacity-70">{f.count}</span>}
          </button>
        ))}
      </div>

      {/* Истории */}
      <StoriesBar />
      <BirthdayFriendsBanner />

      {/* Список */}
      <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-2.5 pb-4">
        {filtered.length === 0 ? (
          visible.length === 0 ? (
            <EmptyState icon={<IconChats size={34} />} title="Пока нет чатов"
              text="Найдите пользователя по имени или логину — или создайте группу либо канал.">
              <GlassButton variant="primary" size="md" onClick={() => setShowNew(true)}>
                <IconSearch size={17} /> Начать общение
              </GlassButton>
            </EmptyState>
          ) : (
            <EmptyState icon={<IconSearch size={32} />} title="Ничего не найдено" text={`По запросу «${query}» чатов нет.`} />
          )
        ) : (
          <div className="space-y-1">
            <AnimatePresence initial={false}>
              {filtered.map((c) => (
                <ChatRow key={c.id} c={c} meId={user.id} active={chatId === c.id}
                  online={c.type === "direct" && !!c.other && presence[c.other.id] !== undefined && !hiddenSeen.has(c.other.id)}
                  typists={typing[c.id] ? Object.values(typing[c.id]) : undefined}
                  onOpen={() => openChat(c.id)}
                  onMenu={(x, y) => openMenuFor(c, x, y)} />
              ))}
            </AnimatePresence>
          </div>
        )}

        {/* Архив */}
        {archived.length > 0 && (
          <div className="mt-2">
            <button onClick={() => setArchiveOpen((v) => !v)}
              className="w-full flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-[13px] font-bold text-[var(--tx-dim)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
              <IconArchive size={17} /> Архив · {archived.length}
              <span className="ml-auto text-[11px]">{archiveOpen ? "свернуть" : "показать"}</span>
            </button>
            <AnimatePresence>
              {archiveOpen && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  {archived.map((c) => (
                    <ChatRow key={c.id} c={c} meId={user.id} active={chatId === c.id} dimmed
                      online={c.type === "direct" && !!c.other && presence[c.other.id] !== undefined && !hiddenSeen.has(c.other.id)}
                      typists={typing[c.id] ? Object.values(typing[c.id]) : undefined}
                      onOpen={() => openChat(c.id)}
                      onMenu={(x, y) => openMenuFor(c, x, y)} />
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* Контекстное меню чата */}
      <AnimatePresence>
        {chatMenu && (
          <ModalPortal>
            <div className="fixed inset-0 z-40" onClick={() => setChatMenu(null)} />
            <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.92 }}
              transition={{ duration: 0.14 }} className="fixed z-50 glass-deep rounded-2xl p-1.5 w-56"
              style={{ left: chatMenu.x, top: chatMenu.y }} onClick={(e) => e.stopPropagation()}>
              <MenuRow icon={<IconPin size={16} />} label={chatMenu.pinned ? "Открепить" : "Закрепить"}
                onClick={() => { db.togglePin(user.id, chatMenu.id); setChatMenu(null); }} />
              <MenuRow icon={<IconBellOff size={16} />} label={chatMenu.muted ? "Включить звук" : "Без звука"}
                onClick={() => { db.setMuted(user.id, chatMenu.id, !chatMenu.muted); setChatMenu(null); }} />
              <MenuRow icon={<IconArchive size={16} />} label={chatMenu.archived ? "Вернуть из архива" : "В архив"}
                onClick={() => { db.setArchived(user.id, chatMenu.id, !chatMenu.archived); setChatMenu(null); }} />
              {/* Удалить чат может только владелец группы/канала (сервер разрешает
                  chat.delete лишь owner; личные чаты не удаляются, у них нет владельца). */}
              {!chatMenu.saved && chatMenu.type !== "direct" && db.getChatMeta(chatMenu.id, user.id)?.myRole === "owner" && (
                <MenuRow danger icon={<IconTrash size={16} />}
                  label={chatMenu.type === "channel" ? "Удалить канал" : "Удалить группу"}
                  onClick={() => { setConfirmDel({ id: chatMenu.id, title: chatMenu.title, type: chatMenu.type }); setChatMenu(null); }} />
              )}
            </motion.div>
          </ModalPortal>
        )}
      </AnimatePresence>

      {/* Подтверждение удаления чата */}
      <AnimatePresence>
        {confirmDel && (
          <ConfirmModal
            title={confirmDel.type === "channel" ? "Удалить канал?" : confirmDel.type === "group" ? "Удалить группу?" : "Удалить чат?"}
            text={`«${confirmDel.title}» и вся история сообщений будут удалены без возможности восстановления.`}
            confirmLabel="Удалить"
            onCancel={() => setConfirmDel(null)}
            onConfirm={() => {
              db.deleteChat(confirmDel.id);
              pushToast("info", confirmDel.type === "channel" ? "Канал удалён" : confirmDel.type === "group" ? "Группа удалена" : "Чат удалён");
              setConfirmDel(null);
            }} />
        )}
      </AnimatePresence>

      <AnimatePresence>{showNew && <NewChatModal onClose={() => setShowNew(false)} />}</AnimatePresence>
    </div>
  );
}

/* ================= СТРОКА ЧАТА ================= */
function ChatRow({ c, meId, active, online, typists, onOpen, onMenu, dimmed = false }: {
  c: db.ChatListItem; meId: string; active: boolean; online: boolean; typists?: TypingInfo[];
  onOpen: () => void; onMenu: (x: number, y: number) => void; dimmed?: boolean;
}) {
  const longPress = useRef<number | null>(null);
  const moved = useRef(false);
  const pressStart = useRef({ x: 0, y: 0 });
  const isDirect = c.type === "direct";
  const saved = isDirect && !c.other;
  const name = saved ? "Избранное" : isDirect ? (c.other?.name ?? "Диалог") : c.title;
  const avatar = isDirect ? c.other?.avatar : c.avatar;
  const avatarVideo = isDirect ? c.other?.video_avatar : c.videoAvatar;
  const hasDraft = c.draft.length > 0;
  /* «Печатает…» важнее последнего сообщения и черновика — так видно, что
     собеседник уже активно набирает ответ. */
  const typingLabel = typingPreviewMany(typists, c.type);
  const typingActive = typingLabel !== null;
  /* В группах, как в Telegram, перед превью показываем имя автора сообщения. */
  const groupSender = c.type === "group" && c.last && c.last.sender_id !== meId ? db.getUser(c.last.sender_id) : null;
  const previewPrefix = c.last && c.last.sender_id === meId ? "Вы: " : groupSender ? `${db.displayName(groupSender)}: ` : "";
  const preview = typingLabel ?? (hasDraft
      ? `Черновик: ${c.draft}`
      : c.last
        ? previewPrefix +
          (c.last.kind === "image" ? "Фотография" : c.last.kind === "voice" ? "Голосовое" : c.last.kind === "video" ? "Видеосообщение" : c.last.kind === "poll" ? "Опрос" : c.last.kind === "file" ? `Файл · ${c.last.file_name}` : c.last.kind === "sticker" ? stickerPreviewText(c.last.text) : c.last.text)
        : "Нет сообщений");
  /* Как в Telegram: «Вы:» / «Черновик:» в превью подсвечиваются акцентом. */
  const previewMatch = !typingActive ? preview.match(/^([^:]{1,24}):\s+([\s\S]*)$/) : null;

  return (
    <button
      onClick={() => { if (!moved.current) onOpen(); }}
      onContextMenu={(e) => { e.preventDefault(); onMenu(Math.min(e.clientX, window.innerWidth - 230), Math.min(e.clientY, window.innerHeight - 190)); }}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse") return;
        moved.current = false;
        pressStart.current = { x: e.clientX, y: e.clientY };
        longPress.current = window.setTimeout(() => {
          longPress.current = null;
          moved.current = true;
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          onMenu(Math.min(r.left + 40, window.innerWidth - 230), Math.min(r.top + 10, window.innerHeight - 190));
          if (isVibrationEnabled()) { try { navigator.vibrate?.(30); } catch { /* нет вибрации */ } }
        }, 480);
      }}
      onPointerMove={(e) => {
        if (!longPress.current) return;
        /* Вертикальный скролл — не долгое нажатие: отменяем таймер только при
           реальном смещении пальца (>8px), чтобы дрожание не ломало long-press. */
        const dx = e.clientX - pressStart.current.x;
        const dy = e.clientY - pressStart.current.y;
        if (dx * dx + dy * dy > 64) {
          window.clearTimeout(longPress.current);
          longPress.current = null;
          moved.current = true;
        }
      }}
      onPointerUp={() => { if (longPress.current) { window.clearTimeout(longPress.current); longPress.current = null; } }}
      onPointerCancel={() => { if (longPress.current) { window.clearTimeout(longPress.current); longPress.current = null; } moved.current = true; }}
      className={`cv-row w-full text-left rounded-2xl px-3 py-3 flex items-center gap-3 control-motion cursor-pointer select-none touch-pan-y ${
        active ? "glass-flat" : "hover:bg-[var(--g-hover)]"} ${dimmed ? "opacity-70" : ""}`}>
      {saved ? (
        <span className="w-[50px] h-[50px] rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0"
          style={{ background: "var(--acc)" }}>
          <IconBookmark size={22} sw={2} />
        </span>
      ) : (
        <Avatar name={name} avatar={avatar} video={avatarVideo} size={50} online={online} />
      )}
      <span className="flex-1 min-w-0 block">
          <span className="flex items-baseline justify-between gap-2">
            <span className="font-bold text-[15px] text-[var(--tx)] truncate inline-flex items-center gap-1.5">
              {c.pinned && <IconPin size={13} className="text-[var(--acc)] shrink-0" />}
              {c.type === "channel" && <IconMegaphone size={13} className="text-[var(--acc-2)] shrink-0" />}
              {c.type === "group" && <IconUsers size={13} className="text-[var(--tx-dim)] shrink-0" />}
              {name}
            </span>
            {c.last && (
              <span className="flex items-center gap-1 shrink-0">
                {/* статус последнего сообщения, если оно моё: отправлено / доставлено / прочитано */}
                {c.last.sender_id === meId && (
                  <span className={c.lastRead ? "text-[var(--acc)]" : "text-[var(--tx-faint)]"}
                    title={c.lastRead ? "Прочитано" : c.lastDelivered ? "Доставлено" : "Отправлено"}>
                    {c.lastRead || c.lastDelivered ? <IconChecks size={13} sw={2.2} /> : <IconCheck size={13} sw={2.2} />}
                  </span>
                )}
                <span className="text-[11.5px] text-[var(--tx-faint)]">{formatListTime(c.last.created_at)}</span>
              </span>
            )}
          </span>
        <span className="flex items-center justify-between gap-2 mt-0.5">
          <span className={`text-[13.5px] truncate ${typingActive ? "text-[var(--acc)] font-semibold" : hasDraft ? "text-[var(--acc)] font-semibold" : "text-[var(--tx-dim)]"}`}>
            {previewMatch ? <><span className="text-[var(--acc)] font-semibold">{previewMatch[1]}:</span> <span>{previewMatch[2]}</span></> : preview}
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            {c.muted && <IconBellOff size={14} className="text-[var(--tx-faint)]" />}
            {c.unread > 0 && (
              <span
                className={`min-w-[22px] h-[22px] px-1.5 rounded-full text-[11.5px] font-bold flex items-center justify-center ${c.muted ? "bg-[var(--g-hover)] text-[var(--tx-dim)]" : "text-[var(--acc-ink)]"}`}
                style={c.muted ? undefined : { background: "var(--acc)" }}>
                {c.unread}
              </span>
            )}
          </span>
        </span>
      </span>
    </button>
  );
}

/* ================= НОВЫЙ ЧАТ / ГРУППА / КАНАЛ ================= */
function NewChatModal({ onClose }: { onClose: () => void }) {
  const { user, tick } = useAppState();
  const { openChat, pushToast } = useAppActions();
  const [mode, setMode] = useState<"direct" | "group" | "channel">("direct");
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [groupPublic, setGroupPublic] = useState(false);
  const [inviteLink, setInviteLink] = useState("");
  const [joining, setJoining] = useState(false);
  const [publicChannels, setPublicChannels] = useState<net.PublicChannel[]>([]);
  useEffect(() => {
    if (!user || !net.isServer()) { setPublicChannels([]); return; }
    let alive = true;
    void net.apiPublicChannels("").then((r) => { if (alive) setPublicChannels(r); }).catch(() => { /* noop */ });
    return () => { alive = false; };
  }, [user?.id]);
  const channels = useMemo(() => {
    const local = user ? db.listChannels(user.id).map((c) => ({ id: c.id, title: c.title, subscribed: c.subscribed, invite_link: null as string | null })) : [];
    const seen = new Set(local.map((c) => c.id));
    return [...local, ...publicChannels.filter((p) => !seen.has(p.id)).map((p) => ({ id: p.id, title: p.title, subscribed: !!p.joined, invite_link: p.invite_link }))];
  }, [user, tick, publicChannels]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Хук — до раннего return (иначе смена user ломает порядок хуков) */
  const people = useMemo(() => (user ? db.searchUsers(query, user.id) : []), [query, user?.id, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEscapeClose(true, onClose);
  if (!user) return null;

  const startDirect = (otherId: string) => {
    const id = db.openDirectChat(user.id, otherId);
    openChat(id);
    onClose();
  };
  const makeGroup = () => {
    try {
      const id = db.createGroup(user.id, title, picked, groupPublic ? "public" : "private");
      openChat(id);
      pushToast("success", "Группа создана", `«${title.trim()}» · ${picked.length + 1} ${plural(picked.length + 1, "участник", "участника", "участников")}`);
      onClose();
    } catch (e) { pushToast("error", "Не получилось", e instanceof Error ? e.message : undefined); }
  };
  const joinByLink = async () => {
    if (!inviteLink || !user) return;
    setJoining(true);
    try {
      let chatId: string | null = null;
      let name = "";
      if (db.isServer()) {
        const r = await net.apiJoinChannel(inviteLink);
        if (r) { chatId = r.chatId; name = r.title; await db.resyncNow(); }
      } else {
        chatId = db.joinChannelByLinkLocal(inviteLink, user.id);
        if (chatId) name = db.getChatMeta(chatId, user.id)?.title ?? "";
      }
      if (chatId) {
        pushToast("success", "Вы подписались", name || "Канал");
        openChat(chatId);
        onClose();
      } else {
        pushToast("error", "Канал не найден", "Проверьте ссылку — возможно, она устарела");
      }
    } catch (e) {
      pushToast("error", "Не удалось вступить", e instanceof Error ? e.message : "Ошибка сети");
    } finally {
      setJoining(false);
    }
  };

  const makeChannel = () => {
    try {
      const id = db.createChannel(user.id, title);
      openChat(id);
      pushToast("success", "Канал создан", `«${title.trim()}» · писать можете только вы`);
      onClose();
    } catch (e) { pushToast("error", "Не получилось", e instanceof Error ? e.message : undefined); }
  };

  return (
    <ModalPortal>
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={MODAL_BACKDROP} onClick={onClose}>
      <motion.div initial={{ opacity: 0, y: 14, scale: 0.975 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.985, pointerEvents: "none" }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }} onClick={(e) => e.stopPropagation()}
        className="glass-panel rounded-[var(--radius-panel)] w-full max-w-[440px] max-h-[85dvh] flex flex-col overflow-hidden">
        <div className="px-6 pt-5 pb-4 flex items-center justify-between">
          <h3 className="font-display font-bold text-[18px] text-[var(--tx)]">Новое сообщение</h3>
          <button onClick={onClose} aria-label="Закрыть" className="text-[var(--tx-faint)] hover:text-[var(--tx)] control-motion cursor-pointer"><IconClose size={20} /></button>
        </div>

        <div className="px-6">
          <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-3 gap-1.5">
            {([["direct", "Чат"], ["group", "Группа"], ["channel", "Канал"]] as const).map(([m, label]) => (
              <button key={m} onClick={() => setMode(m)}
                className={`rounded-[var(--radius-control)] py-2 text-[13.5px] font-bold control-motion cursor-pointer ${mode === m ? "text-[var(--acc-ink)] bg-[var(--acc)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                <span className="relative z-10">{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="px-6 py-4 flex-1 min-h-0 overflow-y-auto scroll-slim">
          {mode === "direct" ? (
            <>
              <div className="relative mb-3">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={16} /></span>
                <input autoFocus className="field pl-10" placeholder="Имя или логин" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              {people.length === 0 ? (
                <div className="text-center py-8">
                  <div className="glass-soft w-14 h-14 rounded-2xl mx-auto flex items-center justify-center text-[var(--acc)] mb-3"><IconUsers size={26} /></div>
                  <p className="text-[14px] text-[var(--tx-dim)] max-w-[260px] mx-auto leading-relaxed">
                    {query ? "Пользователи не найдены." : "Начните вводить имя или логин, чтобы найти людей."}
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  {people.map((p) => (
                    <button key={p.id}
                      onClick={() => startDirect(p.id)}
                      className="w-full flex items-center gap-3 rounded-[var(--radius-card)] px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion text-left cursor-pointer">
                      <Avatar name={p.name} avatar={p.avatar} video={p.video_avatar} size={42} />
                      <span className="flex-1 min-w-0">
                        <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{p.name}</span>
                        <span className="block text-[12.5px] text-[var(--tx-faint)]">@{p.username}{p.status ? ` · ${p.status}` : ""}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : mode === "group" ? (
            <>
              <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">Название группы</label>
              <input autoFocus className="field mb-3" placeholder="Например, Команда мечты" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={48} />
              <label className="flex items-center gap-2 mb-3 text-[12.5px] text-[var(--tx-dim)] cursor-pointer">
                <input type="checkbox" checked={groupPublic} onChange={(e) => setGroupPublic(e.target.checked)} />
                Публичная группа — видна в глобальном поиске
              </label>
              <div className="relative mb-3">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={16} /></span>
                <input className="field pl-10" placeholder="Поиск участников по имени или логину" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">
                Участники {picked.length > 0 && <span className="text-[var(--acc)]">· {picked.length}</span>}
              </label>
              {people.length === 0 ? (
                <p className="text-[13.5px] text-[var(--tx-dim)] text-center py-6">Нет пользователей для добавления.</p>
              ) : (
                <div className="space-y-1">
                  {people.map((p) => {
                    const on = picked.includes(p.id);
                    return (
                      <button key={p.id} onClick={() => setPicked((arr) => (on ? arr.filter((x) => x !== p.id) : [...arr, p.id]))}
                        className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion text-left cursor-pointer">
                        <Avatar name={p.name} avatar={p.avatar} video={p.video_avatar} size={40} />
                        <span className="flex-1 min-w-0">
                          <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{p.name}</span>
                          <span className="block text-[12.5px] text-[var(--tx-faint)]">@{p.username}</span>
                        </span>
                        <span className={`w-[22px] h-[22px] rounded-md flex items-center justify-center control-motion ${on ? "text-[var(--acc-ink)]" : "glass-soft text-transparent"}`}
                          style={on ? { background: "var(--acc)" } : undefined}>
                          <IconCheck size={14} sw={3} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center gap-3 mb-4">
                <span className="glass-soft rounded-2xl p-3 text-[var(--acc)]"><IconMegaphone size={26} /></span>
                <div>
                  <div className="font-bold text-[15px] text-[var(--tx)]">Канал</div>
                  <div className="text-[12.5px] text-[var(--tx-dim)]">Публикуйте посты — подписчики читают</div>
                </div>
              </div>
              {/* Вход по ссылке-приглашению */}
              <div className="glass-soft rounded-2xl p-3.5 mb-4">
                <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">Есть ссылка на канал?</label>
                <div className="flex gap-2">
                  <div className="field flex items-center gap-1 !py-2.5 flex-1">
                    <span className="text-[var(--tx-faint)] font-bold text-[14px] shrink-0">/+</span>
                    <input className="bg-transparent outline-none w-full text-[14px] text-[var(--tx)]" placeholder="ссылка_или_приглашение"
                      value={inviteLink} onChange={(e) => setInviteLink(e.target.value.trim().replace(/^\+/, ""))} maxLength={24} />
                  </div>
                  <GlassButton variant="primary" size="md" disabled={!inviteLink || joining} onClick={() => void joinByLink()}>
                    {joining ? <Spinner size={16} /> : "Войти"}
                  </GlassButton>
                </div>
              </div>

              <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">Название канала</label>
              <input autoFocus className="field" placeholder="Например, Новости MAXandra" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={48} />
              <p className="text-[12.5px] text-[var(--tx-faint)] mt-3 leading-relaxed">
                В канале писать можете только вы и админы. Подписчики найдут канал в каталоге ниже или по вашей ссылке.
              </p>
              {channels.length > 0 && (
                <div className="mt-4">
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">Каталог каналов</label>
                  <div className="space-y-1">
                    {channels.map((ch) => (
                      <div key={ch.id} className="flex items-center gap-3 rounded-2xl px-3 py-2.5 glass-soft">
                        <span className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc)" }}>
                          <IconMegaphone size={18} />
                        </span>
                        <span className="flex-1 font-bold text-[14px] text-[var(--tx)] truncate">{ch.title}</span>
                        {ch.subscribed ? (
                          <button onClick={() => { openChat(ch.id); onClose(); }}
                            className="text-[12px] font-bold text-[var(--acc)] cursor-pointer">Открыть</button>
                        ) : (
                          <button onClick={async () => {
                            if (db.isServer() && ch.invite_link) {
                              try {
                                const res = await net.apiJoinChannel(ch.invite_link);
                                if (!res?.chatId) { pushToast("error", "Не удалось подписаться", "Попробуйте позже"); return; }
                                await db.resyncNow();
                                openChat(res.chatId);
                                onClose();
                              } catch { pushToast("error", "Не удалось подписаться", "Проверьте соединение"); }
                              return;
                            }
                            db.joinChannel(ch.id, user.id);
                            pushToast("success", "Вы подписались", ch.title);
                          }}
                            className="text-[12px] font-bold text-[var(--acc)] glass-soft rounded-lg px-2.5 py-1 cursor-pointer">Подписаться</button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {mode === "group" && (
          <div className="px-6 pb-5">
            <GlassButton variant="primary" size="lg" className="w-full" onClick={makeGroup} disabled={picked.length === 0 || title.trim().length < 2}>
              <IconUsers size={18} /> Создать группу
            </GlassButton>
          </div>
        )}
        {mode === "channel" && (
          <div className="px-6 pb-5">
            <GlassButton variant="primary" size="lg" className="w-full" onClick={makeChannel} disabled={title.trim().length < 2}>
              <IconMegaphone size={18} /> Создать канал
            </GlassButton>
          </div>
        )}
      </motion.div>
    </motion.div>
    </ModalPortal>
  );
}
