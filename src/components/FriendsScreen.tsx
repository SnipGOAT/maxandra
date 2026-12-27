import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { startCall, type CallType } from "../lib/calls";
import { clearCallLog, listCallLog, type CallLogEntry } from "../lib/callLog";
import { useApp } from "../state/store";
import { useI18n } from "../lib/i18n";
import {
  Avatar, ConfirmModal, EmptyState, GlassButton, IconArrowUpDown, IconBan, IconChats, IconCheck,
  IconClose, IconEdit, IconMoreVertical, IconPhone, IconPhoneIncoming, IconPhoneMissed, IconPhoneOutgoing,
  IconSearch, IconTrash, IconUserPlus, IconUsers, IconVideo, MODAL_BACKDROP, ModalPortal, useEscapeClose,
} from "./ui";
import {
  filterContactSuggestions, importPhoneContactsToServer, isContactPickerSupported,
  listPhoneContacts, pickPhoneContact, rememberPhoneContactName,
} from "../lib/contacts";
import { isCapacitorPlatform } from "../lib/tauri-adapter";
import { formatDuration, formatLastSeen, formatListTime } from "../lib/utils";

import { translate as __t } from "../lib/i18n";

interface SearchedPerson {
  id: string; name: string; username: string; avatar: string | null;
  video_avatar?: string | null; status: string; contact_name?: string | null;
}

type SortKey = "online" | "name" | "new";
const SORT_KEY = "maxandra.contactsSort";
const PHONE_SYNC_KEY = "maxandra.phoneSyncAt.";
const PHONE_SYNC_TTL = 24 * 60 * 60 * 1000;
function phoneSyncDue(uid: string): boolean {
  try {
    const t = Number(localStorage.getItem(PHONE_SYNC_KEY + uid) || 0);
    return !t || Date.now() - t > PHONE_SYNC_TTL;
  } catch { return true; }
}
function markPhoneSynced(uid: string): void {
  try { localStorage.setItem(PHONE_SYNC_KEY + uid, String(Date.now())); } catch { /* noop */ }
}
const SORT_LABEL: Record<SortKey, string> = {
  online: "По времени захода",
  name: "По имени",
  new: "Сначала новые",
};

function readSortKey(): SortKey {
  try {
    const v = localStorage.getItem(SORT_KEY);
    if (v === "online" || v === "name" || v === "new") return v;
  } catch { /* noop */ }
  return "online";
}

function lowerFirst(s: string): string {
  return s ? s[0].toLowerCase() + s.slice(1) : s;
}

/* Экран «Контакты» в духе Telegram: шапка с поиском и сортировкой, приглашение
   друзей, недавние звонки, список контактов со статусами «в сети»/«был(а) в …»
   и плавающая кнопка добавления контакта. */
export default function FriendsScreen() {
  const { user, tick, presence, lastSeen, openChat, openUserProfile, pushToast, setTab } = useApp();
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [removeFor, setRemoveFor] = useState<{ id: string; name: string } | null>(null);
  const [renameFor, setRenameFor] = useState<{ id: string; name: string } | null>(null);
  const [addWithRename, setAddWithRename] = useState<{ id: string; name: string } | null>(null);
  const [actionsFor, setActionsFor] = useState<{ id: string; name: string; username: string } | null>(null);
  const [sort, setSort] = useState<SortKey>(readSortKey);
  const [sortOpen, setSortOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [serverPeople, setServerPeople] = useState<SearchedPerson[]>([]);
  const [searching, setSearching] = useState(false);
  const [pickedContact, setPickedContact] = useState<{ name: string; digits: string } | null>(null);
  const [callLog, setCallLog] = useState<CallLogEntry[]>(() => (user ? listCallLog(user.id) : []));
  const [contactRows, setContactRows] = useState<Array<Record<string, unknown>>>([]);
  const [contactsSyncing, setContactsSyncing] = useState(false);
  const contactsSyncingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchSeqRef = useRef(0);
  const contactPickerSupported = useMemo(() => isContactPickerSupported(), []);

  useEscapeClose(sortOpen, () => setSortOpen(false));
  useEscapeClose(addOpen, () => setAddOpen(false));
  useEscapeClose(!!actionsFor, () => setActionsFor(null));

  const friends = useMemo(() => (user ? db.listFriends(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const incoming = useMemo(() => (user ? db.listIncomingFriends(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const localPeople = useMemo(() => (user && query.trim() ? db.searchUsers(query, user.id) : []), [user, query, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Пользователи из телефонной книги: подтягиваем подсказки с сервера и (на
     нативном приложении) один раз автоматически синхронизируем книгу. */
  const refreshContactSuggestions = useCallback(async (uid: string) => {
    const rows = await net.apiContactSuggestions();
    if (rows == null || db.getCurrentUser() !== uid) return;
    try {
      db.cachePublicUsers(rows);
      db.applyServerContactNames(rows);
    } catch { /* noop */ }
    setContactRows(rows);
  }, []);

  const syncPhoneBook = useCallback(async (uid: string, manual = false) => {
    if (contactsSyncingRef.current) return;
    contactsSyncingRef.current = true;
    setContactsSyncing(true);
    try {
      const contacts = await listPhoneContacts();
      if (contacts == null) {
        if (!manual) markPhoneSynced(uid);
        if (manual) pushToast("error", __t("Не удалось прочитать контакты"), __t("Разрешите доступ к телефонной книге в настройках"));
        return;
      }
      markPhoneSynced(uid);
      if (contacts.length) {
        const n = await importPhoneContactsToServer(contacts);
        await refreshContactSuggestions(uid);
        if (manual) pushToast("success", __t("Контакты синхронизированы"), __t("Записей: {0}", { 0: n }));
      } else if (manual) {
        pushToast("info", __t("Нет доступных контактов"), __t("В телефонной книге нет номеров для поиска"));
      }
    } catch {
      if (!manual) markPhoneSynced(uid);
      if (manual) pushToast("error", __t("Не удалось прочитать контакты"));
    } finally {
      contactsSyncingRef.current = false;
      setContactsSyncing(false);
    }
  }, [pushToast, refreshContactSuggestions]);

  useEffect(() => {
    if (!user) { setContactRows([]); return; }
    const uid = user.id;
    void refreshContactSuggestions(uid);
    if (isCapacitorPlatform() && phoneSyncDue(uid)) void syncPhoneBook(uid, false);
  }, [user, refreshContactSuggestions, syncPhoneBook]);

  const contactSuggestions = useMemo(() => {
    if (!user) return [];
    return filterContactSuggestions(contactRows, {
      meId: user.id,
      friendIds: friends.map((f) => f.id),
      blockedIds: db.listBlockedUsers(user.id).map((b) => b.blocked_user_id),
    });
  }, [contactRows, friends, user, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Серверный поиск: профили вне моих чатов в локальный снапшот не попадают,
     а поиск по номеру телефона локально вообще не матчится (номера чужих
     аккаунтов клиенту не отдаются). Результаты сервера держим в состоянии
     экрана и мержим с локальными. */
  useEffect(() => {
    const q = query.trim();
    if (!user || q.length < 2) { setServerPeople([]); setSearching(false); return; }
    const seq = ++searchSeqRef.current;
    setSearching(true);
    const t = window.setTimeout(() => {
      void net.apiSearchUsers(q).then((rows) => {
        if (searchSeqRef.current !== seq) return;
        try { db.cachePublicUsers(rows); db.applyServerContactNames(rows); } catch { /* noop */ }
        setServerPeople(rows
          .map((r) => ({
            id: String(r.id || ""), name: String(r.name || ""), username: String(r.username || ""),
            avatar: (r.avatar as string | null) ?? null,
            video_avatar: (r.video_avatar as string | null) ?? null,
            status: String(r.status || ""),
            contact_name: (r.contact_name as string | null) ?? null,
          }))
          .filter((p) => p.id && p.id !== user.id));
        setSearching(false);
      }).catch(() => { if (searchSeqRef.current === seq) setSearching(false); });
    }, 300);
    return () => window.clearTimeout(t);
  }, [query, user]);

  const people = useMemo(() => {
    const byId = new Map<string, db.UserRow>();
    for (const p of localPeople) byId.set(p.id, p);
    for (const sp of serverPeople) {
      if (!byId.has(sp.id)) byId.set(sp.id, { ...sp, created_at: 0, last_seen: 0 } as unknown as db.UserRow);
    }
    return [...byId.values()];
  }, [localPeople, serverPeople]);

  /* Недавние звонки (локальный журнал); обновляется после каждого звонка. */
  useEffect(() => {
    const refresh = () => setCallLog(user ? listCallLog(user.id) : []);
    refresh();
    window.addEventListener("maxandra:call-log-changed", refresh);
    return () => window.removeEventListener("maxandra:call-log-changed", refresh);
  }, [user]);

  const qTrim = query.trim();
  const qDigits = qTrim.replace(/\D/g, "");
  const isPhoneQuery = /^[+()\d][+()\d\s.-]*$/.test(qTrim) && qDigits.length >= 10;

  const publicOrigin = net.getApiBase() || window.location.origin;
  /* Универсальная ссылка-приглашение: откроет страницу с предложением скачать
     нативное приложение под ОС устройства или зарегистрироваться в веб-версии. */
  const inviteLink = user ? `${publicOrigin}/invite/${encodeURIComponent(user.username)}` : publicOrigin;
  const webInviteLink = user ? `${publicOrigin}/?ref=${encodeURIComponent(user.username)}` : publicOrigin;
  const inviteText = __t("Присоединяйся ко мне в MAXandra: чаты, звонки и истории. Скачай приложение для своего устройства или зарегистрируйся: {0} (веб-версия: {1})", { 0: inviteLink, 1: webInviteLink });
  const copyInvite = async () => {
    let ok = false;
    try {
      await Promise.race([
        navigator.clipboard.writeText(inviteText),
        new Promise<never>((_, rej) => window.setTimeout(() => rej(new Error("clipboard timeout")), 1200)),
      ]);
      ok = true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = inviteText;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove();
    }
    if (ok) pushToast("success", __t("Приглашение скопировано"), __t("Отправьте его другу в любом мессенджере или SMS"));
    else pushToast("info", __t("Не удалось скопировать автоматически"), inviteLink);
  };
  const shareInvite = async () => {
    const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
    if (nav.share) {
      try { await nav.share({ title: "MAXandra", text: inviteText }); return; } catch { /* пользователь отменил */ }
      return;
    }
    void copyInvite();
  };

  const statusOf = (u: { id: string; last_seen?: number | null; status?: string | null; username?: string | null }) => {
    const hidden = db.getSettings(u.id).prefs.hideLastSeen;
    if (hidden) return { online: false, text: u.status || "" };
    if (presence[u.id] !== undefined) return { online: true, text: __t("в сети") };
    const ts = Math.max(lastSeen[u.id] || 0, Number(u.last_seen) || 0);
    if (ts > 0) return { online: false, text: __t("был(а) {0}", { 0: lowerFirst(formatLastSeen(ts)) }) };
    return { online: false, text: u.status || (u.username ? `@${u.username}` : "") };
  };

  const sortedFriends = useMemo(() => {
    if (!user) return [];
    const arr = [...friends];
    const nameOf = (f: db.UserRow) => (db.getContactName(f.id) ?? f.name).toLowerCase();
    const hiddenSeen = new Set(friends.filter((f) => db.getSettings(f.id).prefs.hideLastSeen).map((f) => f.id));
    const seenOf = (f: db.UserRow) => Math.max(lastSeen[f.id] || 0, Number(f.last_seen) || 0);
    if (sort === "name") {
      arr.sort((a, b) => nameOf(a).localeCompare(nameOf(b), "ru"));
    } else if (sort === "new") {
      arr.sort((a, b) => (b.added_at || 0) - (a.added_at || 0));
    } else {
      arr.sort((a, b) => {
        const aOn = !hiddenSeen.has(a.id) && presence[a.id] !== undefined;
        const bOn = !hiddenSeen.has(b.id) && presence[b.id] !== undefined;
        if (aOn !== bOn) return aOn ? -1 : 1;
        const aSeen = hiddenSeen.has(a.id) ? 0 : seenOf(a);
        const bSeen = hiddenSeen.has(b.id) ? 0 : seenOf(b);
        if (aSeen !== bSeen) return bSeen - aSeen;
        return nameOf(a).localeCompare(nameOf(b), "ru");
      });
    }
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, friends, sort, presence, lastSeen, tick]);

  if (!user) return null;
  const friendIds = new Set(friends.map((f) => f.id));

  const write = (otherId: string) => {
    const id = db.openDirectChat(user.id, otherId);
    openChat(id);
  };

  const callContact = (peerId: string, callType: CallType) => {
    void startCall(user.id, peerId, callType).catch((err) => {
      pushToast("error", __t("Не удалось позвонить"), err instanceof Error ? err.message : undefined);
    });
  };

  const doAddFriend = (otherId: string, otherName: string, customName?: string) => {
    db.addFriend(user.id, otherId);
    if (customName && customName.trim()) db.setContactName(otherId, customName.trim());
    pushToast("success", customName?.trim() ? __t("Добавлено в друзья") : __t("Заявка отправлена"), customName?.trim() || otherName);
  };

  const pickFromContacts = async () => {
    const picked = await pickPhoneContact();
    if (!picked) return;
    if (picked.digits.length < 10) {
      pushToast("info", __t("В контакте нет номера телефона"), picked.name || undefined);
      return;
    }
    if (picked.name) rememberPhoneContactName(picked.phone, picked.name);
    setPickedContact(picked.name ? { name: picked.name, digits: picked.digits } : null);
    setQuery(picked.phone || picked.digits);
  };
  const pickedForQuery = pickedContact && qDigits.length >= 10 &&
    (pickedContact.digits === qDigits || pickedContact.digits.endsWith(qDigits) || qDigits.endsWith(pickedContact.digits.slice(-10)))
    ? pickedContact : null;

  const toggleBlock = async (f: { id: string; name: string }) => {
    const blocked = db.isBlocked(user.id, f.id);
    try {
      if (db.isServer()) {
        if (blocked) await net.apiUnblockUser(f.id);
        else await net.apiBlockUser(f.id);
      }
      if (blocked) db.unblockUser(user.id, f.id);
      else db.blockUser(user.id, f.id);
      pushToast("success", blocked ? __t("Пользователь разблокирован") : __t("Пользователь заблокирован"), f.name);
    } catch (e) {
      pushToast("error", __t("Не удалось изменить блокировку"), e instanceof Error ? e.message : undefined);
    }
  };

  const changeSort = (next: SortKey) => {
    setSort(next);
    setSortOpen(false);
    try { localStorage.setItem(SORT_KEY, next); } catch { /* noop */ }
  };

  const focusSearch = () => {
    setAddOpen(false);
    inputRef.current?.focus();
  };

  const recentCalls = callLog.slice(0, 4);

  return (
    <div className="relative flex flex-col h-full min-h-0">
      {/* Шапка: «Контакты», поиск, сортировка */}
      <div className="px-4 pt-5 pb-2 flex items-center gap-1.5">
        <h2 className="font-display font-bold text-[21px] text-[var(--tx)] flex-1 min-w-0 truncate">{t("Контакты")}</h2>
        <button type="button" onClick={() => inputRef.current?.focus()} aria-label={t("Поиск по контактам")} title={t("Поиск")}
          className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--tx)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
          <IconSearch size={20} />
        </button>
        <button type="button" onClick={() => setSortOpen(true)} aria-label={`${t("Сортировка")}: ${t(SORT_LABEL[sort])}`}
          title={`${t("Сортировка")}: ${t(SORT_LABEL[sort])}`}
          className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--tx)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
          <IconArrowUpDown size={20} />
        </button>
      </div>

      {/* Поиск */}
      <div className="px-4 pb-2">
        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={17} /></span>
          <input ref={inputRef} className="field pl-10 pr-10" placeholder={t("Имя, логин или телефон")} aria-label={t("Поиск контактов")}
            value={query} onChange={(e) => { setPickedContact(null); setQuery(e.target.value); }}
            onKeyDown={(e) => { if (e.key === "Escape") setQuery(""); }} />
          {query && (
            <button type="button" onClick={() => { setPickedContact(null); setQuery(""); }}
              aria-label={t("Очистить поиск")} title={t("Очистить")}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer">
              <IconClose size={16} />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-2.5 pb-24">
        <AnimatePresence mode="wait" initial={false}>
          {query.trim() ? (
            <motion.div key="search" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-1">
              <div className="px-3 pt-1 pb-2 text-[11.5px] font-bold text-[var(--tx-faint)]">{t("Результаты поиска")}</div>
              {people.length === 0 && isPhoneQuery && !searching ? (
                <div className="mx-1 rounded-[var(--radius-panel)] glass p-4">
                  <div className="font-bold text-[14.5px] text-[var(--tx)]">{t("Номер {phone} ещё не в MAXandra", { phone: qTrim })}</div>
                  <p className="text-[12.5px] text-[var(--tx-dim)] leading-relaxed mt-1">
                    {t("Пригласите владельца номера — после регистрации он сможет найти вас по вашему номеру в контактах.")}
                  </p>
                  <div className="flex flex-wrap gap-2 mt-3">
                    <GlassButton variant="primary" size="sm" onClick={() => void shareInvite()}>{t("Поделиться")}</GlassButton>
                    <a href={`sms:+${qDigits}?&body=${encodeURIComponent(inviteText)}`}
                      className="glass-soft rounded-xl px-3 py-1.5 text-[12.5px] font-bold text-[var(--tx)] hover:text-[var(--acc)] control-motion inline-flex items-center">
                      SMS
                    </a>
                    <a href={`https://wa.me/${qDigits}?text=${encodeURIComponent(inviteText)}`} target="_blank" rel="noopener noreferrer"
                      className="glass-soft rounded-xl px-3 py-1.5 text-[12.5px] font-bold text-[var(--tx)] hover:text-[var(--acc)] control-motion inline-flex items-center">
                      WhatsApp
                    </a>
                    <GlassButton variant="soft" size="sm" onClick={() => void copyInvite()}>{t("Копировать ссылку")}</GlassButton>
                  </div>
                </div>
              ) : people.length === 0 ? (
                <p className="text-[13.5px] text-[var(--tx-dim)] text-center py-8">{searching ? t("Поиск…") : t("Никого не нашли по запросу «{q}»", { q: query.trim() })}</p>
              ) : (
                people.map((p) => {
                  const added = friendIds.has(p.id);
                  const mutual = added && db.isFriend(p.id, user.id);
                  const cname = pickedForQuery?.name ?? db.getContactName(p.id) ?? ((p as unknown as SearchedPerson).contact_name || null);
                  const st = statusOf(p);
                  return (
                    <div key={p.id} className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion">
                      <button onClick={() => openUserProfile(p.id)} className="cursor-pointer shrink-0">
                        <Avatar name={cname ?? p.name} avatar={p.avatar} video={p.video_avatar} size={44} online={st.online} />
                      </button>
                      <button onClick={() => openUserProfile(p.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                        <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{cname ?? p.name}</span>
                        <span className="block text-[12.5px] text-[var(--tx-faint)] truncate">
                          {cname && cname !== p.name ? `${p.name} · ` : ""}@{p.username}
                          {st.online ? __t(" · в сети") : ""}
                        </span>
                      </button>
                      {added ? (
                        <span className={`text-[11.5px] font-bold px-2.5 py-1.5 rounded-lg ${mutual ? "text-[var(--acc)]" : "text-[var(--tx-dim)]"}`}>
                          {mutual ? t("в друзьях") : t("заявка")}
                        </span>
                      ) : pickedForQuery?.name ? (
                        <GlassButton variant="primary" size="sm" onClick={() => { doAddFriend(p.id, p.name, pickedForQuery.name); setPickedContact(null); }}>
                          <IconUserPlus size={14} /> {t("В друзья")}
                        </GlassButton>
                      ) : (
                        <GlassButton variant="soft" size="sm" onClick={() => setAddWithRename({ id: p.id, name: p.name })}>
                          <IconUserPlus size={14} /> {t("В друзья")}
                        </GlassButton>
                      )}
                    </div>
                  );
                })
              )}
              {contactPickerSupported && !people.length && searching && (
                <div className="px-3 pt-2 text-center">
                  <GlassButton variant="soft" size="sm" onClick={() => void pickFromContacts()}>
                    <IconUsers size={14} /> {t("Из контактов")}
                  </GlassButton>
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div key="list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              {/* Пригласить друзей */}
              <div className="mx-1 mb-3 rounded-[var(--radius-panel)] glass p-3.5">
                <div className="flex items-center gap-3">
                  <span className="w-11 h-11 rounded-full glass-soft flex items-center justify-center text-[var(--acc)] shrink-0"><IconUserPlus size={21} /></span>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-[14px] text-[var(--tx)]">{t("Пригласить друзей")}</div>
                    <div className="text-[12px] text-[var(--tx-faint)] leading-snug mt-0.5">{t("Поделитесь ссылкой — друг найдёт вас по номеру телефона")}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  <GlassButton variant="primary" size="sm" onClick={() => void shareInvite()}>
                    <IconUserPlus size={14} /> {t("Пригласить")}
                  </GlassButton>
                  <GlassButton variant="soft" size="sm" onClick={() => void copyInvite()}>{t("Копировать ссылку")}</GlassButton>
                </div>
              </div>

              {/* Найдены в телефонной книге: можно сразу написать или добавить в друзья */}
              {(contactPickerSupported || contactSuggestions.length > 0 || contactsSyncing) && (
                <div className="mb-3">
                  <div className="flex items-center justify-between px-3 pt-1 pb-1">
                    <span className="text-[11.5px] font-bold text-[var(--tx-faint)]">{t("Из телефонной книги")}</span>
                    <button type="button" disabled={contactsSyncing}
                      onClick={() => void syncPhoneBook(user.id, true)}
                      className="text-[11px] font-semibold text-[var(--tx-faint)] hover:text-[var(--tx)] disabled:opacity-50 cursor-pointer control-motion">
                      {contactsSyncing ? t("Синхронизация…") : t("Обновить")}
                    </button>
                  </div>
                  {contactSuggestions.length === 0 ? (
                    <div className="mx-1 rounded-2xl glass-flat px-3 py-2.5 text-[12.5px] text-[var(--tx-dim)] flex items-center gap-2.5">
                      <IconUsers size={16} className="text-[var(--tx-faint)] shrink-0" />
                      {contactsSyncing ? t("Читаем телефонную книгу…") : t("Синхронизируйте контакты, чтобы найти друзей в MAXandra.")}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {contactSuggestions.map((s) => {
                        const display = s.contact_name || s.name || `@${s.username}`;
                        return (
                          <div key={s.id} className="w-full flex items-center gap-2 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion">
                            <button onClick={() => openUserProfile(s.id)} className="cursor-pointer shrink-0">
                              <Avatar name={display} avatar={s.avatar ?? null} video={s.video_avatar ?? null} size={44} />
                            </button>
                            <button onClick={() => openUserProfile(s.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                              <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{display}</span>
                              <span className="block text-[12.5px] text-[var(--tx-faint)] truncate">
                                {s.contact_name && s.contact_name !== s.name ? `${s.name} · ` : ""}@{s.username}
                              </span>
                            </button>
                            <button type="button" onClick={() => write(s.id)}
                              aria-label={t("Написать: {name}", { name: display })} title={t("Написать")}
                              className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                              <IconChats size={18} />
                            </button>
                            <GlassButton variant="primary" size="sm" onClick={() => doAddFriend(s.id, s.name, s.contact_name ?? undefined)}>
                              <IconUserPlus size={14} /> {t("В друзья")}
                            </GlassButton>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {incoming.length > 0 && (
                <div className="space-y-1 mb-3">
                  <div className="px-3 pt-1 pb-1 text-[11.5px] font-bold text-[var(--tx-faint)]">{t("Входящие заявки")}</div>
                  {incoming.map((f) => {
                    const cname = db.getContactName(f.id);
                    const st = statusOf(f);
                    return (
                      <div key={f.id} className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion">
                        <button onClick={() => openUserProfile(f.id)} className="cursor-pointer shrink-0">
                          <Avatar name={cname ?? f.name} avatar={f.avatar} video={f.video_avatar} size={44} online={st.online} />
                        </button>
                        <button onClick={() => openUserProfile(f.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                          <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{cname ?? f.name}</span>
                          <span className="block text-[12.5px] text-[var(--tx-faint)] truncate">@{f.username} {__t("· добавил вас в друзья")}</span>
                        </button>
                        <GlassButton variant="soft" size="sm" onClick={() => { db.addFriend(user.id, f.id); pushToast("success", __t("Добавлен в друзья"), cname ?? f.name); }}>
                          <IconCheck size={14} /> {t("Принять")}
                        </GlassButton>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Недавние звонки */}
              <div className="mb-2">
                <div className="flex items-center justify-between px-3 pt-1 pb-1">
                  <span className="text-[11.5px] font-bold text-[var(--tx-faint)]">{t("Недавние звонки")}</span>
                  {recentCalls.length > 0 && (
                    <button type="button" onClick={() => clearCallLog(user.id)} aria-label={t("Очистить историю звонков")} title={t("Очистить историю")}
                      className="text-[11px] font-semibold text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer">{t("Очистить")}</button>
                  )}
                </div>
                {recentCalls.length === 0 ? (
                  <div className="mx-1 rounded-2xl glass-flat px-3 py-2.5 text-[12.5px] text-[var(--tx-dim)] flex items-center gap-2.5">
                    <IconPhone size={16} className="text-[var(--tx-faint)] shrink-0" />
                    {t("Пока нет звонков — позвоните контакту из списка ниже.")}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {recentCalls.map((entry) => {
                      const peerUser = db.getUser(entry.peerId);
                      const cname = db.getContactName(entry.peerId);
                      const name = cname ?? peerUser?.name ?? entry.peerName ?? t("Абонент");
                      const missed = entry.status !== "answered";
                      const DirIcon = missed ? IconPhoneMissed : entry.direction === "incoming" ? IconPhoneIncoming : IconPhoneOutgoing;
                      return (
                        <button key={`${entry.id}-${entry.startedAt}`} type="button"
                          onClick={() => callContact(entry.peerId, entry.callType)}
                          title={__t("Перезвонить: {0}", { 0: name })}
                          className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                          <Avatar name={name} avatar={peerUser?.avatar ?? null} video={peerUser?.video_avatar} size={42} />
                          <span className="flex-1 min-w-0">
                            <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{name}</span>
                            <span className={`block text-[12px] truncate flex items-center gap-1.5 ${missed && entry.direction === "incoming" ? "text-[var(--danger)]" : "text-[var(--tx-faint)]"}`}>
                              <DirIcon size={13} className="shrink-0" />
                              {missed ? (entry.direction === "incoming" ? t("Пропущенный") : t("Не отвечен")) : (entry.direction === "incoming" ? t("Входящий") : t("Исходящий"))}
                              {" · "}{entry.callType === "video" ? t("видео") : t("аудио")}
                              {entry.status === "answered" && entry.durationSec > 0 ? ` · ${formatDuration(entry.durationSec)}` : ""}
                            </span>
                          </span>
                          <span className="text-[11px] text-[var(--tx-faint)] shrink-0">{formatListTime(entry.startedAt)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Контакты */}
              <div className="flex items-center justify-between px-3 pt-2 pb-1">
                <span className="text-[11.5px] font-bold text-[var(--tx-faint)]">{t(SORT_LABEL[sort])}</span>
                <span className="text-[11px] text-[var(--tx-faint)]">{sortedFriends.length}</span>
              </div>
              {sortedFriends.length === 0 ? (
                <EmptyState icon={<IconUsers size={34} />} title={t("Пока нет контактов")}
                  text={t("Найдите человека через поиск сверху или нажмите «+», чтобы добавить контакт из телефонной книги или пригласить друзей.")} />
              ) : (
                <div className="space-y-1">
                  {sortedFriends.map((f) => {
                    const st = statusOf(f);
                    const cname = db.getContactName(f.id);
                    const display = cname ?? f.name;
                    const blocked = db.isBlocked(user.id, f.id);
                    return (
                      <div key={f.id} className="w-full flex items-center gap-2 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion group">
                        <button onClick={() => openUserProfile(f.id)} className="cursor-pointer shrink-0">
                          <Avatar name={display} avatar={f.avatar} video={f.video_avatar} size={46} online={st.online} />
                        </button>
                        <button onClick={() => openUserProfile(f.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                          <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{display}</span>
                          <span className={`block text-[12.5px] truncate ${st.online ? "text-[var(--acc)] font-semibold" : "text-[var(--tx-faint)]"}`}>
                            {blocked ? t("заблокирован") : st.text || (cname && cname !== f.name ? `@${f.username}` : f.status || `@${f.username}`)}
                          </span>
                        </button>
                        <button type="button" onClick={() => callContact(f.id, "audio")} aria-label={t("Позвонить: {name}", { name: display })} title={t("Аудиозвонок")}
                          className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                          <IconPhone size={18} />
                        </button>
                        <button type="button"
                          onClick={() => setActionsFor({ id: f.id, name: display, username: f.username })}
                          aria-label={t("Действия с контактом {name}", { name: display })} title={t("Действия")}
                          className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                          <IconMoreVertical size={18} />
                        </button>
                      </div>
                    );
                  })}
                  <div className="px-3 pt-3">
                    <p className="text-[12px] text-[var(--tx-faint)] leading-relaxed">
                      {t("Истории «только для друзей» видны взаимным друзьям. Добавьте человека — и делитесь личным.")}
                    </p>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Плавающая кнопка добавления контакта */}
      {!query.trim() && (
        <button type="button" onClick={() => setAddOpen(true)} aria-label={t("Добавить контакт")} title={t("Добавить контакт")}
          className="absolute right-4 bottom-[calc(90px+env(safe-area-inset-bottom))] md:bottom-5 w-14 h-14 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer control-motion"
          style={{ background: "var(--acc)" }}>
          <IconUserPlus size={24} sw={2.2} />
        </button>
      )}

      {/* Подтверждение удаления из друзей */}
      <AnimatePresence>
        {removeFor && (
          <ConfirmModal title={__t("Удалить из друзей?")}
            text={__t("{0} больше не будет видеть ваши истории «для друзей».", { 0: removeFor.name })}
            confirmLabel={__t("Удалить")} onCancel={() => setRemoveFor(null)}
            onConfirm={() => { db.removeFriend(user.id, removeFor.id); pushToast("info", __t("Удалено из друзей"), removeFor.name); setRemoveFor(null); }} />
        )}
      </AnimatePresence>

      {/* Сортировка контактов */}
      <AnimatePresence>
        {sortOpen && (
          <ModalPortal>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
              className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-5"
              style={MODAL_BACKDROP} onClick={() => setSortOpen(false)}>
              <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="glass-panel rounded-t-[var(--radius-panel)] sm:rounded-[var(--radius-panel)] w-full sm:max-w-[360px] p-4"
                onClick={(e) => e.stopPropagation()}>
                <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-2 px-1">{__t("Сортировка контактов")}</div>
                {(["online", "name", "new"] as SortKey[]).map((key) => (
                  <button key={key} type="button" onClick={() => changeSort(key)}
                    className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] text-[var(--tx)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                    <span className="flex-1">{__t(SORT_LABEL[key])}</span>
                    {sort === key && <IconCheck size={17} className="text-[var(--acc)]" />}
                  </button>
                ))}
                <button type="button" onClick={() => setSortOpen(false)}
                  className="w-full mt-2 rounded-xl px-3 py-2.5 text-[13.5px] font-bold text-[var(--tx-dim)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                  {__t("Отмена")}</button>
              </motion.div>
            </motion.div>
          </ModalPortal>
        )}
      </AnimatePresence>

      {/* Добавить контакт */}
      <AnimatePresence>
        {addOpen && (
          <ModalPortal>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
              className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-5"
              style={MODAL_BACKDROP} onClick={() => setAddOpen(false)}>
              <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="glass-panel rounded-t-[var(--radius-panel)] sm:rounded-[var(--radius-panel)] w-full sm:max-w-[380px] p-4"
                onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between px-1 mb-2">
                  <div className="font-display font-bold text-[16px] text-[var(--tx)]">{__t("Добавить контакт")}</div>
                  <button type="button" onClick={() => setAddOpen(false)} aria-label={__t("Закрыть")} title={__t("Закрыть")}
                    className="p-1.5 rounded-full text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={17} /></button>
                </div>
                <button type="button" onClick={focusSearch}
                  className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                  <span className="w-10 h-10 rounded-full glass-soft flex items-center justify-center text-[var(--acc)] shrink-0"><IconSearch size={18} /></span>
                  <span className="min-w-0">
                    <span className="block font-bold text-[14px] text-[var(--tx)]">{__t("Найти контакт")}</span>
                    <span className="block text-[12px] text-[var(--tx-faint)]">{__t("По имени, логину или номеру телефона")}</span>
                  </span>
                </button>
                {contactPickerSupported && (
                  <>
                    <button type="button" onClick={() => { setAddOpen(false); void pickFromContacts(); }}
                      className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                      <span className="w-10 h-10 rounded-full glass-soft flex items-center justify-center text-[var(--acc)] shrink-0"><IconUsers size={18} /></span>
                      <span className="min-w-0">
                        <span className="block font-bold text-[14px] text-[var(--tx)]">{__t("Из телефонной книги")}</span>
                        <span className="block text-[12px] text-[var(--tx-faint)]">{__t("Выбрать контакт и найти его в MAXandra")}</span>
                      </span>
                    </button>
                    <button type="button" onClick={() => { setAddOpen(false); void syncPhoneBook(user.id, true); }}
                      className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                      <span className="w-10 h-10 rounded-full glass-soft flex items-center justify-center text-[var(--acc)] shrink-0"><IconUsers size={18} /></span>
                      <span className="min-w-0">
                        <span className="block font-bold text-[14px] text-[var(--tx)]">{__t("Синхронизировать все контакты")}</span>
                        <span className="block text-[12px] text-[var(--tx-faint)]">{__t("Найти всех друзей из телефонной книги сразу")}</span>
                      </span>
                    </button>
                  </>
                )}
                <button type="button" onClick={() => { setAddOpen(false); void shareInvite(); }}
                  className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                  <span className="w-10 h-10 rounded-full glass-soft flex items-center justify-center text-[var(--acc)] shrink-0"><IconUserPlus size={18} /></span>
                  <span className="min-w-0">
                    <span className="block font-bold text-[14px] text-[var(--tx)]">{__t("Пригласить друзей")}</span>
                    <span className="block text-[12px] text-[var(--tx-faint)]">{__t("Отправить ссылку на регистрацию в MAXandra")}</span>
                  </span>
                </button>
              </motion.div>
            </motion.div>
          </ModalPortal>
        )}
      </AnimatePresence>

      {/* Действия с контактом */}
      <AnimatePresence>
        {actionsFor && (
          <ModalPortal>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
              className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-5"
              style={MODAL_BACKDROP} onClick={() => setActionsFor(null)}>
              <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="glass-panel rounded-t-[var(--radius-panel)] sm:rounded-[var(--radius-panel)] w-full sm:max-w-[380px] p-4"
                onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-3 px-1 pb-2 mb-1 border-b border-[var(--g-border)]">
                  <Avatar name={actionsFor.name} avatar={db.getUser(actionsFor.id)?.avatar ?? null} video={db.getUser(actionsFor.id)?.video_avatar} size={42} />
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-[15px] text-[var(--tx)] truncate">{actionsFor.name}</div>
                    <div className="text-[12px] text-[var(--tx-faint)] truncate">@{actionsFor.username}</div>
                  </div>
                  <button type="button" onClick={() => setActionsFor(null)} aria-label={__t("Закрыть")} title={__t("Закрыть")}
                    className="p-1.5 rounded-full text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={17} /></button>
                </div>
                <div className="flex flex-col">
                  <ContactAction icon={<IconUsers size={17} />} label={__t("Профиль")} onClick={() => { const id = actionsFor.id; setActionsFor(null); openUserProfile(id); }} />
                  <ContactAction icon={<IconChats size={17} />} label={__t("Написать")} onClick={() => { const id = actionsFor.id; setActionsFor(null); write(id); }} />
                  <ContactAction icon={<IconPhone size={17} />} label={__t("Аудиозвонок")} onClick={() => { const id = actionsFor.id; setActionsFor(null); callContact(id, "audio"); }} />
                  <ContactAction icon={<IconVideo size={17} />} label={__t("Видеозвонок")} onClick={() => { const id = actionsFor.id; setActionsFor(null); callContact(id, "video"); }} />
                  <ContactAction icon={<IconEdit size={17} />} label={__t("Переименовать")} onClick={() => { const a = actionsFor; setActionsFor(null); setRenameFor({ id: a.id, name: a.name }); }} />
                  <ContactAction icon={<IconBan size={17} />}
                    label={db.isBlocked(user.id, actionsFor.id) ? __t("Разблокировать") : __t("Заблокировать")}
                    onClick={() => { const a = actionsFor; setActionsFor(null); void toggleBlock(a); }} />
                  <ContactAction danger icon={<IconTrash size={17} />} label={__t("Удалить из друзей")}
                    onClick={() => { const a = actionsFor; setActionsFor(null); setRemoveFor({ id: a.id, name: a.name }); }} />
                </div>
              </motion.div>
            </motion.div>
          </ModalPortal>
        )}
      </AnimatePresence>

      <RenameModal
        open={!!renameFor}
        title={__t("Переименовать контакт")}
        currentName={renameFor?.name ?? ""}
        realName={renameFor ? db.getUser(renameFor.id)?.name ?? "" : ""}
        onCancel={() => setRenameFor(null)}
        onSave={(name) => {
          if (renameFor) {
            db.setContactName(renameFor.id, name);
            pushToast("success", name ? __t("Имя обновлено") : __t("Имя сброшено"), name || undefined);
          }
          setRenameFor(null);
        }}
      />

      <RenameModal
        open={!!addWithRename}
        title={__t("Добавить в друзья")}
        currentName={addWithRename?.name ?? ""}
        realName={addWithRename?.name ?? ""}
        placeholder={__t("Оставьте пустым, чтобы использовать реальное имя")}
        confirmLabel={__t("Добавить")}
        onCancel={() => setAddWithRename(null)}
        onSave={(name) => {
          if (addWithRename) doAddFriend(addWithRename.id, addWithRename.name, name);
          setAddWithRename(null);
        }}
      />
    </div>
  );
}

function ContactAction({ icon, label, onClick, danger = false }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[14px] hover:bg-[var(--g-hover)] control-motion cursor-pointer ${danger ? "text-[var(--danger)]" : "text-[var(--tx)]"}`}>
      <span className="shrink-0">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

/* ---------- модалка переименования ---------- */
function RenameModal({ open, title, currentName, realName, placeholder, confirmLabel = __t("Сохранить"), onCancel, onSave }: {
  open: boolean; title: string; currentName: string; realName?: string; placeholder?: string;
  confirmLabel?: string; onCancel: () => void; onSave: (name: string) => void;
}) {
  const [value, setValue] = useState("");
  useMemo(() => { if (open) setValue(currentName); }, [open, currentName]);
  useEscapeClose(open, onCancel);
  if (!open) return null;
  return (
    <ModalPortal>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.34, ease: "easeOut" }}
        className="fixed inset-0 z-[75] flex items-center justify-center p-6"
        style={MODAL_BACKDROP} onClick={onCancel}>
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.34, ease: "easeOut" }}
          className="glass-panel rounded-[var(--radius-panel)] p-6 w-full max-w-[380px]" onClick={(e) => e.stopPropagation()}>
          <h3 className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">{title}</h3>
          {realName && realName !== currentName && (
            <p className="text-[12px] text-[var(--tx-faint)] mb-3">{`${__t("Реальное имя:")} `}{realName}</p>
          )}
          <input
            className="field mb-4"
            placeholder={placeholder ?? __t("Введите имя")}
            value={value}
            maxLength={40}
            autoFocus
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") onSave(value.trim()); if (e.key === "Escape") onCancel(); }}
          />
          <div className="flex gap-2">
            <GlassButton variant="soft" className="flex-1" onClick={onCancel}>{__t("Отмена")}</GlassButton>
            <GlassButton variant="primary" className="flex-1" onClick={() => onSave(value.trim())}>{confirmLabel}</GlassButton>
          </div>
        </motion.div>
      </motion.div>
    </ModalPortal>
  );
}
