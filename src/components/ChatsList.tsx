import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useAppState, useAppActions } from "../state/store";
import { useI18n } from "../lib/i18n";
import type { TypingInfo } from "../state/store";
import { formatListTime, plural, isVibrationEnabled } from "../lib/utils";
import { typingPreviewMany } from "../lib/realtime";
import { stickerPreviewText } from "../lib/stickers";
import { navigate } from "../lib/router";
import { textMatches } from "../lib/search";
import HighlightText from "./HighlightText";
import {
  Avatar, ConfirmModal, EmptyState, GlassButton, IconArchive, IconBellOff, IconBookmark, IconChats, IconCheck, IconChecks,
  IconClose, IconMegaphone, IconPin, IconPlus, IconSearch, IconTrash, IconUsers, IconLogout, MenuRow, MODAL_BACKDROP, ModalPortal, Spinner, useEscapeClose,
} from "./ui";
import { NotificationBell } from "./NotificationBell";
import { StoriesBar } from "./Stories";
import { BirthdayFriendsBanner } from "./BirthdayEffects";

import { translate as __t } from "../lib/i18n";

type Folder = "all" | "direct" | "group" | "channel" | `custom:${string}`;
interface CustomFolder { id: string; title: string; emoji: string; chat_ids: string[] }

export default function ChatsList() {
  const { user, tick, chatId, presence, typing, unreadNotificationsCount, notifications, notificationsHasMore } = useAppState();
  const { openChat, openUserProfile, pushToast, setTab, markNotificationRead, markAllNotificationsRead, deleteNotification, clearAllNotifications, loadNotifications, loadMoreNotifications } = useAppActions();
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [serverPeople, setServerPeople] = useState<Array<{ id: string; name: string; username: string; avatar: string | null; video_avatar?: string | null; status?: string }>>([]);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderTitle, setNewFolderTitle] = useState("");
  const [newFolderEmoji, setNewFolderEmoji] = useState("📁");
  const [folderCreating, setFolderCreating] = useState(false);
  const peopleSeqRef = useRef(0);
  const [folder, setFolder] = useState<Folder>("all");
  /* Пользовательские папки: вкладки в списке чатов + фильтр по chat_ids. */
  const [customFolders, setCustomFolders] = useState<CustomFolder[]>([]);
  useEffect(() => {
    if (!user) return;
    let alive = true;
    const load = () => {
      if (!net.isServer()) {
        setCustomFolders(db.listChatFolders(user.id).map((f) => ({
          id: f.id, title: f.title || __t("Папка"), emoji: f.emoji || "📁",
          chat_ids: db.listChatsInFolder(f.id),
        })));
        return;
      }
      void net.apiChatFolders().then((res) => {
        if (!alive) return;
        const rows = (Array.isArray(res?.folders) ? res.folders : []) as Array<Record<string, unknown>>;
        setCustomFolders(rows.map((f) => ({
          id: String(f.id), title: String(f.title || __t("Папка")), emoji: String(f.emoji || "📁"),
          chat_ids: Array.isArray(f.chat_ids) ? (f.chat_ids as string[]).map(String) : [],
        })));
      }).catch(() => { /* нет сети */ });
    };
    load();
    const onChange = () => load();
    window.addEventListener("maxandra:folders-changed", onChange);
    return () => { alive = false; window.removeEventListener("maxandra:folders-changed", onChange); };
  }, [user]);
  useEscapeClose(newFolderOpen, () => { if (!folderCreating) setNewFolderOpen(false); });
  const [showNew, setShowNew] = useState(false);
  useEffect(() => {
    const w = window as unknown as { __maxandraNewChatPending?: boolean };
    const onNew = () => { w.__maxandraNewChatPending = false; setShowNew(true); };
    window.addEventListener("maxandra:new-chat", onNew);
    if (w.__maxandraNewChatPending) { w.__maxandraNewChatPending = false; setShowNew(true); }
    return () => window.removeEventListener("maxandra:new-chat", onNew);
  }, []);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [chatMenu, setChatMenu] = useState<{
    id: string; pinned: boolean; archived: boolean; muted: boolean;
    type: "direct" | "group" | "channel"; saved: boolean; title: string; x: number; y: number;
  } | null>(null);
  const [confirmDel, setConfirmDel] = useState<{ id: string; title: string; type: string } | null>(null);
  const [directDelete, setDirectDelete] = useState<{ id: string; title: string } | null>(null);

  const chats = useMemo(() => (user ? db.listChats(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setChatMenu(null); }, [chats.length]);
  /* Поиск людей в списке чатов: локальный кэш + сервер (логин/имя/телефон). */
  useEffect(() => {
    const q = query.trim();
    if (!user || q.length < 2) { setServerPeople([]); return; }
    const seq = ++peopleSeqRef.current;
    let alive = true;
    const t = window.setTimeout(() => {
      void net.apiSearchUsers(q).then((rows) => {
        if (!alive || seq !== peopleSeqRef.current) return;
        try { db.cachePublicUsers(rows); db.applyServerContactNames(rows); } catch { /* noop */ }
        setServerPeople(rows
          .map((r) => ({
            id: String(r.id || ""), name: String(r.name || ""), username: String(r.username || ""),
            avatar: (r.avatar as string | null) ?? null,
            video_avatar: (r.video_avatar as string | null) ?? null,
            status: String(r.status || ""),
          }))
          .filter((p) => p.id && p.id !== user.id));
      }).catch(() => { /* сеть недоступна — остаются локальные */ });
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
  }, [query, user]);
  const searchPeople = useMemo(() => {
    const q = query.trim();
    if (!user || !q) return [];
    const map = new Map<string, { id: string; name: string; username: string; avatar: string | null; video_avatar?: string | null; status?: string }>();
    for (const u of db.searchUsers(q, user.id)) {
      map.set(u.id, { id: u.id, name: u.name, username: u.username, avatar: u.avatar, video_avatar: u.video_avatar, status: u.status });
    }
    for (const p of serverPeople) if (!map.has(p.id)) map.set(p.id, p);
    return [...map.values()].slice(0, 10);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, query, tick, serverPeople]);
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
  const qName = q.replace(/^@+/, "");
  const inFolder = (c: db.ChatListItem) => {
    if (folder === "all") return true;
    if (folder.startsWith("custom:")) {
      const id = folder.slice(7);
      return !!customFolders.find((f) => f.id === id)?.chat_ids.includes(c.id);
    }
    return c.type === folder;
  };
  const matchesQuery = (c: db.ChatListItem) => {
    if (!q) return true;
    const name = c.type === "direct"
      ? (c.other ? (db.getContactName(c.other.id) ?? c.other.name) : __t("Избранное"))
      : (c.title ?? "");
    const uname = c.type === "direct" ? (c.other?.username ?? "") : "";
    const last = c.last?.text ?? c.draft ?? "";
    return textMatches(name, q) || textMatches(uname, qName) || textMatches(last, q);
  };
  /* Во время поиска ищем по всем чатам, независимо от выбранной папки. */
  const filtered = visible.filter((c) => (q ? matchesQuery(c) : inFolder(c)));

  const folders: Array<{ id: Folder; label: string; count: number }> = [
    { id: "all", label: t("Все"), count: visible.length },
    { id: "direct", label: t("Личные"), count: visible.filter((c) => c.type === "direct").length },
    { id: "group", label: t("Группы"), count: visible.filter((c) => c.type === "group").length },
    { id: "channel", label: t("Каналы"), count: visible.filter((c) => c.type === "channel").length },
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
      title: c.type === "direct" && !c.other ? __t("Избранное") : c.type === "direct" ? (c.other ? db.displayName(c.other) : __t("Диалог")) : c.title,
      x, y,
    });

  const createFolderFromBar = async () => {
    const title = newFolderTitle.trim();
    if (!title || folderCreating) return;
    setFolderCreating(true);
    const id = "folder_" + Date.now() + Math.random().toString(36).slice(2, 6);
    const emoji = newFolderEmoji || "📁";
    try {
      if (net.isServer()) await net.apiCreateChatFolder({ id, title, emoji });
      else db.createChatFolder(id, user.id, title, emoji);
      setCustomFolders((prev) => [...prev, { id, title, emoji, chat_ids: [] }]);
      setFolder(`custom:${id}`);
      setNewFolderTitle("");
      setNewFolderEmoji("📁");
      setNewFolderOpen(false);
      window.dispatchEvent(new CustomEvent("maxandra:folders-changed"));
      pushToast("success", __t("Папка создана"), title);
    } catch (e) {
      pushToast("error", __t("Не удалось создать папку"), e instanceof Error ? e.message : undefined);
    } finally {
      setFolderCreating(false);
    }
  };

  const openPersonResult = (otherId: string) => {
    const cid = db.openDirectChat(user.id, otherId);
    setQuery("");
    openChat(cid);
  };

  return (
    <div className="flex flex-col h-full min-h-0" onClick={() => { setChatMenu(null); }}>
      {/* Шапка */}
      <div className="px-5 pt-5 pb-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button type="button" onClick={() => setTab("profile")}
            aria-label={t("Мой профиль")} title={t("Мой профиль")}
            className="shrink-0 rounded-full cursor-pointer control-motion hover:opacity-90">
            <Avatar name={user.name} avatar={user.avatar} video={user.video_avatar} size={34} />
          </button>
          <h2 className="font-display font-bold text-[21px] text-[var(--tx)] truncate">{t("Чаты")}</h2>
        </div>
        <div className="flex items-center gap-1.5">
          <NotificationBell
            count={unreadNotificationsCount}
            notifications={notifications}
            hasMoreServer={notificationsHasMore}
            onLoadMore={loadMoreNotifications}
            onMarkRead={markNotificationRead}
            onMarkAllRead={markAllNotificationsRead}
            onDelete={deleteNotification}
            onClearAll={clearAllNotifications}
            onOpenChat={(cid) => openChat(cid)}
            onOpenProfile={(uid, username) => openUserProfile(uid, username)}
          />
          <button type="button"
            onClick={() => navigate("/search")} aria-label={t("Глобальный поиск")} title={t("Глобальный поиск (Ctrl+K)")}
            className="glass-soft rounded-xl p-2.5 text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer hover:border-[var(--g-border-hi)] control-motion">
            <IconSearch size={20} sw={2} />
          </button>
          <button type="button"
            onClick={() => setShowNew(true)} aria-label={t("Новый чат")}
            className="glass-soft rounded-xl p-2.5 text-[var(--acc)] cursor-pointer hover:border-[var(--g-border-hi)] control-motion">
            <IconPlus size={20} sw={2.2} />
          </button>
        </div>
      </div>

      {/* Поиск */}
      <div className="px-4 pb-2">
        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={17} /></span>
          <input className="field pl-10 pr-10" placeholder={t("Поиск чатов и людей")} aria-label={t("Поиск чатов и людей")}
            value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") setQuery(""); }} />
          {query && (
            <button type="button" onClick={() => setQuery("")} aria-label={t("Очистить поиск")} title={t("Очистить")}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer">
              <IconClose size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Папки */}
      <div className="px-4 pb-2 flex gap-1.5 overflow-x-auto scroll-slim items-center">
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
        <button type="button" onClick={() => setNewFolderOpen(true)} aria-label={t("Добавить папку")} title={t("Добавить папку")}
          className="shrink-0 w-[30px] h-[30px] rounded-full glass-flat flex items-center justify-center text-[var(--tx-dim)] hover:text-[var(--acc)] control-motion cursor-pointer">
          <IconPlus size={15} sw={2.4} />
        </button>
      </div>

      {/* Истории */}
      <StoriesBar />
      <BirthdayFriendsBanner />

      {/* Список */}
      <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-2.5 pb-4">
        {q && searchPeople.length > 0 && (
          <div className="mb-2">
            <div className="px-3 pt-1 pb-1 text-[11.5px] font-bold text-[var(--tx-faint)]">{t("Люди")}</div>
            <div className="space-y-1">
              {searchPeople.map((p) => {
                const cname = db.getContactName(p.id);
                const display = cname ?? p.name;
                return (
                  <button key={p.id} type="button" onClick={() => openPersonResult(p.id)}
                    className="w-full text-left rounded-2xl px-3 py-2.5 flex items-center gap-3 hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                    <Avatar name={display} avatar={p.avatar} video={p.video_avatar} size={42} />
                    <span className="flex-1 min-w-0">
                      <span className="block font-bold text-[14px] text-[var(--tx)] truncate"><HighlightText text={display} query={query.trim()} /></span>
                      <span className="block text-[12px] text-[var(--tx-dim)] truncate">
                        <HighlightText text={`@${p.username}`} query={query.trim()} />
                        {p.status ? ` · ${p.status}` : ""}
                      </span>
                    </span>
                    <IconChats size={17} className="text-[var(--tx-faint)] shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {q && filtered.length > 0 && (
          <div className="px-3 pt-1 pb-1 text-[11.5px] font-bold text-[var(--tx-faint)]">{t("Чаты")}</div>
        )}
        {filtered.length === 0 ? (
          q ? (
            searchPeople.length > 0 ? (
              <div className="px-3 py-3 text-[12.5px] text-[var(--tx-faint)]">{t("Среди ваших чатов совпадений нет.")}</div>
            ) : (
            <EmptyState icon={<IconSearch size={32} />} title={t("Ничего не найдено")}
              text={t("По запросу «{q}» чатов и людей нет.", { q: query.trim() })}>
              <GlassButton variant="soft" size="sm" onClick={() => navigate("/search?q=" + encodeURIComponent(query.trim()))}>
                <IconSearch size={15} /> {t("Искать во всём MAXandra")}
              </GlassButton>
            </EmptyState>
            )
          ) : visible.length === 0 ? (
            <EmptyState icon={<IconChats size={34} />} title={t("Пока нет чатов")}
              text={t("Найдите пользователя по имени или логину — или создайте группу либо канал.")}>
              <GlassButton variant="primary" size="md" onClick={() => setShowNew(true)}>
                <IconSearch size={17} /> {t("Начать общение")}
              </GlassButton>
            </EmptyState>
          ) : (
            <EmptyState icon={<IconChats size={32} />} title={t("В этой папке пусто")} text={t("Добавьте чаты в папку или выберите другую.")} />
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
              <IconArchive size={17} /> {t("Архив")} · {archived.length}
              <span className="ml-auto text-[11px]">{archiveOpen ? t("свернуть") : t("показать")}</span>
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
              <MenuRow icon={<IconPin size={16} />} label={chatMenu.pinned ? __t("Открепить") : __t("Закрепить")}
                onClick={() => { db.togglePin(user.id, chatMenu.id); setChatMenu(null); }} />
              <MenuRow icon={<IconBellOff size={16} />} label={chatMenu.muted ? __t("Включить звук") : __t("Без звука")}
                onClick={() => { db.setMuted(user.id, chatMenu.id, !chatMenu.muted); setChatMenu(null); }} />
              <MenuRow icon={<IconArchive size={16} />} label={chatMenu.archived ? __t("Вернуть из архива") : __t("В архив")}
                onClick={() => { db.setArchived(user.id, chatMenu.id, !chatMenu.archived); setChatMenu(null); }} />
              {chatMenu.type === "direct" && !chatMenu.saved && (
                <MenuRow icon={<IconTrash size={16} />} label={__t("Удалить чат")}
                  onClick={() => { setDirectDelete({ id: chatMenu.id, title: chatMenu.title }); setChatMenu(null); }} />
              )}
              {chatMenu.type !== "direct" && (
                <MenuRow icon={<IconLogout size={16} />} label={chatMenu.type === "channel" ? __t("Отписаться") : __t("Покинуть группу")}
                  onClick={() => {
                    const m = chatMenu;
                    setChatMenu(null);
                    db.leaveChat(m.id, user.id);
                    pushToast("info", m.type === "channel" ? __t("Вы отписались") : __t("Вы покинули группу"));
                  }} />
              )}
              {!chatMenu.saved && chatMenu.type !== "direct" && db.getChatMeta(chatMenu.id, user.id)?.myRole === "owner" && (
                <MenuRow danger icon={<IconTrash size={16} />}
                  label={chatMenu.type === "channel" ? __t("Удалить канал") : __t("Удалить группу")}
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
            title={confirmDel.type === "channel" ? __t("Удалить канал?") : confirmDel.type === "group" ? __t("Удалить группу?") : __t("Удалить чат?")}
            text={__t("«{0}» и вся история сообщений будут удалены без возможности восстановления.", { 0: confirmDel.title })}
            confirmLabel={__t("Удалить")}
            onCancel={() => setConfirmDel(null)}
            onConfirm={() => {
              db.deleteChat(confirmDel.id);
              pushToast("info", confirmDel.type === "channel" ? __t("Канал удалён") : confirmDel.type === "group" ? __t("Группа удалена") : __t("Чат удалён"));
              setConfirmDel(null);
            }} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {directDelete && (
          <ModalPortal>
            <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" style={MODAL_BACKDROP} onClick={() => setDirectDelete(null)}>
              <div className="glass-deep rounded-[var(--radius-panel)] p-5 w-full max-w-[360px]" onClick={(e) => e.stopPropagation()}>
                <div className="font-display font-bold text-[17px] text-[var(--tx)]">{__t("Удалить чат?")}</div>
                <p className="text-[13px] text-[var(--tx-dim)] mt-1.5 mb-4 leading-relaxed">
                  {__t("Чат «{0}». Выберите: удалить только у себя или у обоих участников.", { 0: directDelete.title })}
                </p>
                <div className="flex flex-col gap-2">
                  <GlassButton variant="soft" onClick={() => {
                    db.deleteChatForMe(directDelete.id, user.id);
                    pushToast("info", __t("Чат удалён у вас"));
                    setDirectDelete(null);
                  }}>{__t("Удалить у меня")}</GlassButton>
                  <GlassButton variant="danger" onClick={() => {
                    db.deleteChat(directDelete.id);
                    pushToast("info", __t("Чат удалён у всех"));
                    setDirectDelete(null);
                  }}>{__t("Удалить у всех")}</GlassButton>
                  <GlassButton variant="ghost" onClick={() => setDirectDelete(null)}>{__t("Отмена")}</GlassButton>
                </div>
              </div>
            </div>
          </ModalPortal>
        )}
      </AnimatePresence>

      <AnimatePresence>{showNew && <NewChatModal onClose={() => setShowNew(false)} />}</AnimatePresence>

      {/* Быстрое создание папки прямо из ленты папок */}
      <AnimatePresence>
        {newFolderOpen && (
          <ModalPortal>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.22 }}
              className="fixed inset-0 z-[75] flex items-center justify-center p-4"
              style={MODAL_BACKDROP} onClick={() => { if (!folderCreating) setNewFolderOpen(false); }}>
              <motion.div initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.985 }} transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                className="glass-panel rounded-[var(--radius-panel)] p-5 w-full max-w-[360px]"
                onClick={(e) => e.stopPropagation()}>
                <h3 className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">{__t("Новая папка")}</h3>
                <p className="text-[12.5px] text-[var(--tx-dim)] mb-3">{__t("Название и значок для вкладки в списке чатов.")}</p>
                <div className="flex gap-1.5 mb-3 flex-wrap">
                  {["📁", "⭐", "💼", "👥", "🏠", "❤️"].map((em) => (
                    <button key={em} type="button" onClick={() => setNewFolderEmoji(em)}
                      aria-label={__t("Значок {0}", { 0: em })} aria-pressed={newFolderEmoji === em}
                      className={`w-9 h-9 rounded-xl flex items-center justify-center text-[18px] control-motion cursor-pointer border ${newFolderEmoji === em ? "border-[var(--acc)] bg-[var(--g-hover)]" : "glass-flat border-transparent"}`}>
                      {em}
                    </button>
                  ))}
                </div>
                <input className="field mb-4" placeholder={__t("Название папки")} aria-label={__t("Название папки")}
                  value={newFolderTitle} maxLength={60} autoFocus
                  onChange={(e) => setNewFolderTitle(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void createFolderFromBar(); }} />
                <div className="flex gap-2">
                  <GlassButton variant="soft" className="flex-1" onClick={() => setNewFolderOpen(false)} disabled={folderCreating}>{__t("Отмена")}</GlassButton>
                  <GlassButton variant="primary" className="flex-1" disabled={!newFolderTitle.trim() || folderCreating}
                    onClick={() => void createFolderFromBar()}>
                    {folderCreating ? __t("Создание…") : __t("Создать")}
                  </GlassButton>
                </div>
              </motion.div>
            </motion.div>
          </ModalPortal>
        )}
      </AnimatePresence>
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
  const name = saved ? __t("Избранное") : isDirect ? (c.other ? db.displayName(c.other) : __t("Диалог")) : c.title;
  const avatar = isDirect ? c.other?.avatar : c.avatar;
  const avatarVideo = isDirect ? c.other?.video_avatar : c.videoAvatar;
  const hasDraft = c.draft.length > 0;
  /* «Печатает…» важнее последнего сообщения и черновика — так видно, что
     собеседник уже активно набирает ответ. */
  const typingLabel = typingPreviewMany(typists, c.type);
  const typingActive = typingLabel !== null;
  /* В группах, как в Telegram, перед превью показываем имя автора сообщения. */
  const groupSender = c.type === "group" && c.last && c.last.sender_id !== meId ? db.getUser(c.last.sender_id) : null;
  const previewPrefix = c.last && c.last.sender_id === meId ? __t("Вы: ") : groupSender ? `${db.displayName(groupSender)}: ` : "";
  const preview = typingLabel ?? (hasDraft
      ? __t("Черновик: {0}", { 0: c.draft })
      : c.last
        ? previewPrefix +
          (c.last.kind === "image" ? __t("Фотография") : c.last.kind === "album" ? (() => { try { const ex = JSON.parse(c.last.extra || "{}") as { media?: unknown[] }; return __t("Альбом · {0} фото", { 0: Array.isArray(ex.media) ? ex.media.length : 0 }); } catch { return __t("Альбом"); } })() : c.last.kind === "gif" ? "GIF" : c.last.kind === "location" ? __t("Геолокация") : c.last.kind === "audio" ? __t("Аудио") : c.last.kind === "voice" ? __t("Голосовое") : c.last.kind === "video" ? __t("Видеосообщение") : c.last.kind === "poll" ? __t("Опрос") : c.last.kind === "file" ? __t("Файл · {0}", { 0: c.last.file_name }) : c.last.kind === "sticker" ? stickerPreviewText(c.last.text) : c.last.text)
        : __t("Нет сообщений"));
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
                    title={c.lastRead ? __t("Прочитано") : c.lastDelivered ? __t("Доставлено") : __t("Отправлено")}>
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
  const [serverPeople, setServerPeople] = useState<Array<{ id: string; name: string; username: string; avatar: string | null; video_avatar?: string | null; status?: string }>>([]);
  const peopleSeqRef = useRef(0);
  useEffect(() => {
    if (!user || !net.isServer()) { setPublicChannels([]); return; }
    let alive = true;
    void net.apiPublicChannels("").then((r) => { if (alive) setPublicChannels(r); }).catch(() => { /* noop */ });
    return () => { alive = false; };
  }, [user?.id]);
  /* Поиск людей (в т.ч. по телефону) на сервере — локальный кэш не знает чужих номеров. */
  useEffect(() => {
    const q = query.trim();
    if (!user || !net.isServer() || q.length < 2) { setServerPeople([]); return; }
    const seq = ++peopleSeqRef.current;
    let alive = true;
    const t = window.setTimeout(() => {
      void net.apiSearchUsers(q).then((rows) => {
        if (!alive || seq !== peopleSeqRef.current) return;
        try { db.cachePublicUsers(rows); db.applyServerContactNames(rows); } catch { /* noop */ }
        setServerPeople(rows.map((r) => ({
          id: String(r.id || ""), name: String(r.name || ""), username: String(r.username || ""),
          avatar: (r.avatar as string | null) ?? null,
          video_avatar: (r.video_avatar as string | null) ?? null,
          status: String(r.status || ""),
        })).filter((p) => p.id && p.id !== user.id));
      }).catch(() => { /* noop */ });
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
  }, [query, user]);
  const channels = useMemo(() => {
    const local = user ? db.listChannels(user.id).map((c) => ({ id: c.id, title: c.title, subscribed: c.subscribed, invite_link: null as string | null })) : [];
    const seen = new Set(local.map((c) => c.id));
    return [...local, ...publicChannels.filter((p) => !seen.has(p.id)).map((p) => ({ id: p.id, title: p.title, subscribed: !!p.joined, invite_link: p.invite_link }))];
  }, [user, tick, publicChannels]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Хук — до раннего return (иначе смена user ломает порядок хуков) */
  const people = useMemo(() => {
    if (!user) return [];
    const map = new Map<string, db.UserRow>();
    for (const u of db.searchUsers(query, user.id)) map.set(u.id, u);
    for (const sp of serverPeople) {
      if (!map.has(sp.id)) map.set(sp.id, { ...sp, created_at: 0, last_seen: 0 } as unknown as db.UserRow);
    }
    return [...map.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, user?.id, tick, serverPeople]);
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
      pushToast("success", __t("Группа создана"), `«${title.trim()}» · ${picked.length + 1} ${plural(picked.length + 1, __t("участник"), __t("участника"), __t("участников"))}`);
      onClose();
    } catch (e) { pushToast("error", __t("Не получилось"), e instanceof Error ? e.message : undefined); }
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
        pushToast("success", __t("Вы подписались"), name || __t("Канал"));
        openChat(chatId);
        onClose();
      } else {
        pushToast("error", __t("Канал не найден"), __t("Проверьте ссылку — возможно, она устарела"));
      }
    } catch (e) {
      pushToast("error", __t("Не удалось вступить"), e instanceof Error ? e.message : __t("Ошибка сети"));
    } finally {
      setJoining(false);
    }
  };

  const makeChannel = () => {
    try {
      const id = db.createChannel(user.id, title);
      openChat(id);
      pushToast("success", __t("Канал создан"), __t("«{0}» · писать можете только вы", { 0: title.trim() }));
      onClose();
    } catch (e) { pushToast("error", __t("Не получилось"), e instanceof Error ? e.message : undefined); }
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
          <h3 className="font-display font-bold text-[18px] text-[var(--tx)]">{__t("Новое сообщение")}</h3>
          <button onClick={onClose} aria-label={__t("Закрыть")} className="text-[var(--tx-faint)] hover:text-[var(--tx)] control-motion cursor-pointer"><IconClose size={20} /></button>
        </div>

        <div className="px-6">
          <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-3 gap-1.5">
            {([["direct", __t("Чат")], ["group", __t("Группа")], ["channel", __t("Канал")]] as const).map(([m, label]) => (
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
                <input autoFocus className="field pl-10" placeholder={__t("Имя или логин")} value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              {people.length === 0 ? (
                <div className="text-center py-8">
                  <div className="glass-soft w-14 h-14 rounded-2xl mx-auto flex items-center justify-center text-[var(--acc)] mb-3"><IconUsers size={26} /></div>
                  <p className="text-[14px] text-[var(--tx-dim)] max-w-[260px] mx-auto leading-relaxed">
                    {query ? __t("Пользователи не найдены.") : __t("Начните вводить имя или логин, чтобы найти людей.")}
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  {people.map((p) => {
                    const nm = db.getContactName(p.id) ?? p.name;
                    return (
                    <button key={p.id}
                      onClick={() => startDirect(p.id)}
                      className="w-full flex items-center gap-3 rounded-[var(--radius-card)] px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion text-left cursor-pointer">
                      <Avatar name={nm} avatar={p.avatar} video={p.video_avatar} size={42} />
                      <span className="flex-1 min-w-0">
                        <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{nm}</span>
                        <span className="block text-[12.5px] text-[var(--tx-faint)]">@{p.username}{p.status ? ` · ${p.status}` : ""}</span>
                      </span>
                    </button>
                    );
                  })}
                </div>
              )}
            </>
          ) : mode === "group" ? (
            <>
              <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Название группы")}</label>
              <input autoFocus className="field mb-3" placeholder={__t("Например, Команда мечты")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={48} />
              <label className="flex items-center gap-2 mb-3 text-[12.5px] text-[var(--tx-dim)] cursor-pointer">
                <input type="checkbox" checked={groupPublic} onChange={(e) => setGroupPublic(e.target.checked)} />
                {__t("Публичная группа — видна в глобальном поиске")}</label>
              <div className="relative mb-3">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={16} /></span>
                <input className="field pl-10" placeholder={__t("Поиск участников по имени или логину")} value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">
                {`${__t("Участники")} `}{picked.length > 0 && <span className="text-[var(--acc)]">· {picked.length}</span>}
              </label>
              {people.length === 0 ? (
                <p className="text-[13.5px] text-[var(--tx-dim)] text-center py-6">{__t("Нет пользователей для добавления.")}</p>
              ) : (
                <div className="space-y-1">
                  {people.map((p) => {
                    const on = picked.includes(p.id);
                    const nm = db.getContactName(p.id) ?? p.name;
                    return (
                      <button key={p.id} onClick={() => setPicked((arr) => (on ? arr.filter((x) => x !== p.id) : [...arr, p.id]))}
                        className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion text-left cursor-pointer">
                        <Avatar name={nm} avatar={p.avatar} video={p.video_avatar} size={40} />
                        <span className="flex-1 min-w-0">
                          <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{nm}</span>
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
                  <div className="font-bold text-[15px] text-[var(--tx)]">{__t("Канал")}</div>
                  <div className="text-[12.5px] text-[var(--tx-dim)]">{__t("Публикуйте посты — подписчики читают")}</div>
                </div>
              </div>
              {/* Вход по ссылке-приглашению */}
              <div className="glass-soft rounded-2xl p-3.5 mb-4">
                <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Есть ссылка на канал?")}</label>
                <div className="flex gap-2">
                  <div className="field flex items-center gap-1 !py-2.5 flex-1">
                    <span className="text-[var(--tx-faint)] font-bold text-[14px] shrink-0">/+</span>
                    <input className="bg-transparent outline-none w-full text-[14px] text-[var(--tx)]" placeholder={__t("ссылка_или_приглашение")}
                      value={inviteLink} onChange={(e) => setInviteLink(e.target.value.trim().replace(/^\+/, ""))} maxLength={24} />
                  </div>
                  <GlassButton variant="primary" size="md" disabled={!inviteLink || joining} onClick={() => void joinByLink()}>
                    {joining ? <Spinner size={16} /> : __t("Войти")}
                  </GlassButton>
                </div>
              </div>

              <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Название канала")}</label>
              <input autoFocus className="field" placeholder={__t("Например, Новости MAXandra")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={48} />
              <p className="text-[12.5px] text-[var(--tx-faint)] mt-3 leading-relaxed">
                {__t("В канале писать можете только вы и админы. Подписчики найдут канал в каталоге ниже или по вашей ссылке.")}</p>
              {channels.length > 0 && (
                <div className="mt-4">
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Каталог каналов")}</label>
                  <div className="space-y-1">
                    {channels.map((ch) => (
                      <div key={ch.id} className="flex items-center gap-3 rounded-2xl px-3 py-2.5 glass-soft">
                        <span className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc)" }}>
                          <IconMegaphone size={18} />
                        </span>
                        <span className="flex-1 font-bold text-[14px] text-[var(--tx)] truncate">{ch.title}</span>
                        {ch.subscribed ? (
                          <button onClick={() => { openChat(ch.id); onClose(); }}
                            className="text-[12px] font-bold text-[var(--acc)] cursor-pointer">{__t("Открыть")}</button>
                        ) : (
                          <button onClick={async () => {
                            if (db.isServer() && ch.invite_link) {
                              try {
                                const res = await net.apiJoinChannel(ch.invite_link);
                                if (!res?.chatId) { pushToast("error", __t("Не удалось подписаться"), __t("Попробуйте позже")); return; }
                                await db.resyncNow();
                                openChat(res.chatId);
                                onClose();
                              } catch { pushToast("error", __t("Не удалось подписаться"), __t("Проверьте соединение")); }
                              return;
                            }
                            db.joinChannel(ch.id, user.id);
                            pushToast("success", __t("Вы подписались"), ch.title);
                          }}
                            className="text-[12px] font-bold text-[var(--acc)] glass-soft rounded-lg px-2.5 py-1 cursor-pointer">{__t("Подписаться")}</button>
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
              <IconUsers size={18} /> {__t("Создать группу")}</GlassButton>
          </div>
        )}
        {mode === "channel" && (
          <div className="px-6 pb-5">
            <GlassButton variant="primary" size="lg" className="w-full" onClick={makeChannel} disabled={title.trim().length < 2}>
              <IconMegaphone size={18} /> {__t("Создать канал")}</GlassButton>
          </div>
        )}
      </motion.div>
    </motion.div>
    </ModalPortal>
  );
}
