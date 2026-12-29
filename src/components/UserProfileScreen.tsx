import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { formatBytes, formatDayLabel, formatLastSeen, formatTime } from "../lib/utils";
import { formatBirthDate, isBirthdayToday } from "../lib/birthDate";
import { PhotoLightbox } from "./PhotoLightbox";
import { AvatarHistoryStrip, PinnedChannelCard } from "./ProfileExtras";
import BirthdayCelebration from "./BirthdayEffects";
import { StoryViewer } from "./Stories";
import ProfileMusic, { PinnedMusicPill } from "./ProfileMusic";
import * as net from "../lib/net";
import { Avatar, GlassButton, IconBan, IconChats, IconClose, IconEdit, IconFileText, IconImage, IconPhone, IconShield, IconUsers, IconVideo, IconWarning, MODAL_BACKDROP, useEscapeClose } from "./ui";
import { ReportModal } from "./ReportModal";

import { translate as __t } from "../lib/i18n";

type PTab = "media" | "files" | "stories";

function fileBadge(name?: string | null): { label: string; color: string } {
  const ext = String(name || "").split(".").pop()?.toLowerCase() || "";
  if (ext === "pdf") return { label: "PDF", color: "#D64550" };
  if (["doc", "docx", "rtf", "odt"].includes(ext)) return { label: ext.slice(0, 3).toUpperCase(), color: "#2F74C0" };
  if (["xls", "xlsx", "csv", "ods"].includes(ext)) return { label: ext.slice(0, 3).toUpperCase(), color: "#2B9A66" };
  if (["ppt", "pptx", "odp"].includes(ext)) return { label: ext.slice(0, 3).toUpperCase(), color: "#D1603D" };
  if (["zip", "rar", "7z", "tar", "gz"].includes(ext)) return { label: "ZIP", color: "#B07A2A" };
  if (["png", "jpg", "jpeg", "webp", "gif", "heic"].includes(ext)) return { label: "IMG", color: "#7C5CD6" };
  if (["mp3", "wav", "ogg", "opus", "m4a"].includes(ext)) return { label: "AUD", color: "#B05A8E" };
  if (["mp4", "mov", "webm", "mkv"].includes(ext)) return { label: "VID", color: "#4E7FB8" };
  return { label: (ext ? ext.slice(0, 3) : "FILE").toUpperCase(), color: "#4F7C8A" };
}

/** Профиль другого пользователя: шапка как в Telegram, экшен-плитки, инфо-карточка и вкладки. */
export default function UserProfileScreen({ userId, onClose }: { userId: string; onClose: () => void }) {
  const { user, tick, presence, lastSeen, openChat, setTab, pushToast } = useApp();
  const [ptab, setPtab] = useState<PTab>("media");
  const [viewerOpen, setViewerOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; kind: string } | null>(null);
  useEscapeClose(!!lightbox, () => setLightbox(null));
  const [viewerStoryId, setViewerStoryId] = useState<string | null>(null);
  const [calling, setCalling] = useState(false);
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
  const localStories = useMemo(() => (user ? db.userProfileStories(userId, user.id) : []), [user, userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [profileStories, setProfileStories] = useState<db.StoryRow[] | null>(null);
  const [storiesReload, setStoriesReload] = useState(0);
  const serverStories = net.isServer();
  useEffect(() => {
    if (!user || !serverStories) { setProfileStories(null); return; }
    let alive = true;
    setProfileStories(null);
    net.apiProfileStories(userId)
      .then((rows) => { if (alive) setProfileStories(rows); })
      .catch(() => { if (alive) setProfileStories([]); });
    return () => { alive = false; };
  }, [userId, user?.id, serverStories, storiesReload]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user || !person) return null;
  /* На сервере список строго с сервера (пока грузится — пусто, чтобы не мелькали скрытые истории из кэша). */
  const stories: db.StoryRow[] = serverStories ? (profileStories ?? []) : localStories;
  const birthMode = (person.birth_date_display as "full" | "dayMonth" | "age" | "hidden") ?? "full";
  const birthText = person.birth_date ? formatBirthDate(person.birth_date, birthMode) : null;
  /* «Скрыл(а) время входа» — онлайн не показываем даже при устаревшей записи presence */
  const online = userId === user.id || (presence[userId] !== undefined && !personSettings.prefs.hideLastSeen);
  const seenTs = Math.max(person.last_seen ?? 0, lastSeen[userId] ?? 0);
  const subtitle = online
    ? __t("в сети")
    : personSettings.prefs.hideLastSeen
      ? __t("был(а) недавно")
      : seenTs > 0
        ? __t("был(а) {0}", { 0: formatLastSeen(seenTs) })
        : __t("не в сети");
  const canCall = isFriend || !!sharedChatId;
  const contactName = db.getContactName(person.id);

  const writeMessage = () => {
    const id = db.openDirectChat(user.id, userId);
    openChat(id);
  };
  const toggleFriend = () => {
    if (isFriend) { db.removeFriend(user.id, userId); pushToast("info", __t("Удалено из друзей"), person.name); }
    else { db.addFriend(user.id, userId); pushToast("success", mutual ? __t("Добавлено в друзья") : __t("Заявка отправлена"), person.name); }
  };
  const startAudio = () => {
    if (!user || calling) return;
    setCalling(true);
    import("../lib/calls").then((calls) => {
      void calls.startAudioCall(user.id, userId).catch((e) => {
        pushToast("error", __t("Не удалось начать звонок"), e instanceof Error ? e.message : undefined);
      }).finally(() => setTimeout(() => setCalling(false), 1000));
    }).catch(() => { setCalling(false); pushToast("error", __t("Не удалось начать звонок"), __t("Проверьте соединение")); });
  };
  const startVideo = () => {
    if (!user || calling) return;
    setCalling(true);
    import("../lib/calls").then((calls) => {
      void calls.startCall(user.id, userId).catch((e) => {
        pushToast("error", __t("Не удалось начать видеозвонок"), e instanceof Error ? e.message : undefined);
      }).finally(() => setTimeout(() => setCalling(false), 1000));
    }).catch(() => { setCalling(false); pushToast("error", __t("Не удалось начать видеозвонок"), __t("Проверьте соединение")); });
  };
  const renameContact = () => {
    const newName = window.prompt(__t("Контактное имя (пусто — сбросить):"), contactName ?? person.name);
    if (newName !== null) {
      db.setContactName(person.id, newName.trim() || null);
      pushToast("success", newName.trim() ? __t("Контактное имя обновлено") : __t("Контактное имя сброшено"));
    }
  };
  const toggleBlock = async () => {
    try {
      if (isBlockedByMe) {
        await net.apiUnblockUser(person.id);
        db.unblockUser(user.id, person.id);
        pushToast("success", __t("Пользователь разблокирован"));
      } else {
        await net.apiBlockUser(person.id);
        db.blockUser(user.id, person.id);
        pushToast("success", __t("Пользователь заблокирован"));
      }
    } catch (e) {
      pushToast("error", __t("Не удалось выполнить действие"), e instanceof Error ? e.message : undefined);
    }
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 z-[70] flex items-stretch justify-end"
      style={MODAL_BACKDROP} onClick={onClose}>
      <motion.div initial={{ opacity: 0, x: 34 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 26, pointerEvents: "none" }}
        transition={{ duration: 0.46, ease: [0.16, 1, 0.3, 1] }} onClick={(e) => e.stopPropagation()}
        className="glass-panel h-full w-full sm:w-[430px] sm:rounded-l-[28px] flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0 overflow-y-auto scroll-slim">
          {/* Верхняя панель */}
          <div className="sticky top-0 z-20 flex items-center justify-between gap-2 px-4 pt-[calc(10px+env(safe-area-inset-top))] pb-2 bg-[var(--bg-1)]/70">
            <button onClick={onClose} aria-label={__t("Закрыть")} className="glass-soft rounded-full p-2.5 text-[var(--tx)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
              <IconClose size={18} />
            </button>
            <span className="text-[13px] font-bold text-[var(--tx-dim)]">{__t("Профиль")}</span>
            <span className="w-[38px]" />
          </div>

          {/* Шапка: обложка, крупный аватар, имя/статус, экшен-плитки (как в Telegram) */}
          <div className="profile-cover h-24" aria-hidden="true" />
          <div className="px-5 pb-4 -mt-12 flex flex-col items-center text-center">
            <span className="block rounded-full p-1 bg-[var(--bg-1)]">
              <Avatar name={contactName ?? person.name} avatar={person.avatar} video={person.video_avatar} size={96} online={online} />
            </span>
            <h2 className="font-display font-bold text-[22px] text-[var(--tx)] mt-3 leading-tight [overflow-wrap:anywhere]">{db.displayName(person)}</h2>
            {contactName && contactName !== person.name && (
              <div className="text-[11.5px] text-[var(--tx-faint)] mt-0.5 [overflow-wrap:anywhere]">{`${__t("Имя в MAXandra:")} `}{person.name}</div>
            )}
            <div className={`text-[12.5px] mt-1 font-semibold ${online ? "text-[var(--success)]" : "text-[var(--tx-faint)]"}`}>{subtitle}</div>
            {person.status && (
              <div className="glass-soft rounded-full px-3.5 py-1.5 mt-2.5 text-[12.5px] text-[var(--tx)] max-w-[320px] [overflow-wrap:anywhere]">{person.status}</div>
            )}

            <div className="grid grid-cols-4 gap-2 w-full mt-4">
              <button type="button" onClick={writeMessage}
                className="rounded-2xl px-1.5 py-3 flex flex-col items-center gap-1.5 bg-[var(--acc)] text-[var(--acc-ink)] control-motion cursor-pointer">
                <IconChats size={20} />
                <span className="text-[11px] font-bold">{__t("Написать")}</span>
              </button>
              <button type="button" onClick={toggleFriend}
                className={`glass-soft rounded-2xl px-1.5 py-3 flex flex-col items-center gap-1.5 control-motion cursor-pointer ${isFriend ? "text-[var(--acc)]" : "text-[var(--tx)]"} hover:border-[var(--g-border-hi)]`}>
                <IconUsers size={20} />
                <span className="text-[11px] font-bold">{isFriend ? (mutual ? __t("В друзьях") : __t("Заявка")) : __t("В друзья")}</span>
              </button>
              <button type="button" onClick={startAudio} disabled={!canCall || calling}
                className="glass-soft rounded-2xl px-1.5 py-3 flex flex-col items-center gap-1.5 text-[var(--tx)] control-motion cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:border-[var(--g-border-hi)]">
                <IconPhone size={20} />
                <span className="text-[11px] font-bold">{__t("Звонок")}</span>
              </button>
              <button type="button" onClick={startVideo} disabled={!canCall || calling}
                className="glass-soft rounded-2xl px-1.5 py-3 flex flex-col items-center gap-1.5 text-[var(--tx)] control-motion cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:border-[var(--g-border-hi)]">
                <IconVideo size={20} />
                <span className="text-[11px] font-bold">{__t("Видео")}</span>
              </button>
            </div>
            <div className="w-full flex justify-center"><PinnedMusicPill userId={userId} /></div>
            <AvatarHistoryStrip userId={userId} own={false} onView={(src) => setLightbox({ src, kind: "image" })} />
          </div>

          {/* Закреплённый публичный канал (с учётом приватности) */}
          <div className="px-4 pb-3">
            <PinnedChannelCard userId={userId} refreshKey={tick} />
          </div>

          {/* Инфо-карточка */}
          <div className="px-4 pb-3">
            <div className="glass-soft rounded-2xl overflow-hidden">
              <div className="px-3.5 py-3 flex items-center gap-3 border-b border-[var(--g-border)]">
                <span className="min-w-0 flex-1 text-left">
                  <span className="block font-bold text-[14px] text-[var(--tx)] truncate">@{person.username}</span>
                  <span className="block text-[11.5px] text-[var(--tx-faint)]">{__t("Имя пользователя")}</span>
                </span>
              </div>
              {birthText && (
                <div className="px-3.5 py-3 flex items-center gap-3 border-b border-[var(--g-border)]">
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{birthText}</span>
                    <span className="block text-[11.5px] text-[var(--tx-faint)]">{__t("Дата рождения")}</span>
                  </span>
                </div>
              )}
              <div className="px-3.5 py-3 flex items-center gap-3">
                <span className="min-w-0 flex-1 text-left">
                  <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{person.status || __t("Статус не указан")}</span>
                  <span className="block text-[11.5px] text-[var(--tx-faint)]">{__t("О себе")}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Любимая музыка: любой пользователь может посмотреть и включить треки */}
          <div className="px-4 pb-3">
            <ProfileMusic userId={userId} />
          </div>

          {/* Вкладки-пилюли */}
          <div className="px-4 pb-2">
            <div className="glass-soft rounded-full p-1.5 flex gap-1.5 overflow-x-auto scroll-slim">
              {([["media", __t("Медиа · {0}", { 0: media.length })], ["files", __t("Файлы · {0}", { 0: files.length })], ["stories", __t("Истории · {0}", { 0: stories.length })]] as const).map(([t, label]) => (
                <button key={t} onClick={() => { setPtab(t); if (t === "stories") setStoriesReload((n) => n + 1); }}
                  className={`shrink-0 rounded-full px-3.5 py-2 text-[12px] font-bold control-motion cursor-pointer ${ptab === t ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                  <span className="relative z-10">{label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Контент */}
          <div className="px-4 py-3">
            {ptab === "media" && (
              <div>
                {media.length === 0 ? (
                  <EmptyTab icon={<IconImage size={26} />} title={__t("Общих медиа пока нет")}
                    text={sharedChatId ? __t("Фото и видеосообщения из вашего чата появятся здесь.") : __t("Начните переписку — медиа из чата появятся здесь.")} />
                ) : (
                  <div className="grid grid-cols-3 gap-1.5">
                    {media.map((m) => (
                      <button type="button" key={m.id}
                        onClick={() => { const s = db.attachmentUrl(m); if (s) setLightbox({ src: s, kind: m.kind }); }}
                        className="relative aspect-square rounded-xl overflow-hidden border border-[var(--g-border)] cursor-pointer">
                        {m.kind === "video" ? (
                          <>
                            {db.parseExtra(m).poster
                              ? <img src={db.parseExtra(m).poster ?? ""} alt="" className="w-full h-full object-cover" loading="lazy" />
                              : <div className="w-full h-full bg-[var(--bg-1)]" />}
                            <span className="absolute inset-0 flex items-center justify-center">
                              <span className="w-9 h-9 rounded-full flex items-center justify-center text-white" style={{ background: "rgba(4,10,19,0.55)", border: "1px solid rgba(255,255,255,0.3)" }}>
                                <IconVideo size={17} />
                              </span>
                            </span>
                          </>
                        ) : (
                          <img src={db.attachmentUrl(m) ?? ""} alt={m.text || __t("Фото")} loading="lazy" className="w-full h-full object-cover" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {ptab === "files" && (
              <div>
                {files.length === 0 ? (
                  <EmptyTab icon={<IconFileText size={26} />} title={__t("Файлов пока нет")} text={__t("Документы и файлы из вашего чата появятся здесь.")} />
                ) : (
                  <div className="space-y-1.5">
                    {files.map((f) => {
                      const badge = fileBadge(f.file_name);
                      return (
                        <a key={f.id} href={db.attachmentUrl(f) ?? "#"} download={f.file_name ?? "file"}
                          className="glass-soft rounded-xl px-3 py-2.5 flex items-center gap-3 hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
                          <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[10px] font-bold text-white shrink-0" style={{ background: badge.color }}>
                            {badge.label}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-bold text-[13.5px] text-[var(--tx)] truncate">{f.file_name}</span>
                            <span className="block text-[11.5px] text-[var(--tx-faint)] truncate">
                              {formatDayLabel(f.created_at)}, {formatTime(f.created_at)}
                              {(() => { const sz = Number(db.parseExtra(f).size) || (f.file_data ? Math.round(((f.file_data.length - f.file_data.indexOf(",") - 1) * 3) / 4) : 0); return sz > 0 ? ` · ${formatBytes(sz)}` : ""; })()}
                            </span>
                          </span>
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {ptab === "stories" && (
              <div>
                {stories.length === 0 ? (
                  <EmptyTab icon={<IconImage size={26} />} title={__t("Историй нет")} text={__t("Истории скрыты настройками профиля или пока отсутствуют")} />
                ) : (
                  <div className="space-y-3">
                    <p className="text-[12px] text-[var(--tx-faint)] font-medium">{__t("Активные и сохранённые истории @")}{person.username}</p>
                    <div className="grid grid-cols-2 gap-2">
                      {stories.map((s) => {
                        const expired = s.created_at + s.duration_h * 3600000 <= Date.now();
                        return (
                          <button type="button" key={s.id}
                            onClick={() => { setViewerStoryId(s.id); setViewerOpen(true); }}
                            className="relative aspect-[3/4] rounded-2xl overflow-hidden border border-[var(--g-border)] cursor-pointer text-left">
                            <img src={s.data} alt={s.caption ?? ""} loading="lazy" className="w-full h-full object-cover" />
                            <div className="absolute inset-x-0 bottom-0 p-2.5 bg-[rgba(2,6,12,0.72)]">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-bold text-white">{formatDayLabel(s.created_at)}, {formatTime(s.created_at)}</span>
                              </div>
                              {s.caption && <div className="text-[11.5px] text-[rgba(255,255,255,0.8)] truncate mt-0.5">{s.caption}</div>}
                            </div>
                            {expired && (
                              <span className="absolute top-2 left-2 rounded-full px-2 py-0.5 text-[10px] font-bold text-white bg-[rgba(4,10,19,0.72)] border border-[rgba(255,255,255,0.25)]">
                                {__t("В профиле")}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Действия (как пункты меню профиля в Telegram) */}
          <div className="px-4 pb-6 pt-1 space-y-1.5">
            <div className="glass-soft rounded-2xl overflow-hidden">
              <button type="button" onClick={renameContact} className="w-full flex items-center gap-3 px-3.5 py-3 text-left hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                <span className="text-[var(--acc)]"><IconEdit size={17} /></span>
                <span className="text-[13.5px] font-bold text-[var(--tx)]">{contactName ? __t("Переименовать контакт") : __t("Задать контактное имя")}</span>
              </button>
              {user.id !== person.id && (
                <button type="button" onClick={() => {
                  try {
                    const cid = db.materializeDirectChat(user.id, person.id);
                    db.updateChatMeta(cid, { autoDeleteTimer: 3600 });
                    pushToast("success", __t("Чат с автоудалением создан"), __t("Сообщения будут удаляться через час. Список — Настройки → Управление → Чаты с автоудалением"));
                  } catch (e) {
                    pushToast("error", __t("Не удалось создать чат с автоудалением"), e instanceof Error ? e.message : undefined);
                  }
                }} className="w-full flex items-center gap-3 px-3.5 py-3 text-left hover:bg-[var(--g-hover)] control-motion cursor-pointer border-t border-[var(--g-border)]">
                  <span className="text-[var(--acc)]"><IconShield size={17} /></span>
                  <span className="text-[13.5px] font-bold text-[var(--tx)]">{__t("Чат с автоудалением")}</span>
                </button>
              )}
              {user.id !== person.id && (
                <button type="button" onClick={() => void toggleBlock()} className="w-full flex items-center gap-3 px-3.5 py-3 text-left hover:bg-[var(--g-hover)] control-motion cursor-pointer border-t border-[var(--g-border)]">
                  <span className="text-[var(--danger)]"><IconBan size={17} /></span>
                  <span className="text-[13.5px] font-bold text-[var(--danger)]">{isBlockedByMe ? __t("Разблокировать") : __t("Заблокировать")}</span>
                </button>
              )}
              {user.id !== person.id && (
                <button type="button" onClick={() => setReportOpen(true)} className="w-full flex items-center gap-3 px-3.5 py-3 text-left hover:bg-[var(--g-hover)] control-motion cursor-pointer border-t border-[var(--g-border)]">
                  <span className="text-[var(--warning)]"><IconWarning size={17} /></span>
                  <span className="text-[13.5px] font-bold text-[var(--tx)]">{__t("Пожаловаться на пользователя")}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </motion.div>

      <BirthdayCelebration active={birthMode !== "age" && birthMode !== "hidden" && isBirthdayToday(person.birth_date)} userId={userId} />
      <AnimatePresence>{viewerOpen && <StoryViewer userId={userId} onClose={() => { setViewerOpen(false); setViewerStoryId(null); }} initialStoryId={viewerStoryId} storiesOverride={stories} />}</AnimatePresence>
      <ReportModal
        open={reportOpen}
        targetType="user"
        targetId={person.id}
        targetLabel={__t("пользователя {0}", { 0: person.name })}
        onClose={() => setReportOpen(false)}
      />
      {lightbox && lightbox.kind !== "video" && (
        <PhotoLightbox src={lightbox.src} onClose={() => setLightbox(null)} />
      )}
      <AnimatePresence>
        {lightbox && lightbox.kind === "video" && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] flex items-center justify-center p-6 cursor-zoom-out"
            style={MODAL_BACKDROP} onClick={() => setLightbox(null)}>
            <motion.div initial={{ scale: 0.88, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.92, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 26 }} className="max-w-full max-h-full">
              <video src={lightbox.src} controls autoPlay playsInline className="max-w-full max-h-[85dvh] rounded-2xl" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function EmptyTab({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center text-center py-10 gap-3">
      <div className="glass rounded-3xl p-5 text-[var(--acc)]">{icon}</div>
      <div className="font-display font-semibold text-[15px] text-[var(--tx)]">{title}</div>
      {text && <div className="text-[13px] text-[var(--tx-dim)] max-w-[260px] leading-relaxed">{text}</div>}
    </div>
  );
}
