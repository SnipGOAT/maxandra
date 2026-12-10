import { useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { formatBytes, formatDayLabel } from "../lib/utils";
import { StoryViewer } from "./Stories";
import { LegalDocumentModal, TERMS_OF_SERVICE, PRIVACY_POLICY } from "./LegalDocuments";
import {
  Avatar, GlassButton, IconBookmark, IconCamera, IconEdit, IconFileText, IconImage, IconLogout, IconVideo, Spinner,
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
  const [lightbox, setLightbox] = useState<string | null>(null);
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
        <motion.section initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: "easeOut" }}
          className="glass-deep rounded-[26px] p-6 text-center">
          <div className="relative inline-block">
            <Avatar name={user.name} avatar={user.avatar} size={96} />
            <button onClick={() => avatarRef.current?.click()} aria-label="Сменить фото"
              className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer transition-transform hover:scale-105"
              style={{ background: "var(--acc-grad)", boxShadow: "0 4px 14px rgba(0,0,0,0.4)" }}>
              {savingAvatar ? <Spinner size={16} /> : <IconCamera size={17} sw={2} />}
            </button>
            <input ref={avatarRef} type="file" accept="image/*" hidden onChange={(e) => { void pickAvatar(e.target.files?.[0]); e.target.value = ""; }} />
          </div>

          <AnimatePresence mode="wait" initial={false}>
            {editing ? (
              <motion.div key="edit" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="mt-4 text-left space-y-3">
                <div>
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1 tracking-wide">ИМЯ</label>
                  <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1 tracking-wide">ЛОГИН</label>
                  <input className="field" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={24} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1 tracking-wide">СТАТУС</label>
                  <input className="field" placeholder="Пара слов о себе" value={status} onChange={(e) => setStatus(e.target.value)} maxLength={70} />
                </div>
                <div className="flex gap-2 pt-1">
                  <GlassButton variant="soft" className="flex-1" onClick={() => { setEditing(false); setName(user.name); setUsername(user.username); setStatus(user.status); }}>Отмена</GlassButton>
                  <GlassButton variant="primary" className="flex-1" onClick={() => void applyEdit()}>Сохранить</GlassButton>
                </div>
              </motion.div>
            ) : (
              <motion.div key="view" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="mt-4">
                <h2 className="font-display font-bold text-[22px] text-[var(--tx)] [overflow-wrap:anywhere]">{user.name}</h2>
                <div className="text-[13.5px] text-[var(--acc)] font-semibold mt-0.5 [overflow-wrap:anywhere]">@{user.username}</div>
                <div className="text-[14px] text-[var(--tx-dim)] mt-1.5 min-h-[20px] [overflow-wrap:anywhere]">{user.status || "Статус не указан"}</div>
                <GlassButton variant="soft" size="sm" className="mt-4" onClick={() => setEditing(true)}>
                  <IconEdit size={15} /> Редактировать профиль
                </GlassButton>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.section>

        {/* ===== Мой контент ===== */}
        <motion.section initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05, duration: 0.4, ease: "easeOut" }}
          className="glass rounded-[26px] p-2.5">
          <div className="px-3 pt-2">
            <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-3 gap-1.5">
              {([["media", `Медиа · ${media.length}`], ["files", `Файлы · ${files.length}`], ["stories", `Истории · ${stories.length}`]] as const).map(([t, label]) => (
                <button key={t} onClick={() => setCtab(t)}
                  className={`relative rounded-xl py-2 text-[12px] font-bold transition-colors cursor-pointer ${ctab === t ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                  {ctab === t && <motion.span layoutId="profile-tab" className="absolute inset-0 rounded-xl" style={{ background: "var(--acc-grad)" }} transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
                  <span className="relative z-10">{label}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="p-3">
            <AnimatePresence mode="wait" initial={false}>
              {ctab === "media" && (
                <motion.div key="m" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                  {media.length === 0 ? <EmptyMini icon={<IconImage size={22} />} text="Отправленные фото и видеокружки появятся здесь" /> : (
                    <div className="grid grid-cols-3 gap-1.5">
                      {media.map((m) => (
                        <button key={m.id} onClick={() => setLightbox(db.attachmentUrl(m))}
                          className="relative aspect-square rounded-xl overflow-hidden border border-[var(--g-border)] cursor-pointer group">
                          {m.kind === "video" ? (
                            <>
                              {db.parseExtra(m).poster
                                ? <img src={db.parseExtra(m).poster ?? ""} alt="" className="w-full h-full object-cover" loading="lazy" />
                                : <div className="w-full h-full bg-[rgba(30,50,74,0.6)]" />}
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
                </motion.div>
              )}
              {ctab === "files" && (
                <motion.div key="f" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                  {files.length === 0 ? <EmptyMini icon={<IconFileText size={22} />} text="Отправленные файлы появятся здесь" /> : (
                    <div className="space-y-1.5">
                      {files.map((f) => (
                        <a key={f.id} href={db.attachmentUrl(f) ?? "#"} download={f.file_name ?? "file"}
                          className="glass-soft rounded-xl px-3 py-2.5 flex items-center gap-3 hover:border-[var(--g-border-hi)] transition-colors cursor-pointer">
                          <span className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc-grad)" }}>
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
                </motion.div>
              )}
              {ctab === "stories" && (
                <motion.div key="s" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                  {stories.length === 0 ? <EmptyMini icon={<IconBookmark size={22} />} text="Публикуйте истории и сохраняйте их в профиль — они появятся здесь" /> : (
                    <div className="grid grid-cols-3 gap-1.5">
                      {stories.map((s) => (
                        <button key={s.id} onClick={() => setViewerOpen(true)}
                          className="relative aspect-[3/4] rounded-xl overflow-hidden border border-[var(--g-border)] cursor-pointer">
                          <img src={s.data} alt="" loading="lazy" className="w-full h-full object-cover" />
                          <div className="absolute inset-x-0 bottom-0 p-1.5" style={{ background: "linear-gradient(transparent, rgba(2,6,12,0.8))" }}>
                            <div className="flex items-center gap-1">
                              {s.saved && <span className="text-[var(--acc)]"><IconBookmark size={11} sw={2.4} /></span>}
                              <span className="text-[10px] font-bold text-white">{formatDayLabel(s.created_at)}</span>
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.section>

        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.2 }}>
          <GlassButton variant="danger" size="lg" className="w-full" onClick={logout}>
            <IconLogout size={18} /> Выйти из аккаунта
          </GlassButton>
          <div className="text-center text-[12px] text-[var(--tx-faint)] mt-4 pb-2 flex flex-col items-center gap-1">
            <span>MAXandra 2.0 · Liquid Glass</span>
            <div className="flex items-center gap-2 text-[11px]">
              <button onClick={() => setShowTerms(true)} className="text-[var(--acc)] hover:underline">Пользовательское соглашение</button>
              <span>·</span>
              <button onClick={() => setShowPrivacy(true)} className="text-[var(--acc)] hover:underline">Политика конфиденциальности</button>
            </div>
          </div>
        </motion.div>
      </div>

      <AnimatePresence>{viewerOpen && <StoryViewer userId={user.id} onClose={() => setViewerOpen(false)} />}</AnimatePresence>
      <AnimatePresence>
        {lightbox && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center p-6 cursor-zoom-out"
            style={{ background: "rgba(2,6,12,0.85)", backdropFilter: "blur(16px)" }} onClick={() => setLightbox(null)}>
            <motion.img initial={{ scale: 0.88 }} animate={{ scale: 1 }} exit={{ scale: 0.92 }} src={lightbox} alt="" className="max-w-full max-h-full rounded-2xl shadow-2xl" />
          </motion.div>
        )}
      </AnimatePresence>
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
