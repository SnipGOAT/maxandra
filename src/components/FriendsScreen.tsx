import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { Avatar, ConfirmModal, EmptyState, GlassButton, IconBookmark, IconChats, IconEdit, IconSearch, IconTrash, IconUsers, MODAL_BACKDROP, ModalPortal, useEscapeClose } from "./ui";
import { isContactPickerSupported, pickPhoneContact, rememberPhoneContactName } from "../lib/contacts";

interface SearchedPerson { id: string; name: string; username: string; avatar: string | null; status: string }

/** Экран «Друзья»: входящие заявки, мои друзья, поиск людей (в т.ч. по телефону), приглашения. */
export default function FriendsScreen() {
  const { user, tick, presence, openChat, openUserProfile, pushToast } = useApp();
  const [query, setQuery] = useState("");
  const [removeFor, setRemoveFor] = useState<{ id: string; name: string } | null>(null);
  const [renameFor, setRenameFor] = useState<{ id: string; name: string } | null>(null);
  const [addWithRename, setAddWithRename] = useState<{ id: string; name: string } | null>(null);
  const [serverPeople, setServerPeople] = useState<SearchedPerson[]>([]);
  const [searching, setSearching] = useState(false);
  const [pickedContact, setPickedContact] = useState<{ name: string; digits: string } | null>(null);
  const searchSeqRef = useRef(0);
  const contactPickerSupported = useMemo(() => isContactPickerSupported(), []);

  const friends = useMemo(() => (user ? db.listFriends(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const incoming = useMemo(() => (user ? db.listIncomingFriends(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const localPeople = useMemo(() => (user && query.trim() ? db.searchUsers(query, user.id) : []), [user, query, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Серверный поиск: профили вне моих чатов в локальный снапшот не попадают,
     а поиск по номеру телефона локально вообще не матчится (номера чужих
     аккаунтов клиенту не отдаются). Поэтому результаты сервера держим в
     состоянии экрана и мержим с локальными — список не «исчезает» после
     перезагрузки/снапшота. */
  useEffect(() => {
    const q = query.trim();
    if (!user || q.length < 2) { setServerPeople([]); setSearching(false); return; }
    const seq = ++searchSeqRef.current;
    setSearching(true);
    const t = window.setTimeout(() => {
      void net.apiSearchUsers(q).then((rows) => {
        if (searchSeqRef.current !== seq) return; // устаревший ответ — не затираем свежий
        try { db.cachePublicUsers(rows); } catch { /* noop */ }
        setServerPeople(rows
          .map((r) => ({ id: String(r.id || ""), name: String(r.name || ""), username: String(r.username || ""), avatar: (r.avatar as string | null) ?? null, status: String(r.status || "") }))
          .filter((p) => p.id && p.id !== user.id));
        setSearching(false);
      }).catch(() => { if (searchSeqRef.current === seq) setSearching(false); });
    }, 300);
    return () => window.clearTimeout(t);
  }, [query, user]);

  /* Локальные друзья/знакомые — первыми (с контактными именами), серверные — дополнением без дублей */
  const people = useMemo(() => {
    const byId = new Map<string, db.UserRow>();
    for (const p of localPeople) byId.set(p.id, p);
    for (const sp of serverPeople) {
      if (!byId.has(sp.id)) byId.set(sp.id, { ...sp, created_at: 0, last_seen: 0 } as unknown as db.UserRow);
    }
    return [...byId.values()];
  }, [localPeople, serverPeople]);

  /* Запрос похож на номер телефона (только цифры/плюс/скобки и ≥10 цифр) */
  const qTrim = query.trim();
  const qDigits = qTrim.replace(/\D/g, "");
  const isPhoneQuery = /^[+()\d][+()\d\s.-]*$/.test(qTrim) && qDigits.length >= 10;

  /* Приглашение в MAXandra (ссылка на корень с реферальным логином) */
  const publicOrigin = net.getApiBase() || window.location.origin;
  const inviteLink = user ? `${publicOrigin}/?ref=${encodeURIComponent(user.username)}` : publicOrigin;
  const inviteText = `Присоединяйся ко мне в MAXandra: чаты, звонки и истории. ${inviteLink}`;
  const copyInvite = async () => {
    let ok = false;
    try {
      /* Буфер обмена в ряде браузеров может зависнуть на запросе разрешения —
         не даём тосту ждать вечно: таймаут → фолбэк через textarea. */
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
    if (ok) pushToast("success", "Приглашение скопировано", "Отправьте его другу в любом мессенджере или SMS");
    else pushToast("info", "Не удалось скопировать автоматически", inviteLink);
  };
  const shareInvite = async () => {
    const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
    if (nav.share) {
      try { await nav.share({ title: "MAXandra", text: inviteText }); return; } catch { /* пользователь отменил — не копируем насильно */ }
      return;
    }
    void copyInvite();
  };

  if (!user) return null;
  const friendIds = new Set(friends.map((f) => f.id));

  const write = (otherId: string) => {
    const id = db.openDirectChat(user.id, otherId);
    openChat(id);
  };

  const doAddFriend = (otherId: string, otherName: string, customName?: string) => {
    db.addFriend(user.id, otherId);
    if (customName && customName.trim()) db.setContactName(otherId, customName.trim());
    pushToast("success", customName?.trim() ? "Добавлено в друзья" : "Заявка отправлена", customName?.trim() || otherName);
  };

  /* Контакт из телефонной книги: ищем по номеру, а при добавлении автоматически
     показываем имя из контактов вместо имени, которое установил пользователь. */
  const pickFromContacts = async () => {
    const picked = await pickPhoneContact();
    if (!picked) return;
    if (picked.digits.length < 10) {
      pushToast("info", "В контакте нет номера телефона", picked.name || undefined);
      return;
    }
    if (picked.name) rememberPhoneContactName(picked.phone, picked.name);
    setPickedContact(picked.name ? { name: picked.name, digits: picked.digits } : null);
    setQuery(picked.phone || picked.digits);
  };
  const pickedForQuery = pickedContact && qDigits.length >= 10 &&
    (pickedContact.digits === qDigits || pickedContact.digits.endsWith(qDigits) || qDigits.endsWith(pickedContact.digits.slice(-10)))
    ? pickedContact : null;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-5 pt-5 pb-3">
        <h2 className="font-display font-bold text-[21px] text-[var(--tx)]">Друзья</h2>
      </div>
      <div className="px-4 pb-2">
        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={17} /></span>
          <input className="field pl-10" placeholder="Имя, логин или телефон" value={query} onChange={(e) => { setPickedContact(null); setQuery(e.target.value); }} />
        </div>
        {contactPickerSupported && (
          <div className="flex items-center gap-2 mt-2">
            <GlassButton variant="soft" size="sm" onClick={() => void pickFromContacts()}>
              <IconUsers size={14} /> Из контактов
            </GlassButton>
            {pickedContact && (
              <button type="button" onClick={() => { setPickedContact(null); setQuery(""); }}
                className="min-w-0 text-[11.5px] font-semibold text-[var(--tx-faint)] hover:text-[var(--tx)] truncate cursor-pointer">
                {pickedContact.name || "Контакт"} · сбросить
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-2.5 pb-4">
        <AnimatePresence>
          {query.trim() ? (
            <motion.div key="search" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-1">
              <div className="px-3 pt-1 pb-2 text-[11.5px] font-bold text-[var(--tx-faint)]">Результаты поиска</div>
              {people.length === 0 && isPhoneQuery && !searching ? (
                /* Номер не зарегистрирован: предлагаем пригласить человека по этому номеру */
                <div className="mx-1 rounded-[var(--radius-panel)] glass p-4">
                  <div className="font-bold text-[14.5px] text-[var(--tx)]">Номер {qTrim} ещё не в MAXandra</div>
                  <p className="text-[12.5px] text-[var(--tx-dim)] leading-relaxed mt-1">
                    Пригласите владельца номера — после регистрации он сможет найти вас по вашему номеру в контактах.
                  </p>
                  <div className="flex flex-wrap gap-2 mt-3">
                    <GlassButton variant="primary" size="sm" onClick={() => void shareInvite()}>Поделиться</GlassButton>
                    <a href={`sms:+${qDigits}?&body=${encodeURIComponent(inviteText)}`}
                      className="glass-soft rounded-xl px-3 py-1.5 text-[12.5px] font-bold text-[var(--tx)] hover:text-[var(--acc)] control-motion inline-flex items-center">
                      SMS
                    </a>
                    <a href={`https://wa.me/${qDigits}?text=${encodeURIComponent(inviteText)}`} target="_blank" rel="noopener noreferrer"
                      className="glass-soft rounded-xl px-3 py-1.5 text-[12.5px] font-bold text-[var(--tx)] hover:text-[var(--acc)] control-motion inline-flex items-center">
                      WhatsApp
                    </a>
                    <GlassButton variant="soft" size="sm" onClick={() => void copyInvite()}>Копировать ссылку</GlassButton>
                  </div>
                </div>
              ) : people.length === 0 ? (
                <p className="text-[13.5px] text-[var(--tx-dim)] text-center py-8">{searching ? "Поиск…" : `Никого не нашли по запросу «${query}»`}</p>
              ) : (
                people.map((p) => {
                  const added = friendIds.has(p.id);
                  const mutual = added && db.isFriend(p.id, user.id);
                  const cname = pickedForQuery?.name ?? db.getContactName(p.id);
                  /* скрывший время входа не отображается «в сети» */
                  const online = presence[p.id] !== undefined && !db.getSettings(p.id).prefs.hideLastSeen;
                  return (
                    <div key={p.id} className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion">
                      <button onClick={() => openUserProfile(p.id)} className="cursor-pointer shrink-0">
                        <Avatar name={cname ?? p.name} avatar={p.avatar} video={p.video_avatar} size={44} online={online} />
                      </button>
                      <button onClick={() => openUserProfile(p.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                        <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{cname ?? p.name}</span>
                        <span className="block text-[12.5px] text-[var(--tx-faint)]">
                          {cname && cname !== p.name ? `${p.name} · ` : ""}@{p.username}
                        </span>
                      </button>
                      {added ? (
                        <span className={`text-[11.5px] font-bold px-2.5 py-1.5 rounded-lg ${mutual ? "text-[var(--acc)]" : "text-[var(--tx-dim)]"}`}>
                          {mutual ? "в друзьях" : "заявка"}
                        </span>
                      ) : pickedForQuery?.name ? (
                        <GlassButton variant="primary" size="sm" onClick={() => { doAddFriend(p.id, p.name, pickedForQuery.name); setPickedContact(null); }}>
                          <IconUsers size={14} /> В друзья
                        </GlassButton>
                      ) : (
                        <GlassButton variant="soft" size="sm" onClick={() => setAddWithRename({ id: p.id, name: p.name })}>
                          <IconUsers size={14} /> В друзья
                        </GlassButton>
                      )}
                    </div>
                  );
                })
              )}
            </motion.div>
          ) : (
            <motion.div key="list" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              {/* Приглашение друзей: ссылка на регистрацию с реферальным логином */}
              <div className="mx-1 mb-3 rounded-[var(--radius-panel)] glass p-4">
                <div className="flex items-center gap-3">
                  <span className="glass-soft rounded-xl p-2.5 text-[var(--acc)] shrink-0"><IconUsers size={19} /></span>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-[14px] text-[var(--tx)]">Пригласить в MAXandra</div>
                    <div className="text-[12px] text-[var(--tx-faint)] leading-snug mt-0.5">Друг найдёт вас по номеру телефона после регистрации</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  <GlassButton variant="primary" size="sm" onClick={() => void shareInvite()}>Поделиться ссылкой</GlassButton>
                  <GlassButton variant="soft" size="sm" onClick={() => void copyInvite()}>Копировать</GlassButton>
                </div>
              </div>

              {incoming.length > 0 && (
                <div className="space-y-1 mb-3">
                  <div className="px-3 pt-1 pb-2 text-[11.5px] font-bold text-[var(--tx-faint)]">Входящие заявки</div>
                  {incoming.map((f) => {
                    const cname = db.getContactName(f.id);
                    return (
                      <div key={f.id} className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion">
                        <button onClick={() => openUserProfile(f.id)} className="cursor-pointer shrink-0">
                          <Avatar name={cname ?? f.name} avatar={f.avatar} video={f.video_avatar} size={44} />
                        </button>
                        <button onClick={() => openUserProfile(f.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                          <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{cname ?? f.name}</span>
                          <span className="block text-[12.5px] text-[var(--tx-faint)] truncate">@{f.username} · добавил вас в друзья</span>
                        </button>
                        <GlassButton variant="soft" size="sm" onClick={() => { db.addFriend(user.id, f.id); pushToast("success", "Добавлен в друзья", cname ?? f.name); }}>
                          <IconUsers size={14} /> В друзья
                        </GlassButton>
                      </div>
                    );
                  })}
                </div>
              )}

              {friends.length === 0 ? (
                <EmptyState icon={<IconUsers size={34} />} title="Пока нет друзей"
                  text="Найдите человека через поиск сверху — добавьте в друзья, и его истории с пометкой «для друзей» станут видны вам." />
              ) : (
                <div className="space-y-1">
                  {friends.map((f) => {
                    /* скрывший время входа не отображается «в сети» */
                    const online = presence[f.id] !== undefined && !db.getSettings(f.id).prefs.hideLastSeen;
                    const cname = db.getContactName(f.id);
                    return (
                      <div key={f.id}
                        className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[var(--g-hover)] control-motion group">
                        <button onClick={() => openUserProfile(f.id)} className="cursor-pointer shrink-0">
                          <Avatar name={cname ?? f.name} avatar={f.avatar} video={f.video_avatar} size={46} online={online} />
                        </button>
                        <button onClick={() => openUserProfile(f.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                          <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{cname ?? f.name}</span>
                          <span className={`block text-[12.5px] truncate ${online ? "text-[var(--acc)] font-semibold" : "text-[var(--tx-faint)]"}`}>
                            {online ? "в сети" : (cname && cname !== f.name ? `${f.name} · @${f.username}` : f.status || `@${f.username}`)}
                          </span>
                        </button>
                        <button onClick={() => setRenameFor({ id: f.id, name: cname ?? f.name })} title="Переименовать"
                          className="p-2 rounded-xl text-[var(--tx-faint)] opacity-0 group-hover:opacity-100 max-md:opacity-100 hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                          <IconEdit size={16} />
                        </button>
                        <button onClick={() => write(f.id)} title="Написать"
                          className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                          <IconChats size={18} />
                        </button>
                        <button onClick={() => setRemoveFor({ id: f.id, name: cname ?? f.name })} title="Удалить из друзей"
                          className="p-2 rounded-xl text-[var(--tx-faint)] opacity-0 group-hover:opacity-100 max-md:opacity-100 hover:text-[var(--danger)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                          <IconTrash size={17} />
                        </button>
                      </div>
                    );
                  })}
                  <div className="px-3 pt-3">
                    <p className="text-[12px] text-[var(--tx-faint)] leading-relaxed flex items-start gap-2">
                      <IconBookmark size={14} className="mt-0.5 shrink-0" />
                      Истории «только для друзей» видны взаимным друзьям. Добавьте человека — и делитесь личным.
                    </p>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {removeFor && (
          <ConfirmModal title="Удалить из друзей?"
            text={`${removeFor.name} больше не будет видеть ваши истории «для друзей».`}
            confirmLabel="Удалить" onCancel={() => setRemoveFor(null)}
            onConfirm={() => { db.removeFriend(user.id, removeFor.id); pushToast("info", "Удалено из друзей", removeFor.name); setRemoveFor(null); }} />
        )}
      </AnimatePresence>

      <RenameModal
        open={!!renameFor}
        title="Переименовать друга"
        currentName={renameFor?.name ?? ""}
        realName={renameFor ? db.getUser(renameFor.id)?.name ?? "" : ""}
        onCancel={() => setRenameFor(null)}
        onSave={(name) => {
          if (renameFor) {
            db.setContactName(renameFor.id, name);
            pushToast("success", name ? "Имя обновлено" : "Имя сброшено", name || undefined);
          }
          setRenameFor(null);
        }}
      />

      <RenameModal
        open={!!addWithRename}
        title="Добавить в друзья"
        currentName={addWithRename?.name ?? ""}
        realName={addWithRename?.name ?? ""}
        placeholder="Оставьте пустым, чтобы использовать реальное имя"
        confirmLabel="Добавить"
        onCancel={() => setAddWithRename(null)}
        onSave={(name) => {
          if (addWithRename) doAddFriend(addWithRename.id, addWithRename.name, name);
          setAddWithRename(null);
        }}
      />
    </div>
  );
}

/* ---------- модалка переименования ---------- */
function RenameModal({ open, title, currentName, realName, placeholder, confirmLabel = "Сохранить", onCancel, onSave }: {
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
          <p className="text-[12px] text-[var(--tx-faint)] mb-3">Реальное имя: {realName}</p>
        )}
        <input
          className="field mb-4"
          placeholder={placeholder ?? "Введите имя"}
          value={value}
          maxLength={40}
          autoFocus
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") onSave(value.trim()); if (e.key === "Escape") onCancel(); }}
        />
        <div className="flex gap-2">
          <GlassButton variant="soft" className="flex-1" onClick={onCancel}>Отмена</GlassButton>
          <GlassButton variant="primary" className="flex-1" onClick={() => onSave(value.trim())}>{confirmLabel}</GlassButton>
        </div>
      </motion.div>
    </motion.div>
    </ModalPortal>
  );
}
