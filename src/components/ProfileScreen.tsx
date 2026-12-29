import { useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { useI18n } from "../lib/i18n";
import { formatBytes, formatDayLabel, formatTime, fileToDataURL } from "../lib/utils";
import { formatBirthDate, isBirthdayToday } from "../lib/birthDate";
import { useAppVersion } from "../lib/appVersion";
import { PhotoLightbox } from "./PhotoLightbox";
import { PhotoEditor } from "./PhotoEditor";
import BirthdayCelebration from "./BirthdayEffects";
import * as net from "../lib/net";
import { StoryPublisher, StoryViewer } from "./Stories";
import ProfileMusic, { PinnedMusicPill } from "./ProfileMusic";
import { AvatarHistoryStrip, PinnedChannelCard } from "./ProfileExtras";
import { LegalDocumentModal, termsOfServiceText, privacyPolicyText } from "./LegalDocuments";
import {
  Avatar, GlassButton, IconBookmark, IconCalendar, IconCamera, IconEdit, IconFileText, IconGear, IconImage, IconLogout, IconPhone, IconVideo, MODAL_BACKDROP, ModalPortal, Spinner, useEscapeClose,
} from "./ui";

import { translate as __t } from "../lib/i18n";

/* Цвет и подпись бейджа файла — как в списках «Файлы» у Telegram/мессенджеров. */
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

/** Страница профиля: карточка аккаунта, «Мой контент» и выход. Настройки мессенджера — на отдельной странице. */
export default function ProfileScreen() {
  const { user, saveProfile, logout, pushToast, tick, setTab } = useApp();
  const { t } = useI18n();
  const appVersion = useAppVersion();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(user?.name ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [status, setStatus] = useState(user?.status ?? "");
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [savingVideoAvatar, setSavingVideoAvatar] = useState(false);
  const [avatarEditorSrc, setAvatarEditorSrc] = useState<string | null>(null);
  const [avatarHistoryReload, setAvatarHistoryReload] = useState(0);
  const [pinnedReload, setPinnedReload] = useState(0);
  const [ctab, setCtab] = useState<"media" | "files" | "stories">("stories");
  const [viewerOpen, setViewerOpen] = useState(false);
  const [storyViewerId, setStoryViewerId] = useState<string | null>(null);
  const [storyPublishOpen, setStoryPublishOpen] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  useEscapeClose(!!lightbox, () => setLightbox(null));
  const [showTerms, setShowTerms] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const avatarRef = useRef<HTMLInputElement>(null);
  const videoAvatarRef = useRef<HTMLInputElement>(null);

  const media = useMemo(() => (user ? db.myMedia(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const files = useMemo(() => (user ? db.myFiles(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const stories = useMemo(() => (user ? db.userProfileStories(user.id, user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const meUser = useMemo(() => (user ? db.getUser(user.id) : null), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user) return null;
  const birthText = meUser?.birth_date ? formatBirthDate(meUser.birth_date, (meUser.birth_date_display as "full" | "dayMonth" | "age" | "hidden") ?? "full") : null;

  const pickAvatar = async (f: File | undefined) => {
    if (!f || !f.type.startsWith("image/")) { if (f) pushToast("error", __t("Это не изображение")); return; }
    try {
      /* Сначала открываем редактор: выбор части фото для круглой аватарки (1:1). */
      setAvatarEditorSrc(await fileToDataURL(f));
    } catch (e) { pushToast("error", __t("Ошибка"), e instanceof Error ? e.message : undefined); }
  };
  const applyAvatarEdit = async (res: { dataUrl: string; name: string; mime: string }) => {
    setAvatarEditorSrc(null);
    setSavingAvatar(true);
    try {
      await saveProfile({ avatar: res.dataUrl });
      setAvatarHistoryReload((n) => n + 1);
    } catch (e) { pushToast("error", __t("Ошибка"), e instanceof Error ? e.message : undefined); }
    finally { setSavingAvatar(false); }
  };
  const pickHistoryAvatar = async (avatar: string) => {
    setSavingAvatar(true);
    try {
      await saveProfile({ avatar });
      setAvatarHistoryReload((n) => n + 1);
      pushToast("success", __t("Аватар обновлён"));
    } catch (e) { pushToast("error", __t("Не удалось сменить аватар"), e instanceof Error ? e.message : undefined); }
    finally { setSavingAvatar(false); }
  };
  const pickVideoAvatar = async (f: File | undefined) => {
    if (!f) return;
    if (!/^video\/(mp4|webm)$/i.test(f.type)) { pushToast("error", __t("Нужен короткий видеофайл MP4 или WebM")); return; }
    if (f.size > 8 * 1024 * 1024) { pushToast("error", __t("Видеоаватар — до 8 МБ")); return; }
    setSavingVideoAvatar(true);
    try {
      const dataUrl = await fileToDataURL(f);
      const id = await net.uploadFile(f.name || "video-avatar.mp4", f.type, dataUrl);
      await saveProfile({ videoAvatar: id });
    } catch (e) {
      pushToast("error", __t("Не удалось загрузить видеоаватар"), e instanceof Error ? e.message : undefined);
    } finally { setSavingVideoAvatar(false); }
  };
  const applyEdit = async () => {
    try {
      await saveProfile({ name, username, status });
      setEditing(false);
    } catch (e) { pushToast("error", __t("Не получилось"), e instanceof Error ? e.message : undefined); }
  };
  const startEdit = () => {
    setName(user.name); setUsername(user.username); setStatus(user.status);
    setEditing((v) => !v);
  };

  return (
    <div className="h-full overflow-y-auto scroll-slim">
      <div className="max-w-[560px] mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* ===== Шапка профиля (как в Telegram: обложка, крупный аватар, экшен-плитки) ===== */}
        <section className="glass rounded-[var(--radius-panel)] overflow-hidden">
          <div className="profile-cover h-28 relative" aria-hidden="true" />
          <div className="px-5 pb-5 -mt-14 flex flex-col items-center text-center">
            <div className="relative">
              <span className="block rounded-full p-1 bg-[var(--bg-1)]">
                <Avatar name={user.name} avatar={user.avatar} video={user.video_avatar} size={104} />
              </span>
              <input ref={avatarRef} type="file" accept="image/*" hidden onChange={(e) => { void pickAvatar(e.target.files?.[0]); e.target.value = ""; }} />
              <button onClick={() => avatarRef.current?.click()} aria-label={t("Сменить фото")} title={t("Сменить фото")}
                className="absolute bottom-1 right-1 w-9 h-9 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer control-motion"
                style={{ background: "var(--acc)" }}>
                {savingAvatar ? <Spinner size={16} /> : <IconCamera size={17} sw={2} />}
              </button>
            </div>

            <h2 className="font-display font-bold text-[23px] text-[var(--tx)] mt-3 leading-tight [overflow-wrap:anywhere]">{user.name}</h2>
            <div className="text-[13.5px] text-[var(--acc)] font-semibold mt-0.5 [overflow-wrap:anywhere]">@{user.username}</div>
            <div className="text-[13.5px] text-[var(--tx-dim)] mt-1 min-h-[20px] [overflow-wrap:anywhere]">{user.status || __t("Статус не указан")}</div>
            {birthText && (
              <div className="inline-flex items-center gap-1.5 glass-soft rounded-full px-3.5 py-1.5 mt-2 text-[12px] font-semibold text-[var(--tx-dim)]">
                <span className="text-[var(--acc)] shrink-0"><IconCalendar size={14} /></span>
                <span>{`${__t("Дата рождения:")} `}{birthText}</span>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2 w-full mt-4">
              <button type="button" onClick={() => avatarRef.current?.click()}
                className="glass-soft rounded-2xl px-2 py-3 flex flex-col items-center gap-1.5 text-[var(--tx)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
                <IconCamera size={21} />
                <span className="text-[11.5px] font-bold">{t("Выбрать фото")}</span>
              </button>
              <button type="button" onClick={startEdit}
                className={`rounded-2xl px-2 py-3 flex flex-col items-center gap-1.5 control-motion cursor-pointer ${editing ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "glass-soft text-[var(--tx)] hover:border-[var(--g-border-hi)]"}`}>
                <IconEdit size={20} />
                <span className="text-[11.5px] font-bold">{editing ? __t("Отмена") : __t("Изменить")}</span>
              </button>
              <button type="button" onClick={() => setTab("settings")}
                className="glass-soft rounded-2xl px-2 py-3 flex flex-col items-center gap-1.5 text-[var(--tx)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
                <IconGear size={21} />
                <span className="text-[11.5px] font-bold">{t("Настройки")}</span>
              </button>
            </div>
            <div className="w-full flex justify-center"><PinnedMusicPill userId={user.id} /></div>
            <AvatarHistoryStrip userId={user.id} own refreshKey={avatarHistoryReload}
              onPick={(av) => void pickHistoryAvatar(av)} />

            <input ref={videoAvatarRef} type="file" accept="video/mp4,video/webm" hidden aria-label={__t("Загрузить видеоаватар")}
              onChange={(e) => { void pickVideoAvatar(e.target.files?.[0]); e.target.value = ""; }} />
            <div className="mt-2 w-full glass-soft rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center gap-2 text-left">
              <span className="text-[var(--acc)] shrink-0"><IconVideo size={18} /></span>
              <span className="min-w-[120px] flex-1">
                <span className="block text-[13px] font-bold text-[var(--tx)]">{t("Видеоаватар")}</span>
                <span className="block text-[11.5px] text-[var(--tx-faint)] leading-snug">{__t("Короткое видео вместо фото · MP4/WebM до 8 МБ")}</span>
              </span>
              <GlassButton variant="soft" size="sm" disabled={savingVideoAvatar}
                onClick={() => videoAvatarRef.current?.click()}>
                {savingVideoAvatar ? <Spinner size={14} /> : (user.video_avatar ? __t("Заменить") : __t("Загрузить"))}
              </GlassButton>
              {user.video_avatar && (
                <GlassButton variant="ghost" size="sm" onClick={() => { void saveProfile({ videoAvatar: null }).catch((e) => pushToast("error", __t("Не удалось убрать видеоаватар"), e instanceof Error ? e.message : undefined)); }}>{__t("Убрать")}</GlassButton>
              )}
            </div>

            {editing && (
              <div className="mt-4 w-full text-left space-y-3">
                <div>
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">{t("Имя")}</label>
                  <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">{t("Логин")}</label>
                  <input className="field" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={24} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">{t("О себе")}</label>
                  <input className="field" placeholder={__t("Пара слов о себе")} value={status} onChange={(e) => setStatus(e.target.value)} maxLength={70} />
                </div>
                <div className="flex gap-2 pt-1">
                  <GlassButton variant="soft" className="flex-1" onClick={() => { setEditing(false); setName(user.name); setUsername(user.username); setStatus(user.status); }}>{t("Отмена")}</GlassButton>
                  <GlassButton variant="primary" className="flex-1" onClick={() => void applyEdit()}>{t("Сохранить")}</GlassButton>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* ===== Закреплённый публичный канал ===== */}
        <PinnedChannelCard userId={user.id} refreshKey={pinnedReload} />

        {/* ===== Информация профиля (карточка-список как в Telegram) ===== */}
        <section className="glass rounded-[var(--radius-panel)] overflow-hidden">
          <div className="px-4 py-3.5 flex items-center gap-3 border-b border-[var(--g-border)]">
            <span className="glass-flat rounded-xl p-2.5 text-[var(--acc)] shrink-0"><IconPhone size={18} /></span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block text-[11.5px] font-bold text-[var(--tx-faint)]">{t("Телефон")}</span>
              <span className="block text-[14px] font-bold text-[var(--tx)] truncate">{user.phone || __t("Не указан")}</span>
            </span>
            <button type="button" onClick={() => setTab("settings")}
              className="text-[12px] font-bold text-[var(--acc)] hover:underline cursor-pointer shrink-0">{__t("Изменить")}</button>
          </div>
          <div className="px-4 py-3.5 flex items-center gap-3">
            <span className="glass-flat rounded-xl p-2.5 text-[var(--acc)] shrink-0"><IconEdit size={18} /></span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block text-[11.5px] font-bold text-[var(--tx-faint)]">{t("Имя пользователя")}</span>
              <span className="block text-[14px] font-bold text-[var(--tx)] truncate">@{user.username}</span>
            </span>
          </div>
        </section>

        {/* ===== Любимая музыка (закреплённый трек + список) ===== */}
        <ProfileMusic userId={user.id} own />

        {/* ===== Мой контент ===== */}
        <section className="glass rounded-[var(--radius-panel)] p-3">
          <div className="glass-soft rounded-full p-1.5 flex gap-1.5 overflow-x-auto scroll-slim">
            {([["stories", __t("Истории · {0}", { 0: stories.length })], ["media", __t("Медиа · {0}", { 0: media.length })], ["files", __t("Файлы · {0}", { 0: files.length })]] as const).map(([t, label]) => (
              <button key={t} onClick={() => setCtab(t)}
                className={`shrink-0 rounded-full px-3.5 py-2 text-[12px] font-bold control-motion cursor-pointer ${ctab === t ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                <span className="relative z-10">{label}</span>
              </button>
            ))}
          </div>
          <div className="p-2 pt-3">
            {ctab === "media" && (
              <div>
                {media.length === 0 ? <EmptyMini icon={<IconImage size={22} />} text={__t("Отправленные фото и видеокружки появятся здесь")} /> : (
                  <div className="grid grid-cols-3 gap-1.5">
                    {media.map((m) => (
                      <button key={m.id} onClick={() => setLightbox(db.attachmentUrl(m))}
                        className="relative aspect-square rounded-xl overflow-hidden border border-[var(--g-border)] cursor-pointer group">
                        {m.kind === "video" ? (
                          <>
                            {db.parseExtra(m).poster
                              ? <img src={db.parseExtra(m).poster ?? ""} alt="" className="w-full h-full object-cover" loading="lazy" />
                              : <div className="w-full h-full bg-[var(--bg-1)]" />}
                            <span className="absolute inset-0 flex items-center justify-center">
                              <span className="w-8 h-8 rounded-full flex items-center justify-center text-white" style={{ background: "rgba(4,10,19,0.55)", border: "1px solid rgba(255,255,255,0.3)" }}>
                                <IconVideo size={15} />
                              </span>
                            </span>
                          </>
                        ) : (
                          <img src={db.attachmentUrl(m) ?? ""} alt="" loading="lazy" className="w-full h-full object-cover" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {ctab === "files" && (
              <div>
                {files.length === 0 ? <EmptyMini icon={<IconFileText size={22} />} text={__t("Отправленные файлы появятся здесь")} /> : (
                  <div className="space-y-1.5">
                    {files.map((f) => {
                      const badge = fileBadge(f.file_name);
                      const bytes = Number(db.parseExtra(f).size) || (f.file_data ? Math.round(((f.file_data.length - f.file_data.indexOf(",") - 1) * 3) / 4) : 0);
                      return (
                        <a key={f.id} href={db.attachmentUrl(f) ?? "#"} download={f.file_name ?? "file"}
                          className="glass-soft rounded-xl px-3 py-2.5 flex items-center gap-3 hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
                          <span className="w-10 h-10 rounded-xl flex items-center justify-center text-[10px] font-bold text-white shrink-0" style={{ background: badge.color }}>
                            {badge.label}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-bold text-[13.5px] text-[var(--tx)] truncate">{f.file_name}</span>
                            <span className="block text-[11.5px] text-[var(--tx-faint)] truncate">
                              {formatDayLabel(f.created_at)}, {formatTime(f.created_at)}{bytes > 0 ? ` · ${formatBytes(bytes)}` : ""}
                            </span>
                          </span>
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {ctab === "stories" && (() => {
              const activeCount = stories.filter((st) => st.created_at + st.duration_h * 3600000 > Date.now()).length;
              const viewsTotal = stories.reduce((n, st) => n + db.storyViews(st.id).length, 0);
              const likesTotal = stories.reduce((n, st) => n + db.storyLikes(st.id).length, 0);
              return (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="min-w-0">
                      <div className="font-bold text-[14px] text-[var(--tx)]">{__t("Мои истории")}</div>
                      <div className="text-[11.5px] text-[var(--tx-faint)] mt-0.5">
                        {stories.length === 0 ? __t("Пока нет историй") : __t("Активных: ") + activeCount + __t(" · Просмотров: ") + viewsTotal + __t(" · Лайков: ") + likesTotal}
                      </div>
                    </div>
                    <GlassButton variant="primary" size="sm" className="shrink-0" onClick={() => setStoryPublishOpen(true)}>
                      <IconCamera size={15} /> {__t("Новая")}</GlassButton>
                  </div>
                  {stories.length === 0 ? (
                    <button onClick={() => setStoryPublishOpen(true)} className="story-add-btn w-full flex flex-col items-center justify-center gap-2 py-7 text-[var(--tx-dim)] hover:text-[var(--acc)] hover:border-[var(--acc)] control-motion cursor-pointer">
                      <IconCamera size={26} />
                      <span className="text-[13px] font-bold">{__t("Добавить первую историю")}</span>
                      <span className="text-[11px] text-[var(--tx-faint)]">{__t("Фото исчезнет через 24 или 48 часов")}</span>
                    </button>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {stories.map((st) => {
                        const active = st.created_at + st.duration_h * 3600000 > Date.now();
                        const vCount = db.storyViews(st.id).length;
                        const lCount = db.storyLikes(st.id).length;
                        return (
                          <button key={st.id} onClick={() => { setStoryViewerId(st.id); setViewerOpen(true); }}
                            className="story-card aspect-[3/4] text-left cursor-pointer control-motion">
                            <img src={st.data} alt="" loading="lazy" className="w-full h-full object-cover" />
                            <span className="story-card-shade" aria-hidden="true" />
                            <span className="absolute top-2 left-2 rounded-full px-2 py-0.5 text-[10px] font-bold"
                              style={active ? { background: "var(--acc)", color: "var(--acc-ink)" } : { background: "rgba(2,6,12,0.72)", color: "#fff" }}>
                              {active ? __t("Активна") : __t("Архив")}
                            </span>
                            {st.saved && (
                              <span className="absolute top-2 right-2 rounded-full p-1.5 text-white" style={{ background: "rgba(2,6,12,0.6)" }}>
                                <IconBookmark size={13} />
                              </span>
                            )}
                            <span className="absolute inset-x-2 bottom-2 flex flex-col gap-1">
                              <span className="text-[11px] font-bold text-white truncate">{formatDayLabel(st.created_at)}</span>
                              <span className="flex items-center gap-2 text-[11px] font-bold text-white/95">
                                <span>{`${__t("Просмотры:")} `}{vCount}</span>
                                <span>♥ {lCount}</span>
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </section>

        <div>
          <GlassButton variant="danger" size="lg" className="w-full" onClick={logout}>
            <IconLogout size={18} /> {t("Выйти из аккаунта")}
          </GlassButton>
          <div className="text-center text-[12px] text-[var(--tx-faint)] mt-4 pb-2 flex flex-col items-center gap-2">
            <button type="button" onClick={() => window.dispatchEvent(new Event("maxandra:check-update"))}
              className="inline-flex items-center gap-1.5 rounded-full glass-soft px-3 py-1 text-[11px] font-semibold text-[var(--tx-dim)] hover:text-[var(--acc)] cursor-pointer control-motion"
              title={`${__t("Установленная версия: {0}", { 0: appVersion })} · ${__t("Проверить обновления")}`}
              aria-label={`${__t("Проверить обновления")} (v${appVersion})`} data-app-version={appVersion}>
              MAXandra <span className="text-[var(--tx-faint)]">·</span> v{appVersion}
            </button>
            <div className="flex items-center gap-2 text-[11px]">
              <button onClick={() => setShowTerms(true)} className="text-[var(--acc)] hover:underline">{__t("Пользовательское соглашение")}</button>
              <span>·</span>
              <button onClick={() => setShowPrivacy(true)} className="text-[var(--acc)] hover:underline">{__t("Политика конфиденциальности")}</button>
            </div>
          </div>
        </div>
      </div>

      {viewerOpen && <StoryViewer userId={user.id} initialStoryId={storyViewerId} onClose={() => { setViewerOpen(false); setStoryViewerId(null); }} />}
      <AnimatePresence>{storyPublishOpen && <StoryPublisher onClose={() => setStoryPublishOpen(false)} />}</AnimatePresence>
      {lightbox && <PhotoLightbox src={lightbox} onClose={() => setLightbox(null)} />}
      {avatarEditorSrc && (
        <PhotoEditor src={avatarEditorSrc} fileName="avatar.jpg" mode="avatar"
          onCancel={() => setAvatarEditorSrc(null)} onApply={(res) => void applyAvatarEdit(res)} />
      )}
      <LegalDocumentModal title={__t("Пользовательское соглашение")} content={termsOfServiceText()} onClose={() => setShowTerms(false)} open={showTerms} />
      <LegalDocumentModal title={__t("Политика конфиденциальности")} content={privacyPolicyText()} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
      <BirthdayCelebration active={isBirthdayToday(meUser?.birth_date)} userId={user.id} />
    </div>
  );
}

function EmptyMini({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex flex-col items-center text-center py-8 gap-2.5">
      <span className="glass-soft rounded-2xl p-3.5 text-[var(--acc)]">{icon}</span>
      <span className="text-[12.5px] text-[var(--tx-dim)] max-w-[240px]">{text}</span>
    </div>
  );
}
