import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { formatBytes, formatDayLabel, formatLastSeen, formatTime } from "../lib/utils";
import { StoryViewer } from "./Stories";
import * as net from "../lib/net";
import { Avatar, GlassButton, IconBan, IconBookmark, IconChats, IconClose, IconEdit, IconFileText, IconImage, IconPhone, IconShield, IconUsers, IconVideo, IconWarning, MODAL_BACKDROP, Spinner } from "./ui";
import { ReportModal } from "./ReportModal";

type PTab = "media" | "files" | "stories";

/** Профиль другого пользователя: данные, медиа из общего чата, файлы и истории. */
export default function UserProfileScreen({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { user, tick, presence, lastSeen, openChat, setTab, pushToast } = useApp();
  const [ptab, setPtab] = useState<PTab>("media");
  const [viewerOpen, setViewerOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; kind: string } | null>(null);
  const [viewerStoryId, setViewerStoryId] = useState<string | null>(null);
  const [imgLoading, setImgLoading] = useState(true);
  const [calling, setCalling] = useState(false); // состояние вызова
  const [reportOpen, setReportOpen] = useState(false);

  const person = useMemo(() => db.getUser(userId), [userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const personSettings = useMemo(() => db.getSettings(userId), [userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const isFriend = useMemo(() => (user ? db.isFriend(user.id, userId) : false), [user, userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const mutual = useMemo(() => (user ? db.isFriend(userId, user.id) : false), [user, userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const isBlockedByMe = useMemo(() => (user ? db.isBlocked(user.id, userId) : false), [user, userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const sharedChatId = useMemo(() => {
    if (!user) return null;
    const chats = db.listChats(user.id);
    const direct = chats.find((c) => c.type === "direct" && c.other?.id === userId);
    return direct ? direct.id : null;
  }, [user, userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const media = useMemo(() => (sharedChatId ? db.chatMedia(sharedChatId).filter((m) => m.kind !== "file") : []), [sharedChatId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const files = useMemo(() => (sharedChatId ? db.chatMedia(sharedChatId).filter((m) => m.kind === "file") : []), [sharedChatId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const stories = useMemo(() => (user ? db.userProfileStories(userId, user.id) : []), [user, userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user || !person) return null;
  /* «Скрыл(а) время входа» — онлайн не показываем даже при устаревшей записи presence */
  const online = userId === user.id || (presence[userId] !== undefined && !personSettings.prefs.hideLastSeen);
  const seenTs = Math.max(person.last_seen ?? 0, lastSeen[userId] ?? 0);
  const subtitle = online
    ? "в сети"
    : personSettings.prefs.hideLastSeen
      ? "был(а) недавно"
      : seenTs > 0
        ? `был(а) ${formatLastSeen(seenTs)}`
        : "не в сети";

  const writeMessage = () => {
    const id = db.openDirectChat(user.id, userId);
    onClose();
    setTab("chats");
    openChat(id);
  };
  const toggleFriend = () => {
    if (isFriend) { db.removeFriend(user.id, userId); pushToast("info", "Удалено из друзей", person.name); }
    else { db.addFriend(user.id, userId); pushToast("success", mutual ? "Добавлено в друзья" : "Заявка отправлена", person.name); }
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      className="fixed inset-0 z-[70] flex items-stretch justify-end"
      style={MODAL_BACKDROP} onClick={onClose}>
      <motion.div initial={{ x: "6%", opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: "5%", opacity: 0, pointerEvents: "none" }}
        transition={{ type: "spring", stiffness: 340, damping: 34 }} onClick={(e) => e.stopPropagation()}
        className="glass-deep h-full w-full sm:w-[430px] sm:rounded-l-[28px] flex flex-col overflow-hidden">
        {/* шапка профиля */}
        <div className="relative shrink-0 overflow-hidden">
          {person.avatar ? (
            <img src={person.avatar} alt="" onLoad={() => setImgLoading(false)}
              className="absolute inset-0 w-full h-full object-cover"
              style={{ filter: "blur(42px) saturate(140%)", transform: "scale(1.35)", opacity: 0.5 }} />
          ) : (
            <div className="absolute inset-0" style={{ background: "linear-gradient(135deg, color-mix(in srgb, var(--acc) 30%, transparent), color-mix(in srgb, var(--acc-2) 22%, transparent))" }} />
          )}
          {person.avatar && imgLoading && <div className="absolute inset-0" />}
          <div className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(4,10,19,0.15), rgba(4,10,19,0.72))" }} />
          <div className="relative px-5 pt-4 pb-5">
            <div className="flex items-center justify-between">
              <button onClick={onClose} aria-label="Закрыть" className="glass-soft rounded-xl p-2 text-[var(--tx)] hover:border-[var(--g-border-hi)] transition-colors cursor-pointer">
                <IconClose size={18} />
              </button>
              <span className="text-[11px] font-extrabold tracking-[0.14em] text-[rgba(255,255,255,0.55)]">ПРОФИЛЬ</span>
              <span className="w-[34px]" />
            </div>
            <div className="mt-5 flex flex-col items-center text-center">
              <motion.div initial={{ scale: 0.85, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 300, damping: 22 }}>
                <Avatar name={person.name} avatar={person.avatar} size={92} online={online} />
              </motion.div>
              <h2 className="font-display font-bold text-[21px] text-white mt-3 leading-tight [overflow-wrap:anywhere]">{db.displayName(person)}</h2>
              {db.getContactName(person.id) && db.getContactName(person.id) !== person.name && (
                <div className="text-[11px] text-[rgba(255,255,255,0.45)] mt-0.5">{person.name}</div>
              )}
              <div className="text-[13px] font-semibold text-[rgba(126,240,212,0.95)]">@{person.username}</div>
              <div className={`text-[12.5px] mt-1 font-medium ${online ? "text-[#3ddc97]" : "text-[rgba(255,255,255,0.55)]"}`}>{subtitle}</div>
              {person.status && (
                <div className="glass-soft rounded-full px-3.5 py-1.5 mt-3 text-[13px] text-[rgba(255,255,255,0.85)] max-w-[320px] [overflow-wrap:anywhere]">{person.status}</div>
              )}
              <div className="flex gap-2 mt-4 w-full max-w-[320px]">
                <GlassButton variant="primary" size="md" className="flex-1" onClick={writeMessage}>
                  <IconChats size={16} /> Написать
                </GlassButton>
                <GlassButton variant="soft" size="md" className="flex-1" onClick={toggleFriend}>
                  <span className={isFriend ? "text-[var(--acc)]" : ""}>{isFriend ? <IconUsers size={16} /> : <IconUsers size={16} />}</span>
                  {isFriend ? (mutual ? "В друзьях" : "Заявка отправлена") : "В друзья"}
                </GlassButton>
              </div>
              {isFriend && (
                <div className="flex gap-2 mt-2 w-full max-w-[320px]">
                  {/* аудиозвонок */}
                  <GlassButton 
                    variant="ghost" 
                    size="sm" 
                    className="flex-1" 
                    disabled={calling}
                    onClick={() => {
                      if (!user || calling) return;
                      setCalling(true);
                      import("../lib/calls").then((calls) => {
                        void calls.startAudioCall(user.id, userId).catch((e) => {
                          pushToast("error", "Не удалось начать звонок", e instanceof Error ? e.message : undefined);
                        }).finally(() => {
                          setTimeout(() => setCalling(false), 2000);
                        });
                      }).catch(() => {
                        setCalling(false);
                        pushToast("error", "Не удалось начать звонок", "Проверьте соединение");
                      });
                    }}
                  >
                    <IconPhone size={14} /> {calling ? "Вызов…" : "Аудиозвонок"}
                  </GlassButton>
                  {/* видеозвонок */}
                  <GlassButton 
                    variant="ghost" 
                    size="sm" 
                    className="flex-1" 
                    disabled={calling}
                    onClick={() => {
                      if (!user || calling) return;
                      setCalling(true);
                      import("../lib/calls").then((calls) => {
                        void calls.startCall(user.id, userId).catch((e) => {
                          pushToast("error", "Не удалось начать видеозвонок", e instanceof Error ? e.message : undefined);
                        }).finally(() => {
                          setTimeout(() => setCalling(false), 2000);
                        });
                      }).catch(() => {
                        setCalling(false);
                        pushToast("error", "Не удалось начать видеозвонок", "Проверьте соединение");
                      });
                    }}
                  >
                    <IconVideo size={14} /> {calling ? "Вызов…" : "Видеозвонок"}
                  </GlassButton>
                </div>
              )}
              <button
                onClick={() => {
                  const newName = window.prompt("Контактное имя (пусто — сбросить):", db.getContactName(person.id) ?? person.name);
                  if (newName !== null) {
                    db.setContactName(person.id, newName.trim() || null);
                    pushToast("success", newName.trim() ? "Контактное имя обновлено" : "Контактное имя сброшено");
                  }
                }}
                className="mt-2 text-[12px] font-bold text-[var(--acc)] hover:underline cursor-pointer">
                <IconEdit size={13} /> {db.getContactName(person.id) ? "Переименовать" : "Задать контактное имя"}
              </button>
              {user && user.id !== person.id && (
                <button
                  onClick={() => setReportOpen(true)}
                  className="mt-2 text-[12px] font-bold text-[#ff9f43] hover:underline cursor-pointer">
                  <IconWarning size={13} /> Пожаловаться на пользователя
                </button>
              )}
              {user && user.id !== person.id && (
                <div className="flex gap-4 mt-1">
                  <button
                    onClick={async () => {
                      try {
                        if (isBlockedByMe) {
                          await net.apiUnblockUser(person.id);
                          db.unblockUser(user.id, person.id);
                          pushToast("success", "Пользователь разблокирован");
                        } else {
                          await net.apiBlockUser(person.id);
                          db.blockUser(user.id, person.id);
                          pushToast("success", "Пользователь заблокирован");
                        }
                      } catch (e) {
                        pushToast("error", "Не удалось выполнить действие", e instanceof Error ? e.message : undefined);
                      }
                    }}
                    className="text-[12px] font-bold text-[#ff8aa5] hover:underline cursor-pointer">
                    <IconBan size={13} /> {isBlockedByMe ? "Разблокировать" : "Заблокировать"}
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        await net.apiCreateSecretChat({ id: crypto.randomUUID(), peer_id: person.id, state: "active", ttl: 3600 });
                        /* Реальная механика: личному чату выставляем автоудаление через час */
                        const cid = db.openDirectChat(user.id, person.id);
                        db.updateChatMeta(cid, { autoDeleteTimer: 3600 });
                        pushToast("success", "Чат с автоудалением создан", "Сообщения будут удаляться через час. Список — Настройки → Управление → Чаты с автоудалением");
                      } catch (e) {
                        pushToast("error", "Не удалось создать чат с автоудалением", e instanceof Error ? e.message : undefined);
                      }
                    }}
                    className="text-[12px] font-bold text-[var(--acc)] hover:underline cursor-pointer">
                    <IconShield size={13} /> Чат с автоудалением
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* вкладки */}
        <div className="px-5 pt-3 shrink-0">
          <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-3 gap-1.5">
            {([["media", `Медиа · ${media.length}`], ["files", `Файлы · ${files.length}`], ["stories", `Истории · ${stories.length}`]] as const).map(([t, label]) => (
              <button key={t} onClick={() => setPtab(t)}
                className={`relative rounded-xl py-2 text-[12px] font-bold transition-colors cursor-pointer ${ptab === t ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                {ptab === t && <motion.span layoutId="uprofile-tab" className="absolute inset-0 rounded-xl" style={{ background: "var(--acc-grad)" }} transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
                <span className="relative z-10">{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* контент */}
        <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-5 py-4">
          <AnimatePresence mode="wait" initial={false}>
            {ptab === "media" && (
              <motion.div key="media" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
                {media.length === 0 ? (
                  <EmptyTab icon={<IconImage size={26} />} title="Общих медиа пока нет"
                    text={sharedChatId ? "Фото и видеосообщения из вашего чата появятся здесь." : "Начните переписку — медиа из чата появятся здесь."} />
                ) : (
                  <div className="grid grid-cols-3 gap-1.5">
                    {media.map((m) => (
                      <motion.button key={m.id} whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.96 }}
                        onClick={() => { const s = db.attachmentUrl(m); if (s) setLightbox({ src: s, kind: m.kind }); }}
                        className="relative aspect-square rounded-xl overflow-hidden border border-[var(--g-border)] cursor-pointer">
                        {m.kind === "video" ? (
                          <>
                            {db.parseExtra(m).poster
                              ? <img src={db.parseExtra(m).poster ?? ""} alt="" className="w-full h-full object-cover" loading="lazy" />
                              : <div className="w-full h-full bg-[rgba(30,50,74,0.6)]" />}
                            <span className="absolute inset-0 flex items-center justify-center">
                              <span className="w-9 h-9 rounded-full flex items-center justify-center text-white" style={{ background: "rgba(4,10,19,0.55)", border: "1px solid rgba(255,255,255,0.3)" }}>
                                <IconVideo size={17} />
                              </span>
                            </span>
                          </>
                        ) : (
                          <img src={db.attachmentUrl(m) ?? ""} alt={m.text || "Фото"} loading="lazy" className="w-full h-full object-cover" />
                        )}
                      </motion.button>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
            {ptab === "files" && (
              <motion.div key="files" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
                {files.length === 0 ? (
                  <EmptyTab icon={<IconFileText size={26} />} title="Файлов пока нет" text="Документы и файлы из вашего чата появятся здесь." />
                ) : (
                  <div className="space-y-2">
                    {files.map((f) => (
                      <a key={f.id} href={db.attachmentUrl(f) ?? "#"} download={f.file_name ?? "file"}
                        className="glass-soft rounded-2xl px-3.5 py-3 flex items-center gap-3 hover:border-[var(--g-border-hi)] transition-colors cursor-pointer">
                        <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc-grad)" }}>
                          <IconFileText size={18} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-bold text-[13.5px] text-[var(--tx)] truncate">{f.file_name}</span>
                          <span className="block text-[11.5px] text-[var(--tx-faint)]">
                            {formatDayLabel(f.created_at)}, {formatTime(f.created_at)}
                            {(() => { const sz = Number(db.parseExtra(f).size) || (f.file_data ? Math.round(((f.file_data.length - f.file_data.indexOf(",") - 1) * 3) / 4) : 0); return sz > 0 ? ` · ${formatBytes(sz)}` : ""; })()}
                          </span>
                        </span>
                      </a>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
            {ptab === "stories" && (
              <motion.div key="stories" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
                {stories.length === 0 ? (
                  <EmptyTab icon={<IconImage size={26} />} title="Историй нет" text="У пользователя нет доступных вам историй." />
                ) : (
                  <div className="space-y-3">
                    <p className="text-[12px] text-[var(--tx-faint)] font-medium">Активные и сохранённые истории @{person.username}</p>
                    <div className="grid grid-cols-2 gap-2">
                      {stories.map((s) => {
                        const expired = s.created_at + s.duration_h * 3600000 <= Date.now();
                        return (
                          <motion.button key={s.id} whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }}
                            onClick={() => { setViewerStoryId(s.id); setViewerOpen(true); }}
                            className="relative aspect-[3/4] rounded-2xl overflow-hidden border border-[var(--g-border)] cursor-pointer text-left">
                            <img src={s.data} alt={s.caption ?? ""} loading="lazy" className="w-full h-full object-cover" />
                            <div className="absolute inset-x-0 bottom-0 p-2.5" style={{ background: "linear-gradient(transparent, rgba(2,6,12,0.8))" }}>
                              <div className="flex items-center gap-1.5">
                                {s.saved && <span className="text-[var(--acc)]"><IconBookmark size={13} sw={2.4} /></span>}
                                <span className="text-[11px] font-bold text-white">{formatDayLabel(s.created_at)}, {formatTime(s.created_at)}</span>
                              </div>
                              {s.caption && <div className="text-[11.5px] text-[rgba(255,255,255,0.8)] truncate mt-0.5">{s.caption}</div>}
                            </div>
                            {expired && (
                              <span className="absolute top-2 left-2 rounded-full px-2 py-0.5 text-[10px] font-extrabold text-white"
                                style={{ background: "rgba(4,10,19,0.6)", backdropFilter: "blur(6px)", border: "1px solid rgba(255,255,255,0.25)" }}>
                                В профиле
                              </span>
                            )}
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>

      <AnimatePresence>{viewerOpen && <StoryViewer userId={userId} onClose={() => setViewerOpen(false)} initialStoryId={viewerStoryId} />}</AnimatePresence>
      <ReportModal
        open={reportOpen}
        targetType="user"
        targetId={person.id}
        targetLabel={`пользователя ${person.name}`}
        onClose={() => setReportOpen(false)}
      />
      <AnimatePresence>
        {lightbox && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] flex items-center justify-center p-6 cursor-zoom-out"
            style={MODAL_BACKDROP} onClick={() => setLightbox(null)}>
            <motion.div initial={{ scale: 0.88, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.92, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 26 }} className="max-w-full max-h-full">
              {lightbox.kind === "video" ? (
                <video src={lightbox.src} controls autoPlay playsInline className="max-w-full max-h-[85dvh] rounded-2xl shadow-2xl" />
              ) : (
                <img src={lightbox.src} alt="" className="max-w-full max-h-[85dvh] rounded-2xl shadow-2xl" />
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function EmptyTab({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center text-center py-12 gap-3">
      <div className="glass rounded-3xl p-5 text-[var(--acc)]">{icon}</div>
      <div className="font-display font-semibold text-[15px] text-[var(--tx)]">{title}</div>
      {text && <div className="text-[13px] text-[var(--tx-dim)] max-w-[260px] leading-relaxed">{text}</div>}
    </div>
  );
}
