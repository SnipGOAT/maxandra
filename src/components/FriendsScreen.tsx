import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { Avatar, ConfirmModal, EmptyState, GlassButton, IconBookmark, IconChats, IconEdit, IconSearch, IconTrash, IconUsers } from "./ui";

/** Экран «Друзья»: мои друзья, поиск людей, быстрые действия. */
export default function FriendsScreen() {
  const { user, tick, presence, openChat, openUserProfile, pushToast } = useApp();
  const [query, setQuery] = useState("");
  const [removeFor, setRemoveFor] = useState<{ id: string; name: string } | null>(null);
  const [renameFor, setRenameFor] = useState<{ id: string; name: string } | null>(null);
  const [addWithRename, setAddWithRename] = useState<{ id: string; name: string } | null>(null);

  const friends = useMemo(() => (user ? db.listFriends(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = useMemo(() => (user && query.trim() ? db.searchUsers(query, user.id) : []), [user, query, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user) return null;
  const friendIds = new Set(friends.map((f) => f.id));

  const write = (otherId: string) => {
    const id = db.openDirectChat(user.id, otherId);
    openChat(id);
  };

  const doAddFriend = (otherId: string, otherName: string, customName?: string) => {
    db.addFriend(user.id, otherId);
    if (customName && customName.trim()) db.setContactName(otherId, customName.trim());
    pushToast("success", "Заявка отправлена", customName?.trim() || otherName);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-5 pt-5 pb-3">
        <h2 className="font-display font-bold text-[21px] text-[var(--tx)]">Друзья</h2>
      </div>
      <div className="px-4 pb-3">
        <div className="relative">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={17} /></span>
          <input className="field pl-10" placeholder="Найти людей по имени или логину" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-2.5 pb-4">
        <AnimatePresence>
          {query.trim() ? (
            <motion.div key="search" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-1">
              <div className="px-3 pt-1 pb-2 text-[11.5px] font-extrabold tracking-wide text-[var(--tx-faint)]">РЕЗУЛЬТАТЫ ПОИСКА</div>
              {people.length === 0 ? (
                <p className="text-[13.5px] text-[var(--tx-dim)] text-center py-8">Никого не нашли по запросу «{query}»</p>
              ) : (
                people.map((p) => {
                  const added = friendIds.has(p.id);
                  const mutual = added && db.isFriend(p.id, user.id);
                  const cname = db.getContactName(p.id);
                  /* скрывший время входа не отображается «в сети» */
                  const online = presence[p.id] !== undefined && !db.getSettings(p.id).prefs.hideLastSeen;
                  return (
                    <div key={p.id} className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[rgba(255,255,255,0.06)] transition-colors">
                      <button onClick={() => openUserProfile(p.id)} className="cursor-pointer shrink-0">
                        <Avatar name={cname ?? p.name} avatar={p.avatar} size={44} online={online} />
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
              {friends.length === 0 ? (
                <EmptyState icon={<IconUsers size={34} />} title="Пока нет друзей"
                  text="Найдите человека через поиск сверху — добавьте в друзья, и его истории с пометкой «для друзей» станут видны вам." />
              ) : (
                <div className="space-y-1">
                  {friends.map((f, i) => {
                    /* скрывший время входа не отображается «в сети» */
                    const online = presence[f.id] !== undefined && !db.getSettings(f.id).prefs.hideLastSeen;
                    const cname = db.getContactName(f.id);
                    return (
                      <motion.div key={f.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: Math.min(i * 0.04, 0.3), duration: 0.3, ease: "easeOut" }}
                        className="w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-[rgba(255,255,255,0.06)] transition-colors group">
                        <button onClick={() => openUserProfile(f.id)} className="cursor-pointer shrink-0">
                          <Avatar name={cname ?? f.name} avatar={f.avatar} size={46} online={online} />
                        </button>
                        <button onClick={() => openUserProfile(f.id)} className="flex-1 min-w-0 text-left cursor-pointer">
                          <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{cname ?? f.name}</span>
                          <span className={`block text-[12.5px] truncate ${online ? "text-[var(--acc)] font-semibold" : "text-[var(--tx-faint)]"}`}>
                            {online ? "в сети" : (cname && cname !== f.name ? `${f.name} · @${f.username}` : f.status || `@${f.username}`)}
                          </span>
                        </button>
                        <button onClick={() => setRenameFor({ id: f.id, name: cname ?? f.name })} title="Переименовать"
                          className="p-2 rounded-xl text-[var(--tx-faint)] opacity-0 group-hover:opacity-100 max-md:opacity-100 hover:text-[var(--acc)] hover:bg-[rgba(255,255,255,0.07)] transition-all cursor-pointer">
                          <IconEdit size={16} />
                        </button>
                        <button onClick={() => write(f.id)} title="Написать"
                          className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[rgba(255,255,255,0.07)] transition-colors cursor-pointer">
                          <IconChats size={18} />
                        </button>
                        <button onClick={() => setRemoveFor({ id: f.id, name: cname ?? f.name })} title="Удалить из друзей"
                          className="p-2 rounded-xl text-[var(--tx-faint)] opacity-0 group-hover:opacity-100 max-md:opacity-100 hover:text-[#ff8aa5] hover:bg-[rgba(255,255,255,0.07)] transition-all cursor-pointer">
                          <IconTrash size={17} />
                        </button>
                      </motion.div>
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
  if (!open) return null;
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 z-[75] flex items-center justify-center p-6"
      style={{ background: "rgba(2,6,12,0.65)", backdropFilter: "blur(10px)" }} onClick={onCancel}>
      <motion.div initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.94, opacity: 0 }}
        transition={{ type: "spring", stiffness: 360, damping: 30 }}
        className="glass-deep rounded-[26px] p-6 w-full max-w-[380px]" onClick={(e) => e.stopPropagation()}>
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
  );
}
