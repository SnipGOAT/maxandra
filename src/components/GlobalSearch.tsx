import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../state/store";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { navigate } from "../lib/router";
import { snippetAroundMatch, textMatches } from "../lib/search";
import { Avatar, IconBack, IconChats, IconCheck, IconClose, IconMegaphone, IconMessageCircle, IconSearch, IconUsers } from "./ui";
import HighlightText from "./HighlightText";
import { formatListTime } from "../lib/utils";
import { clearSearchHistory, loadSearchHistory, recordSearchQuery, recordSearchVisit, removeSearchQuery, removeSearchVisit, type SearchHistory } from "../lib/searchHistory";

import { translate as __t } from "../lib/i18n";

type SearchTab = "all" | "people" | "chats" | "groups" | "channels" | "messages";

const TABS: Array<{ id: SearchTab; label: string }> = [
  { id: "all", label: "Все" },
  { id: "people", label: "Люди" },
  { id: "chats", label: "Чаты" },
  { id: "groups", label: "Группы" },
  { id: "channels", label: "Каналы" },
  { id: "messages", label: "Сообщения" },
];

type UserRowLike = {
  id: string; name: string; username: string; avatar: string | null;
  video_avatar?: string | null; status?: string;
};

function readInitialQuery(): string {
  try { return new URLSearchParams(window.location.search).get("q") || ""; } catch { return ""; }
}

/* Глобальный поиск — полноценная страница (/search):
   люди (локально + сервер, включая поиск по телефону), мои чаты, публичные
   группы и каналы, сообщения по всем чатам (локально + серверный FTS). */
export default function GlobalSearch({ onBack }: { onBack?: () => void }) {
  const { user, tick, openChat, pushToast } = useApp();
  const [query, setQuery] = useState(readInitialQuery);
  const [tab, setTabActive] = useState<SearchTab>("all");
  const [debounced, setDebounced] = useState(() => readInitialQuery().trim());
  const [publicGroups, setPublicGroups] = useState<net.PublicGroup[]>([]);
  const [publicChannels, setPublicChannels] = useState<net.PublicChannel[]>([]);
  const [serverPeople, setServerPeople] = useState<UserRowLike[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [serverMessageHits, setServerMessageHits] = useState<{ q: string; rows: db.MessageSearchHit[] } | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [history, setHistory] = useState<SearchHistory>(() => (user ? loadSearchHistory(user.id) : { queries: [], visits: [] }));
  const inputRef = useRef<HTMLInputElement>(null);
  const seqRef = useRef(0);
  const peopleSeqRef = useRef(0);
  const messagesSeqRef = useRef(0);

  const closePage = () => {
    if (onBack) onBack();
    else navigate("/");
  };

  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    const onFocus = () => inputRef.current?.focus();
    window.addEventListener("maxandra:focus-search-input", onFocus);
    return () => { window.clearTimeout(t); window.removeEventListener("maxandra:focus-search-input", onFocus); };
  }, []);

  useEffect(() => {
    if (user) setHistory(loadSearchHistory(user.id));
  }, [user?.id]);

  const rememberQuery = (value = debounced) => {
    if (!user || !value.trim()) return;
    setHistory(recordSearchQuery(user.id, value));
  };
  const rememberVisit = (visit: Parameters<typeof recordSearchVisit>[1]) => {
    if (!user) return;
    setHistory(recordSearchVisit(user.id, { ...visit, query: visit.query ?? debounced }));
  };

  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim()), 250);
    return () => window.clearTimeout(t);
  }, [query]);

  /* Люди: локальный кэш мгновенно + сервер (логин/имя/телефон вне моих чатов). */
  useEffect(() => {
    if (!user || !debounced) {
      setServerPeople([]);
      setPeopleLoading(false);
      return;
    }
    const seq = ++peopleSeqRef.current;
    let alive = true;
    setPeopleLoading(true);
    void net.apiSearchUsers(debounced).then((rows) => {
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
    }).catch(() => { /* сеть недоступна — остаются локальные результаты */ }).finally(() => {
      if (alive && seq === peopleSeqRef.current) setPeopleLoading(false);
    });
    return () => { alive = false; };
  }, [user, debounced]);

  useEffect(() => {
    const seq = ++seqRef.current;
    let alive = true;
    void Promise.all([
      net.apiPublicGroups(debounced).catch(() => [] as net.PublicGroup[]),
      net.apiPublicChannels(debounced).catch(() => [] as net.PublicChannel[]),
    ]).then(([groups, channels]) => {
      if (!alive || seq !== seqRef.current) return;
      setPublicGroups(groups);
      setPublicChannels(channels);
    });
    return () => { alive = false; };
  }, [debounced]);

  const q = debounced.toLowerCase();

  const people = useMemo<UserRowLike[]>(() => {
    if (!user || !debounced) return [];
    const map = new Map<string, UserRowLike>();
    for (const u of db.searchUsers(debounced, user.id)) {
      map.set(u.id, {
        id: u.id, name: u.name, username: u.username, avatar: u.avatar,
        video_avatar: u.video_avatar, status: u.status,
      });
    }
    for (const sp of serverPeople) if (!map.has(sp.id)) map.set(sp.id, sp);
    return [...map.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, debounced, tick, serverPeople]);

  const myChats = useMemo(() => {
    if (!user) return [];
    const all = db.listChats(user.id);
    if (!debounced) return all.slice(0, 8);
    return all.filter((c) => {
      const name = c.type === "direct" && !c.other ? __t("Избранное") : c.type === "direct" ? (c.other ? db.displayName(c.other) : "") : c.title;
      const uname = c.type === "direct" ? (c.other?.username ?? "") : "";
      const title = c.title ?? "";
      const lastText = c.last?.text ?? "";
      return textMatches(name, q) || textMatches(uname, q) || textMatches(title, q) || textMatches(lastText, q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, debounced, tick]);

  const myGroups = useMemo(() => myChats.filter((c) => c.type === "group"), [myChats]);
  const myChannels = useMemo(() => myChats.filter((c) => c.type === "channel"), [myChats]);
  const myDirects = useMemo(() => myChats.filter((c) => c.type === "direct"), [myChats]);

  useEffect(() => {
    if (!debounced || !net.isServer()) {
      setServerMessageHits(null);
      setMessagesLoading(false);
      return;
    }
    const seq = ++messagesSeqRef.current;
    let alive = true;
    setMessagesLoading(true);
    void net.apiSearchMessages(debounced).then((rows) => {
      if (!alive || seq !== messagesSeqRef.current) return;
      setServerMessageHits({ q: debounced, rows: rows as unknown as db.MessageSearchHit[] });
    }).catch(() => { /* остаются локальные совпадения */ }).finally(() => {
      if (alive && seq === messagesSeqRef.current) setMessagesLoading(false);
    });
    return () => { alive = false; };
  }, [debounced]);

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
    const person = people.find((p) => p.id === otherId);
    const cid = db.openDirectChat(user.id, otherId);
    if (person) rememberVisit({ kind: "user", id: otherId, title: db.getContactName(otherId) ?? person.name, subtitle: `@${person.username}` });
    openChat(cid);
  };

  const openChatResult = (c: db.ChatListItem, highlight?: string) => {
    const title = c.type === "direct" && !c.other ? __t("Избранное") : c.type === "direct" ? (c.other ? db.displayName(c.other) : __t("Диалог")) : c.title;
    const subtitle = c.type === "direct" ? (c.other?.username ? `@${c.other.username}` : undefined) : (c.type === "channel" ? __t("канал") : __t("группа"));
    rememberVisit({ kind: "chat", id: c.id, title, subtitle });
    openChat(c.id, highlight ? { highlight } : undefined);
  };

  const joinAndOpen = async (item: { id: string; invite_link: string | null; joined: number | null; title: string; type?: string }) => {
    rememberVisit({ kind: "chat", id: item.id, title: item.title, subtitle: item.type === "channel" ? __t("канал") : __t("группа") });
    if (item.joined) {
      openChat(item.id);
      return;
    }
    if (!item.invite_link) {
      pushToast("error", __t("Не удалось открыть"), __t("У этого чата нет ссылки-приглашения"));
      return;
    }
    setJoiningId(item.id);
    try {
      const r = await net.apiJoinChannel(item.invite_link);
      if (r?.chatId) {
        await db.resyncNow();
        openChat(r.chatId);
      } else {
        pushToast("error", __t("Не удалось вступить"), __t("Проверьте ссылку или попробуйте позже"));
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
  const hasTabAny = tab === "all" ? hasAny
    : tab === "people" ? people.length > 0
    : tab === "chats" ? myChats.length > 0
    : tab === "groups" ? myGroups.length > 0 || publicGroups.length > 0
    : tab === "channels" ? myChannels.length > 0 || publicChannels.length > 0
    : messages.length > 0;
  const tabLoading = tab === "all" ? (peopleLoading || messagesLoading)
    : tab === "people" ? peopleLoading
    : tab === "messages" ? messagesLoading && messages.length === 0
    : false;

  return (
    <div className="flex-1 min-w-0 h-full min-h-0 flex flex-col screen-enter">
      <div className="shrink-0 w-full max-w-[820px] mx-auto px-3 sm:px-5 pt-2 pb-3">
        <div className="flex items-center gap-2 mb-3">
          <button type="button" onClick={closePage} aria-label={__t("Назад")} title={__t("Назад")}
            className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--tx)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
            <IconBack size={22} />
          </button>
          <h2 className="font-display font-bold text-[19px] text-[var(--tx)]">{__t("Поиск")}</h2>
        </div>
        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={18} /></span>
          <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)}
            aria-label={__t("Глобальный поиск")}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (query) setQuery(""); else closePage(); }
              if (e.key === "Enter" && query.trim()) { rememberQuery(query.trim()); }
            }}
            className="field pl-10 pr-10"
            placeholder={__t("Люди, чаты, группы, каналы и сообщения…")} autoComplete="off" />
          {query && (
            <button type="button" onClick={() => { setQuery(""); inputRef.current?.focus(); }}
              aria-label={__t("Очистить поиск")} title={__t("Очистить")}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer">
              <IconClose size={16} />
            </button>
          )}
        </div>
        <div className="mt-3 flex gap-1.5 overflow-x-auto scroll-slim">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTabActive(t.id)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-[12.5px] font-bold control-motion cursor-pointer border ${
                tab === t.id
                  ? "text-[var(--acc-ink)] border-transparent"
                  : "glass-flat text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}
              style={tab === t.id ? { background: "var(--acc)" } : undefined}>
              {__t(t.label)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scroll-slim w-full max-w-[820px] mx-auto px-2 pb-[calc(20px+env(safe-area-inset-bottom))]">
        {!debounced ? (
          <div className="px-3 py-4">
            {(history.visits.length > 0 || history.queries.length > 0) && (
              <div className="mb-4" data-search-history>
                <div className="flex items-center justify-between gap-2 mb-1.5 px-1">
                  <span className="text-[12px] font-bold text-[var(--tx-faint)]">{__t("Недавние поиски и переходы")}</span>
                  <button type="button" onClick={() => { if (user) setHistory(clearSearchHistory(user.id)); }}
                    className="text-[11.5px] font-bold text-[var(--acc)] hover:underline cursor-pointer">{__t("Очистить")}</button>
                </div>
                {history.queries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 px-1 mb-2">
                    {history.queries.map((q) => (
                      <span key={q} className="inline-flex items-center gap-1 rounded-full glass-soft pl-2.5 pr-1 py-1 text-[12px] text-[var(--tx)]">
                        <button type="button" onClick={() => { setQuery(q); inputRef.current?.focus(); }} className="max-w-[180px] truncate cursor-pointer" title={q}>{q}</button>
                        <button type="button" aria-label={__t("Убрать из недавних")} title={__t("Убрать")}
                          onClick={() => { if (user) setHistory(removeSearchQuery(user.id, q)); }}
                          className="p-0.5 rounded-full text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={12} /></button>
                      </span>
                    ))}
                  </div>
                )}
                {history.visits.length > 0 && (
                  <div className="space-y-0.5">
                    {history.visits.map((v) => (
                      <div key={v.kind + v.id} className="flex items-center gap-1 rounded-2xl hover:bg-[var(--g-hover)]">
                        <button type="button" onClick={() => {
                          if (v.kind === "user") openPerson(v.id);
                          else openChat(v.id);
                        }} className="flex-1 min-w-0 flex items-center gap-3 px-2 py-2 text-left cursor-pointer">
                          <span className="shrink-0 w-[34px] h-[34px] rounded-full glass-soft flex items-center justify-center text-[var(--acc)]">
                            {v.kind === "chat" ? <IconChats size={16} /> : <IconMessageCircle size={16} />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-bold text-[13px] text-[var(--tx)] truncate">{v.title}</span>
                            {v.subtitle && <span className="block text-[11.5px] text-[var(--tx-faint)] truncate">{v.subtitle}{v.query ? ` · ${v.query}` : ""}</span>}
                          </span>
                        </button>
                        <button type="button" aria-label={__t("Убрать из недавних")}
                          onClick={() => { if (user) setHistory(removeSearchVisit(user.id, v.kind, v.id)); }}
                          className="p-2 mr-1 rounded-full text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={14} /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="text-[12px] font-bold text-[var(--tx-faint)] mb-1.5 px-1">{__t("Недавние чаты")}</div>
            {myChats.slice(0, 8).map((c) => (
              <SearchChatRow key={c.id} c={c} query="" onOpen={() => openChatResult(c)} />
            ))}
            {myChats.length === 0 && !history.visits.length && (
              <p className="text-[13px] text-[var(--tx-dim)] px-1 py-2">{__t("Введите имя, логин, телефон или текст сообщения, чтобы искать по всем чатам.")}</p>
            )}
            {publicGroups.length > 0 && (
              <div className="mt-3">
                <div className="text-[12px] font-bold text-[var(--tx-faint)] mb-1.5 px-1">{__t("Публичные группы")}</div>
                {publicGroups.slice(0, 20).map((g) => (
                  <button key={g.id} onClick={() => void joinAndOpen(g)} data-public-group={g.id}
                    className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] cursor-pointer">
                    <Avatar name={g.title} avatar={g.avatar} size={42} />
                    <span className="flex-1 min-w-0">
                      <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{g.title}</span>
                      <span className="block text-[12px] text-[var(--tx-dim)] truncate">
                        {g.joined ? __t("Вы участник · ") : ""}{g.members} {__t("участников")}{g.description ? ` · ${g.description}` : ""}
                      </span>
                    </span>
                    <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">{joiningId === g.id ? __t("Вход…") : g.joined ? __t("Открыть") : __t("Вступить")}</span>
                  </button>
                ))}
              </div>
            )}
            {publicChannels.length > 0 && (
              <div className="mt-3">
                <div className="text-[12px] font-bold text-[var(--tx-faint)] mb-1.5 px-1">{__t("Публичные каналы")}</div>
                {publicChannels.slice(0, 20).map((ch) => (
                  <button key={ch.id} onClick={() => void joinAndOpen(ch)} data-public-channel={ch.id}
                    className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] cursor-pointer">
                    <Avatar name={ch.title} avatar={ch.avatar} size={42} />
                    <span className="flex-1 min-w-0">
                      <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{ch.title}</span>
                      <span className="block text-[12px] text-[var(--tx-dim)] truncate">
                        {ch.joined ? __t("Вы подписаны · ") : ""}{ch.members} {__t("подписчиков")}{ch.description ? ` · ${ch.description}` : ""}
                      </span>
                    </span>
                    <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">{joiningId === ch.id ? __t("Вход…") : ch.joined ? __t("Открыть") : __t("Подписаться")}</span>
                  </button>
                ))}
              </div>
            )}
            {myChats.length > 0 && (
              <p className="text-[12px] text-[var(--tx-faint)] px-1 pt-3">{__t("Начните вводить запрос — поиск идёт по людям, чатам, группам, каналам и сообщениям.")}</p>
            )}
          </div>
        ) : !hasTabAny ? (
          <div className="px-3 py-10 text-center">
            <div className="text-[var(--tx-faint)] flex justify-center mb-2"><IconSearch size={30} /></div>
            <div className="text-[14px] font-bold text-[var(--tx)]">{tabLoading ? __t("Поиск…") : __t("Ничего не найдено")}</div>
            {!tabLoading && (
              <p className="text-[12.5px] text-[var(--tx-dim)] mt-1 [overflow-wrap:anywhere]">
                {__t("По запросу «")}{debounced}{__t("» ничего нет")}{tab === "all" ? __t(" — попробуйте другую вкладку или проверьте раскладку.") : __t(" на этой вкладке.")}
              </p>
            )}
          </div>
        ) : (
          <>
            {showPeople && (people.length > 0 || (tab === "people" && peopleLoading)) && (
              <Section title={__t("Люди{0}", { 0: people.length ? ` · ${people.length}` : "" })}>
                {people.map((u) => {
                  const cname = db.getContactName(u.id);
                  const display = cname ?? u.name;
                  return (
                    <button key={u.id} onClick={() => openPerson(u.id)}
                      className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] cursor-pointer">
                      <Avatar name={display} avatar={u.avatar} video={u.video_avatar} size={42} />
                      <span className="flex-1 min-w-0">
                        <span className="block font-bold text-[14px] text-[var(--tx)] truncate">
                          <HighlightText text={display} query={debounced} />
                        </span>
                        <span className="block text-[12px] text-[var(--tx-dim)] truncate">
                          <HighlightText text={`@${u.username}`} query={debounced} />
                          {cname && cname !== u.name ? ` · ${u.name}` : ""}
                        </span>
                      </span>
                      <IconMessageCircle size={17} className="text-[var(--tx-faint)] shrink-0" />
                    </button>
                  );
                })}
                {tab === "people" && peopleLoading && people.length === 0 && (
                  <div className="px-3 py-3 text-[12.5px] text-[var(--tx-faint)]">{__t("Поиск…")}</div>
                )}
              </Section>
            )}

            {showChats && (myDirects.length > 0 || (tab === "chats" && myChats.length > 0)) && (
              <Section title={__t("Мои чаты")}>
                {(tab === "chats" ? myChats : myDirects).map((c) => (
                  <SearchChatRow key={c.id} c={c} query={debounced} onOpen={() => openChatResult(c)} />
                ))}
              </Section>
            )}

            {showGroups && (myGroups.length > 0 || publicGroups.length > 0) && (
              <Section title={__t("Группы")}>
                {myGroups.map((c) => (
                  <SearchChatRow key={c.id} c={c} query={debounced} onOpen={() => openChatResult(c)} />
                ))}
                {publicGroups.filter((g) => !myGroups.some((c) => c.id === g.id)).map((g) => (
                  <button key={g.id} onClick={() => void joinAndOpen(g)} data-public-group={g.id}
                    className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] cursor-pointer">
                    <Avatar name={g.title} avatar={g.avatar} size={42} />
                    <span className="flex-1 min-w-0">
                      <span className="block font-bold text-[14px] text-[var(--tx)] truncate">
                        <HighlightText text={g.title} query={debounced} />
                      </span>
                      <span className="block text-[12px] text-[var(--tx-dim)] truncate">
                        {g.joined ? __t("Вы уже участник · ") : ""}{g.members} {__t("участников")}{g.description ? ` · ${g.description}` : ""}
                      </span>
                    </span>
                    {joiningId === g.id
                      ? <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">{__t("Вход…")}</span>
                      : g.joined
                        ? <IconCheck size={17} className="text-[var(--acc)] shrink-0" />
                        : <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">{__t("Вступить")}</span>}
                  </button>
                ))}
              </Section>
            )}

            {showChannels && (myChannels.length > 0 || publicChannels.length > 0) && (
              <Section title={__t("Каналы")}>
                {myChannels.map((c) => (
                  <SearchChatRow key={c.id} c={c} query={debounced} onOpen={() => openChatResult(c)} />
                ))}
                {publicChannels.filter((ch) => !myChannels.some((c) => c.id === ch.id)).map((ch) => (
                  <button key={ch.id} onClick={() => void joinAndOpen(ch)} data-public-channel={ch.id}
                    className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] cursor-pointer">
                    <Avatar name={ch.title} avatar={ch.avatar} size={42} />
                    <span className="flex-1 min-w-0">
                      <span className="block font-bold text-[14px] text-[var(--tx)] truncate">
                        <HighlightText text={ch.title} query={debounced} />
                      </span>
                      <span className="block text-[12px] text-[var(--tx-dim)] truncate">
                        {ch.joined ? __t("Вы подписаны · ") : ""}{ch.members} {__t("подписчиков")}{ch.description ? ` · ${ch.description}` : ""}
                      </span>
                    </span>
                    {joiningId === ch.id
                      ? <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">{__t("Вход…")}</span>
                      : ch.joined
                        ? <IconCheck size={17} className="text-[var(--acc)] shrink-0" />
                        : <span className="text-[12px] font-bold text-[var(--acc)] shrink-0">{__t("Подписаться")}</span>}
                  </button>
                ))}
              </Section>
            )}

            {showMessages && (messages.length > 0 || (tab === "messages" && messagesLoading)) && (
              <Section title={__t("Сообщения{0}", { 0: messages.length ? ` · ${messages.length}` : "" })}>
                {messages.map((m) => (
                  <button key={m.id} onClick={() => {
                    rememberVisit({ kind: "chat", id: m.chat_id, title: m.chat_title || __t("Чат"), subtitle: (m.text || "").slice(0, 80) });
                    openChat(m.chat_id, { highlight: m.id });
                  }}
                    className="w-full flex items-start gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] cursor-pointer">
                    <span className="shrink-0 w-[42px] h-[42px] rounded-full glass-soft flex items-center justify-center text-[var(--acc)]">
                      <IconMessageCircle size={18} />
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="font-bold text-[13.5px] text-[var(--tx)] truncate min-w-0">
                          <HighlightText text={m.chat_title || __t("Чат")} query={debounced} />
                        </span>
                        <span className="text-[11px] text-[var(--tx-faint)] shrink-0">{formatListTime(m.created_at)}</span>
                      </span>
                      <span className="block text-[12.5px] text-[var(--tx-dim)] truncate mt-0.5">
                        <HighlightText text={snippetAroundMatch(m.text || "…", debounced)} query={debounced} />
                      </span>
                    </span>
                  </button>
                ))}
                {tab === "messages" && messagesLoading && messages.length === 0 && (
                  <div className="px-3 py-3 text-[12.5px] text-[var(--tx-faint)]">{__t("Поиск по истории…")}</div>
                )}
              </Section>
            )}
            {tab === "all" && messagesLoading && messages.length === 0 && (
              <div className="px-3 py-3 text-[12.5px] text-[var(--tx-faint)]">{__t("Поиск по истории…")}</div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-1">
      <div className="px-3 pt-2 pb-1 text-[11px] font-bold text-[var(--tx-faint)]">{title}</div>
      {children}
    </div>
  );
}

function SearchChatRow({ c, query, onOpen }: { c: db.ChatListItem; query: string; onOpen: () => void }) {
  const title = c.type === "direct" && !c.other ? __t("Избранное") : c.type === "direct" ? (c.other ? db.displayName(c.other) : __t("Диалог")) : c.title;
  const icon = c.type === "channel" ? <IconMegaphone size={20} /> : c.type === "group" ? <IconUsers size={20} /> : <IconChats size={20} />;
  return (
    <button onClick={onOpen}
      className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] cursor-pointer">
      {c.type === "direct"
        ? <Avatar name={title} avatar={c.other?.avatar ?? c.avatar} video={c.other?.video_avatar} size={42} />
        : (
          <span className="relative shrink-0">
            <Avatar name={title} avatar={c.avatar} size={42} />
            <span className="absolute -bottom-0.5 -right-0.5 w-[18px] h-[18px] rounded-full glass-deep flex items-center justify-center text-[var(--acc)]">{icon}</span>
          </span>
        )}
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2">
          <span className="font-bold text-[14px] text-[var(--tx)] truncate min-w-0">
            <HighlightText text={title} query={query} />
          </span>
          {c.unread > 0 && (
            <span className="shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--danger-solid)] text-[var(--danger-ink)] text-[10px] font-bold flex items-center justify-center">{c.unread > 99 ? "99+" : c.unread}</span>
          )}
        </span>
        <span className="block text-[12px] text-[var(--tx-dim)] truncate mt-0.5">
          {c.type === "direct" ? (c.other ? <HighlightText text={`@${c.other.username}`} query={query} /> : __t("ваши заметки"))
            : c.type === "channel" ? __t("канал") : __t("группа")}
          {c.last ? ` · ${c.last.text || (c.last.kind === "image" ? __t("Фотография") : c.last.kind)}` : ""}
        </span>
      </span>
      {c.last && <span className="text-[11px] text-[var(--tx-faint)] shrink-0">{formatListTime(c.last.created_at)}</span>}
    </button>
  );
}
