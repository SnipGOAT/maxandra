import { useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { formatBytes, formatDayLabel } from "../lib/utils";
import { StoryPublisher, StoryViewer } from "./Stories";
import { LegalDocumentModal, TERMS_OF_SERVICE, PRIVACY_POLICY } from "./LegalDocuments";
import {
  Avatar, GlassButton, IconBookmark, IconCamera, IconEdit, IconFileText, IconImage, IconLogout, IconVideo, MODAL_BACKDROP, ModalPortal, Spinner, useEscapeClose,
} from "./ui";

/** Страница профиля: карточка аккаунта, «Мой контент» и выход. Настройки мессенджера — на отдельной странице. */
export default function ProfileScreen() {
  const { user, saveProfile, logout, pushToast, tick } = useApp();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(user?.name ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [status, setStatus] = useState(user?.status ?? "");
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [ctab, setCtab] = useState<"media" | "files" | "stories">("media");
  const [viewerOpen, setViewerOpen] = useState(false);
  const [storyViewerId, setStoryViewerId] = useState<string | null>(null);
  const [storyPublishOpen, setStoryPublishOpen] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  useEscapeClose(!!lightbox, () => setLightbox(null));
  const [showTerms, setShowTerms] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const avatarRef = useRef<HTMLInputElement>(null);

  const media = useMemo(() => (user ? db.myMedia(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const files = useMemo(() => (user ? db.myFiles(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const stories = useMemo(() => (user ? db.userProfileStories(user.id, user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user) return null;

  const pickAvatar = async (f: File | undefined) => {
    if (!f || !f.type.startsWith("image/")) { if (f) pushToast("error", "Это не изображение"); return; }
    setSavingAvatar(true);
    try {
      const { compressImage } = await import("../lib/utils");
      await saveProfile({ avatar: await compressImage(f, 320, 0.8) });
    } catch (e) { pushToast("error", "Ошибка", e instanceof Error ? e.message : undefined); }
    finally { setSavingAvatar(false); }
  };
  const applyEdit = async () => {
    try {
      await saveProfile({ name, username, status });
      setEditing(false);
    } catch (e) { pushToast("error", "Не получилось", e instanceof Error ? e.message : undefined); }
  };

  return (
    <div className="h-full overflow-y-auto scroll-slim">
      <div className="max-w-[560px] mx-auto px-4 sm:px-6 py-6 space-y-4">
        {/* ===== Карточка профиля ===== */}
        <section className="glass-deep rounded-[var(--radius-panel)] p-6 text-center">
          <div className="relative inline-block">
            <Avatar name={user.name} avatar={user.avatar} size={96} />
            <button onClick={() => avatarRef.current?.click()} aria-label="Сменить фото"
              className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer control-motion"
              style={{ background: "var(--acc)" }}>
              {savingAvatar ? <Spinner size={16} /> : <IconCamera size={17} sw={2} />}
            </button>
            <input ref={avatarRef} type="file" accept="image/*" hidden onChange={(e) => { void pickAvatar(e.target.files?.[0]); e.target.value = ""; }} />
          </div>

            {editing ? (
              <div className="mt-4 text-left space-y-3">
                <div>
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">Имя</label>
                  <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">Логин</label>
                  <input className="field" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={24} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1">Статус</label>
                  <input className="field" placeholder="Пара слов о себе" value={status} onChange={(e) => setStatus(e.target.value)} maxLength={70} />
                </div>
                <div className="flex gap-2 pt-1">
                  <GlassButton variant="soft" className="flex-1" onClick={() => { setEditing(false); setName(user.name); setUsername(user.username); setStatus(user.status); }}>Отмена</GlassButton>
                  <GlassButton variant="primary" className="flex-1" onClick={() => void applyEdit()}>Сохранить</GlassButton>
                </div>
              </div>
            ) : (
              <div className="mt-4">
                <h2 className="font-display font-bold text-[22px] text-[var(--tx)] [overflow-wrap:anywhere]">{user.name}</h2>
                <div className="text-[13.5px] text-[var(--acc)] font-semibold mt-0.5 [overflow-wrap:anywhere]">@{user.username}</div>
                <div className="text-[14px] text-[var(--tx-dim)] mt-1.5 min-h-[20px] [overflow-wrap:anywhere]">{user.status || "Статус не указан"}</div>
                <GlassButton variant="soft" size="sm" className="mt-4" onClick={() => setEditing(true)}>
                  <IconEdit size={15} /> Редактировать профиль
                </GlassButton>
              </div>
            )}
        </section>

        {/* ===== Мой контент ===== */}
        <section className="glass rounded-[var(--radius-panel)] p-2.5">
          <div className="px-3 pt-2">
            <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-3 gap-1.5">
              {([["media", `Медиа · ${media.length}`], ["files", `Файлы · ${files.length}`], ["stories", `Истории · ${stories.length}`]] as const).map(([t, label]) => (
                <button key={t} onClick={() => setCtab(t)}
                  className={`rounded-[var(--radius-control)] py-2 text-[12px] font-bold control-motion cursor-pointer ${ctab === t ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                  <span className="relative z-10">{label}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="p-3">
              {ctab === "media" && (
                <div>
                  {media.length === 0 ? <EmptyMini icon={<IconImage size={22} />} text="Отправленные фото и видеокружки появятся здесь" /> : (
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
                  {files.length === 0 ? <EmptyMini icon={<IconFileText size={22} />} text="Отправленные файлы появятся здесь" /> : (
                    <div className="space-y-1.5">
                      {files.map((f) => (
                        <a key={f.id} href={db.attachmentUrl(f) ?? "#"} download={f.file_name ?? "file"}
                          className="glass-soft rounded-xl px-3 py-2.5 flex items-center gap-3 hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
                          <span className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc)" }}>
                            <IconFileText size={16} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-bold text-[13px] text-[var(--tx)] truncate">{f.file_name}</span>
                            <span className="block text-[11px] text-[var(--tx-faint)]">{formatDayLabel(f.created_at)} · {f.file_data ? formatBytes(Math.round(((f.file_data.length - f.file_data.indexOf(",") - 1) * 3) / 4)) : ""}</span>
                          </span>
                        </a>
                      ))}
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
                      <div className="font-bold text-[14px] text-[var(--tx)]">Мои истории</div>
                      <div className="text-[11px] text-[var(--tx-faint)] mt-0.5">
                        {stories.length === 0 ? "Пока нет историй" : "Активных: " + activeCount + " · Просмотров: " + viewsTotal + " · Лайков: " + likesTotal}
                      </div>
                    </div>
                    <GlassButton variant="primary" size="sm" className="shrink-0" onClick={() => setStoryPublishOpen(true)}>
                      <IconCamera size={15} /> Новая
                    </GlassButton>
                  </div>
                  {stories.length === 0 ? (
                    <button onClick={() => setStoryPublishOpen(true)} className="story-add-btn w-full flex flex-col items-center justify-center gap-2 py-7 text-[var(--tx-dim)] hover:text-[var(--acc)] hover:border-[var(--acc)] control-motion cursor-pointer">
                      <IconCamera size={26} />
                      <span className="text-[13px] font-bold">Добавить первую историю</span>
                      <span className="text-[11px] text-[var(--tx-faint)]">Фото исчезнет через 24 или 48 часов</span>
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
                              {active ? "Активна" : "Архив"}
                            </span>
                            {st.saved && (
                              <span className="absolute top-2 right-2 rounded-full p-1.5 text-white" style={{ background: "rgba(2,6,12,0.6)" }}>
                                <IconBookmark size={13} />
                              </span>
                            )}
                            <span className="absolute inset-x-2 bottom-2 flex flex-col gap-1">
                              <span className="text-[11px] font-bold text-white truncate">{formatDayLabel(st.created_at)}</span>
                              <span className="flex items-center gap-2 text-[11px] font-bold text-white/95">
                                <span>Просмотры: {vCount}</span>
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
            <IconLogout size={18} /> Выйти из аккаунта
          </GlassButton>
          <div className="text-center text-[12px] text-[var(--tx-faint)] mt-4 pb-2 flex flex-col items-center gap-1">
            <span>MAXandra 1.0.0</span>
            <div className="flex items-center gap-2 text-[11px]">
              <button onClick={() => setShowTerms(true)} className="text-[var(--acc)] hover:underline">Пользовательское соглашение</button>
              <span>·</span>
              <button onClick={() => setShowPrivacy(true)} className="text-[var(--acc)] hover:underline">Политика конфиденциальности</button>
            </div>
          </div>
        </div>
      </div>

      {viewerOpen && <StoryViewer userId={user.id} initialStoryId={storyViewerId} onClose={() => { setViewerOpen(false); setStoryViewerId(null); }} />}
      <AnimatePresence>{storyPublishOpen && <StoryPublisher onClose={() => setStoryPublishOpen(false)} />}</AnimatePresence>
      {lightbox && (
        <ModalPortal>
        <div className="screen-fade fixed inset-0 z-[60] flex items-center justify-center p-6 cursor-zoom-out"
          style={MODAL_BACKDROP} onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="" className="max-w-full max-h-full rounded-2xl" />
        </div>
        </ModalPortal>
      )}
      <LegalDocumentModal title="Пользовательское соглашение" content={TERMS_OF_SERVICE} onClose={() => setShowTerms(false)} open={showTerms} />
      <LegalDocumentModal title="Политика конфиденциальности" content={PRIVACY_POLICY} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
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
