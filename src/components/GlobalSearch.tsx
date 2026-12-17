import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useApp } from "../state/store";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { Avatar, IconChats, IconCheck, IconClose, IconMegaphone, IconMessageCircle, IconSearch, IconUsers } from "./ui";
import { formatListTime } from "../lib/utils";

type SearchTab = "all" | "people" | "chats" | "groups" | "channels" | "messages";

const TABS: Array<{ id: SearchTab; label: string }> = [
  { id: "all", label: "Все" },
  { id: "people", label: "Люди" },
  { id: "chats", label: "Чаты" },
  { id: "groups", label: "Группы" },
  { id: "channels", label: "Каналы" },
  { id: "messages", label: "Сообщения" },
];

/* Глобальный поиск (Ctrl+K / кнопка в шапке списка чатов):
   люди, мои чаты, публичные группы и каналы, сообщения во всех чатах. */
export default function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, tick, openChat, setTab, pushToast } = useApp();
  const [query, setQuery] = useState("");
  const [tab, setTabActive] = useState<SearchTab>("all");
  const [debounced, setDebounced] = useState("");
  const [publicGroups, setPublicGroups] = useState<net.PublicGroup[]>([]);
  const [publicChannels, setPublicChannels] = useState<net.PublicChannel[]>([]);
  const [serverMessageHits, setServerMessageHits] = useState<{ q: string; rows: db.MessageSearchHit[] } | null>(null);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setDebounced("");
    setTabActive("all");
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebounced(query.trim());
    }, 300);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!open || !debounced) {
      setPublicGroups([]);
      setPublicChannels([]);
      return;
    }
    const seq = ++seqRef.current;
    let alive = true;
    void Promise.all([
      net.apiPublicGroups(debounced).catch(() => [] as net.PublicGroup[]),
      net.apiPublicChannels(debounced).catch(() => [] as net.PublicChannel[]),
    ]).then(([groups, channels]) => {
      if (!alive || seq !== seqRef.current) return; /* устаревший ответ — отбрасываем */
      setPublicGroups(groups);
      setPublicChannels(channels);
    });
    return () => { alive = false; };
  }, [open, debounced]);

  const q = debounced.toLowerCase();

  const people = useMemo<UserRowLike[]>(() => {
    if (!user || !debounced) return [];
    return db.searchUsers(debounced, user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, debounced, tick]);

  const myChats = useMemo(() => {
    if (!user) return [];
    const all = db.listChats(user.id);
    if (!debounced) return all.slice(0, 8);
    return all.filter((c) => {
      const name = c.type === "direct" && !c.other ? "Избранное" : c.type === "direct" ? (c.other?.name ?? "") : c.title;
      const uname = c.type === "direct" ? (c.other?.username ?? "") : "";
      return name.toLowerCase().includes(q) || uname.toLowerCase().includes(q);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, debounced, tick]);

  const myGroups = useMemo(() => myChats.filter((c) => c.type === "group"), [myChats]);
  const myChannels = useMemo(() => myChats.filter((c) => c.type === "channel"), [myChats]);
  const myDirects = useMemo(() => myChats.filter((c) => c.type === "direct"), [myChats]);

  useEffect(() => {
    if (!open || !debounced || !net.isServer()) { setServerMessageHits(null); return; }
    let alive = true;
    void net.apiSearchMessages(debounced).then((rows) => {
      if (alive) setServerMessageHits({ q: debounced, rows: rows as unknown as db.MessageSearchHit[] });
    });
    return () => { alive = false; };
  }, [open, debounced]);

  const messages = useMemo(() => {
    if (!user || !debounced) return [] as db.MessageSearchHit[];
    const local = db.searchMessages(user.id, debounced);
    const server = net.isServer() && serverMessageHits?.q === debounced ? serverMessageHits.rows : [];
    const map = new Map<string, db.MessageSearchHit>();
    for (const m of [...server, ...local]) if (!map.has(m.id)) map.set(m.id, m);
    return [...map.values()].sort((a, b) => b.created_at - a.created_at).slice(0, 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, debounced, tick, serverMessageHits]);

  const openPerson = (otherId: string) => {
    if (!user) return;
    const cid = db.openDirectChat(user.id, otherId);
    setTab("chats");
    openChat(cid);
    onClose();
  };

  const joinAndOpen = async (item: { id: string; invite_link: string | null; joined: number | null; title: string }) => {
    if (item.joined) {
      setTab("chats");
      openChat(item.id);
      onClose();
      return;
    }
    if (!item.invite_link) {
      pushToast("error", "Не удалось открыть", "У этого чата нет ссылки-приглашения");
      return;
    }
    setJoiningId(item.id);
    try {
      const r = await net.apiJoinChannel(item.invite_link);
      if (r?.chatId) {
        await db.resyncNow();
        setTab("chats");
        openChat(r.chatId);
        onClose();
      } else {
        pushToast("error", "Не удалось вступить", "Проверьте ссылку или попробуйте позже");
      }
    } finally {
      setJoiningId(null);
    }
  };

  const showAll = tab === "all";
  const showPeople = showAll || tab === "people";
  const showChats = showAll || tab === "chats";
  const showGroups = showAll || tab === "groups";
  const showChannels = showAll || tab === "channels";
  const showMessages = showAll || tab === "messages";

  const hasAny = people.length > 0 || myChats.length > 0 || publicGroups.length > 0 || publicChannels.length > 0 || messages.length > 0;

  return (
    <AnimatePresence>
      {open && (
        <motion.div key="global-search" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] bg-black/45 flex items-start justify-center px-3 pt-[7vh]" onClick={onClose}>
          <motion.div initial={{ opacity: 0, y: -12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8, scale: 0.99 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="glass-deep w-full max-w-[560px] max-h-[82dvh] rounded-[24px] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
            style={{ boxShadow: "0 24px 70px rgba(0,0,0,0.45)" }}>
            {/* Поле поиска */}
            <div className="flex items-center gap-2.5 px-4 pt-4 pb-2">
              <span className="text-[var(--tx-faint)]"><IconSearch size={19} /></span>
              <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
                className="flex-1 min-w-0 bg-transparent outline-none text-[15px] font-semibold text-[var(--tx)] placeholder:text-[var(--tx-faint)]"
                placeholder="Поиск людей, чатов, групп, каналов и сообщений…" autoComplete="off" />
              <button onClick={onClose} aria-label="Закрыть поиск"
                className="shrink-0 p-1.5 rounded-full text-[var(--tx-dim)] hover:text-[var(--tx)] hover:bg-[rgba(255,255,255,0.08)] cursor-pointer">
                <IconClose size={18} />
              </button>
            </div>

            {/* Вкладки */}
            <div className="px-4 pb-2 flex gap-1.5 overflow-x-auto scroll-slim">
              {TABS.map((t) => (
                <button key={t.id} onClick={() => setTabActive(t.id)}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-[12.5px] font-bold transition-all cursor-pointer border ${
                    tab === t.id
                      ? "text-[var(--acc-ink)] border-transparent [text-shadow:0_1px_2px_rgba(0,0,0,0.15)]"
                      : "glass-soft text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}
                  style={tab === t.id ? { background: "var(--acc-grad)", boxShadow: "0 3px 12px rgba(0,0,0,0.3)" } : undefined}>
                  {t.label}
                </button>
              ))}
            </div>
            <div className="h-px bg-[var(--g-border)] mx-4" />

            {/* Результаты */}
            <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-2 py-2">
              {!debounced ? (
                <div className="px-3 py-6">
                  <div className="text-[12px] font-extrabold text-[var(--tx-faint)] tracking-wide mb-1.5 px-1">НЕДАВНИЕ ЧАТЫ</div>
                  {myChats.slice(0, 6).map((c) => (
                    <SearchChatRow key={c.id} c={c} onOpen={() => { setTab("chats"); openChat(c.id); onClose(); }} />
                  ))}
                  {myChats.length === 0 && (
                    <p className="text-[13px] text-[var(--tx-dim)] px-1 py-2">Введите текст, чтобы искать людей, чаты, группы, каналы и сообщения.</p>
                  )}
                </div>
              ) : !hasAny ? (
                <div className="px-3 py-10 text-center">
                  <div className="text-[var(--tx-faint)] flex justify-center mb-2"><IconSearch size={30} /></div>
                  <div className="text-[14px] font-bold text-[var(--tx)]">Ничего не найдено</div>
                  <p className="text-[12.5px] text-[var(--tx-dim)] mt-1 [overflow-wrap:anywhere]">По запросу «{debounced}» нет людей, чатов и сообщений.</p>
                </div>
              ) : (
                <>
                  {showPeople && people.length > 0 && (
                    <Section title="Люди">
                      {people.map((u) => (
                        <button key={u.id} onClick={() => openPerson(u.id)}
                          className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[rgba(255,255,255,0.06)] cursor-pointer">
                          <Avatar name={u.name} avatar={u.avatar} size={42} />
                          <span className="flex-1 min-w-0">
                            <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{u.name}</span>
                            <span className="block text-[12px] text-[var(--tx-dim)] truncate">@{u.username}</span>
                          </span>
                          <IconMessageCircle size={17} className="text-[var(--tx-faint)] shrink-0" />
                        </button>
                      ))}
                    </Section>
                  )}

                  {showChats && (myDirects.length > 0 || (tab === "chats" && myChats.length > 0)) && (
                    <Section title="Мои чаты">
                      {(tab === "chats" ? myChats : myDirects).map((c) => (
                        <SearchChatRow key={c.id} c={c} onOpen={() => { setTab("chats"); openChat(c.id); onClose(); }} />
                      ))}
                    </Section>
                  )}

                  {showGroups && (myGroups.length > 0 || publicGroups.length > 0) && (
                    <Section title="Группы">
                      {myGroups.map((c) => (
                        <SearchChatRow key={c.id} c={c} onOpen={() => { setTab("chats"); openChat(c.id); onClose(); }} />
                      ))}
                      {publicGroups.filter((g) => !myGroups.some((c) => c.id === g.id)).map((g) => (
                        <button key={g.id} onClick={() => void joinAndOpen(g)}
                          className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[rgba(255,255,255,0.06)] cursor-pointer">
                          <Avatar name={g.title} avatar={g.avatar} size={42} />
                          <span className="flex-1 min-w-0">
                            <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{g.title}</span>
                            <span className="block text-[12px] text-[var(--tx-dim)] truncate">
                              {g.joined ? "Вы уже участник · " : ""}{g.members} участников{g.description ? ` · ${g.description}` : ""}
                            </span>
                          </span>
                          {joiningId === g.id
                            ? <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">Вход…</span>
                            : g.joined
                              ? <IconCheck size={17} className="text-[var(--acc)] shrink-0" />
                              : <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">Вступить</span>}
                        </button>
                      ))}
                    </Section>
                  )}

                  {showChannels && (myChannels.length > 0 || publicChannels.length > 0) && (
                    <Section title="Каналы">
                      {myChannels.map((c) => (
                        <SearchChatRow key={c.id} c={c} onOpen={() => { setTab("chats"); openChat(c.id); onClose(); }} />
                      ))}
                      {publicChannels.filter((ch) => !myChannels.some((c) => c.id === ch.id)).map((ch) => (
                        <button key={ch.id} onClick={() => void joinAndOpen(ch)}
                          className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[rgba(255,255,255,0.06)] cursor-pointer">
                          <Avatar name={ch.title} avatar={ch.avatar} size={42} />
                          <span className="flex-1 min-w-0">
                            <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{ch.title}</span>
                            <span className="block text-[12px] text-[var(--tx-dim)] truncate">
                              {ch.joined ? "Вы подписаны · " : ""}{ch.members} подписчиков{ch.description ? ` · ${ch.description}` : ""}
                            </span>
                          </span>
                          {joiningId === ch.id
                            ? <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">Вход…</span>
                            : ch.joined
                              ? <IconCheck size={17} className="text-[var(--acc)] shrink-0" />
                              : <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">Подписаться</span>}
                        </button>
                      ))}
                    </Section>
                  )}

                  {showMessages && messages.length > 0 && (
                    <Section title="Сообщения">
                      {messages.map((m) => (
                        <button key={m.id} onClick={() => { setTab("chats"); openChat(m.chat_id, { highlight: m.id }); onClose(); }}
                          className="w-full flex items-start gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[rgba(255,255,255,0.06)] cursor-pointer">
                          <span className="shrink-0 w-[42px] h-[42px] rounded-full glass-soft flex items-center justify-center text-[var(--acc)]">
                            <IconMessageCircle size={18} />
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="flex items-center gap-2">
                              <span className="font-bold text-[13.5px] text-[var(--tx)] truncate min-w-0">{m.chat_title || "Чат"}</span>
                              <span className="text-[11px] text-[var(--tx-faint)] shrink-0">{formatListTime(m.created_at)}</span>
                            </span>
                            <span className="block text-[12.5px] text-[var(--tx-dim)] truncate mt-0.5">{highlightText(m.text || "…", debounced)}</span>
                          </span>
                        </button>
                      ))}
                    </Section>
                  )}
                </>
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-[var(--g-border)] text-[11px] text-[var(--tx-faint)] flex items-center gap-2">
              <IconSearch size={13} />
              <span>Поиск по людям, вашим чатам, публичным группам и каналам, сообщениям. Esc — закрыть.</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

type UserRowLike = { id: string; name: string; username: string; avatar: string | null; status?: string };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-1">
      <div className="px-3 pt-2 pb-1 text-[11px] font-extrabold text-[var(--tx-faint)] tracking-wide uppercase">{title}</div>
      {children}
    </div>
  );
}

function SearchChatRow({ c, onOpen }: { c: db.ChatListItem; onOpen: () => void }) {
  const title = c.type === "direct" && !c.other ? "Избранное" : c.type === "direct" ? (c.other?.name ?? "Диалог") : c.title;
  const icon = c.type === "channel" ? <IconMegaphone size={20} /> : c.type === "group" ? <IconUsers size={20} /> : <IconChats size={20} />;
  return (
    <button onClick={onOpen}
      className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[rgba(255,255,255,0.06)] cursor-pointer">
      {c.type === "direct"
        ? <Avatar name={title} avatar={c.other?.avatar ?? c.avatar} size={42} />
        : (
          <span className="relative shrink-0">
            <Avatar name={title} avatar={c.avatar} size={42} />
            <span className="absolute -bottom-0.5 -right-0.5 w-[18px] h-[18px] rounded-full glass-deep flex items-center justify-center text-[var(--acc)]">{icon}</span>
          </span>
        )}
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="font-bold text-[14px] text-[var(--tx)] truncate min-w-0">{title}</span>
          {c.unread > 0 && (
            <span className="shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-[#ff5c7a] text-white text-[10px] font-extrabold flex items-center justify-center">{c.unread > 99 ? "99+" : c.unread}</span>
          )}
        </span>
        <span className="block text-[12px] text-[var(--tx-dim)] truncate mt-0.5">
          {c.type === "direct" ? (c.other ? `@${c.other.username}` : "ваши заметки") : c.type === "channel" ? "канал" : "группа"}
          {c.last ? ` · ${c.last.text || (c.last.kind === "image" ? "Фотография" : c.last.kind)}` : ""}
        </span>
      </span>
      {c.last && <span className="text-[11px] text-[var(--tx-faint)] shrink-0">{formatListTime(c.last.created_at)}</span>}
    </button>
  );
}

/* Подсветка совпадения простым текстом (без HTML — защита от XSS). */
function highlightText(text: string, q: string): string {
  const t = (text || "").replace(/\s+/g, " ").trim();
  if (!q) return t.slice(0, 90);
  const idx = t.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return t.slice(0, 90);
  const start = Math.max(0, idx - 28);
  const slice = t.slice(start, start + 90);
  return (start > 0 ? "…" : "") + slice + (t.length > start + 90 ? "…" : "");
}
