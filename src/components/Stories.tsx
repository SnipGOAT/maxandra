import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { compressImage, fileToDataURL, formatDayLabel, formatTime } from "../lib/utils";
import { Avatar, GlassButton, IconBookmark, IconCamera, IconClose, IconPlus, IconTrash, Spinner } from "./ui";

/** Горизонтальная лента историй над списком чатов. */
export function StoriesBar() {
  const { user, tick } = useApp();
  const [publishOpen, setPublishOpen] = useState(false);
  const [viewerFor, setViewerFor] = useState<string | null>(null);

  const stories = useMemo(() => (user ? db.visibleStories(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!user) return null;

  /* группируем по авторам */
  const byAuthor = new Map<string, db.StoryRow[]>();
  for (const s of stories) {
    const arr = byAuthor.get(s.user_id) ?? [];
    arr.push(s);
    byAuthor.set(s.user_id, arr);
  }
  const groups = [...byAuthor.entries()];
  const myHas = byAuthor.has(user.id);

  return (
    <div className="px-3 pb-2">
      <div className="flex gap-2.5 overflow-x-auto scroll-slim py-1">
        {/* Моя история / добавить */}
        <button onClick={() => (myHas ? setViewerFor(user.id) : setPublishOpen(true))} className="shrink-0 flex flex-col items-center gap-1 cursor-pointer group">
          <span className="relative">
            <Avatar name={user.name} avatar={user.avatar} size={56} />
            {myHas ? (
              <span className="absolute -inset-[3px] rounded-full pointer-events-none" style={{ border: "2px solid var(--acc)", opacity: 0.9 }} />
            ) : (
              <span className="absolute -bottom-0.5 -right-0.5 w-[20px] h-[20px] rounded-full flex items-center justify-center text-[var(--acc-ink)] transition-transform group-hover:scale-110"
                style={{ background: "var(--acc-grad)", boxShadow: "0 2px 8px rgba(0,0,0,0.35)" }}>
                <IconPlus size={13} sw={3} />
              </span>
            )}
          </span>
          <span className="text-[11px] font-bold text-[var(--tx-dim)]">{myHas ? "Моя история" : "Добавить"}</span>
        </button>

        {groups.filter(([id]) => id !== user.id).map(([authorId, list]) => {
          const author = db.getUser(authorId);
          const viewed = list.every((s) => db.storyViews(s.id).some((v) => v.user_id === user.id));
          return (
            <button key={authorId} onClick={() => setViewerFor(authorId)} className="shrink-0 flex flex-col items-center gap-1 cursor-pointer">
              <span className="rounded-full p-[2.5px]" style={{ background: viewed ? "color-mix(in srgb, var(--tx-faint) 45%, transparent)" : "var(--acc-grad)" }}>
                <span className="block rounded-full p-[2px]" style={{ background: "var(--bg-1)" }}>
                  <Avatar name={author ? db.displayName(author) : "?"} avatar={author?.avatar} size={48} />
                </span>
              </span>
              <span className={`text-[11px] font-bold max-w-[64px] truncate ${viewed ? "text-[var(--tx-faint)]" : "text-[var(--tx-dim)]"}`}>
                {author ? (db.getContactName(author.id) ?? author.name).split(" ")[0] : "…"}
              </span>
            </button>
          );
        })}
      </div>

      <AnimatePresence>{publishOpen && <StoryPublisher onClose={() => setPublishOpen(false)} />}</AnimatePresence>
      <AnimatePresence>{viewerFor && <StoryViewer userId={viewerFor} onClose={() => setViewerFor(null)} />}</AnimatePresence>
    </div>
  );
}

/* ================= ПУБЛИКАЦИЯ ================= */
function StoryPublisher({ onClose }: { onClose: () => void }) {
  const { user, pushToast } = useApp();
  const [img, setImg] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [duration, setDuration] = useState<24 | 48>(24);
  const [privacy, setPrivacy] = useState<"all" | "friends" | "private">("all");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!user) return null;

  const pick = async (f: File | undefined) => {
    if (!f || !f.type.startsWith("image/")) return;
    setBusy(true);
    try { setImg(await compressImage(f, 1280, 0.82)); } catch { pushToast("error", "Не удалось обработать фото"); }
    finally { setBusy(false); }
  };

  const publish = async () => {
    if (!img) return;
    setBusy(true);
    try {
      db.publishStory(user.id, img, caption.trim(), duration, privacy, saved);
      pushToast("success", "История опубликована", `Видна ${duration} ч · ${privacy === "all" ? "всем" : privacy === "friends" ? "друзьям" : "только вам"}${saved ? " · сохранена в профиле" : ""}`);
      onClose();
    } catch { pushToast("error", "Не удалось опубликовать"); }
    finally { setBusy(false); }
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(3,9,17,0.55)", backdropFilter: "blur(10px)" }} onClick={onClose}>
      <motion.div initial={{ opacity: 0, y: 26, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 18, scale: 0.96 }}
        transition={{ type: "spring", stiffness: 380, damping: 32 }} onClick={(e) => e.stopPropagation()}
        className="glass-deep rounded-[26px] w-full max-w-[420px] max-h-[85dvh] overflow-y-auto scroll-slim p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display font-bold text-[18px] text-[var(--tx)]">Новая история</h3>
          <button onClick={onClose} aria-label="Закрыть" className="text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={20} /></button>
        </div>

        {img ? (
          <div className="relative rounded-2xl overflow-hidden border border-[var(--g-border)] mb-4">
            <img src={img} alt="" className="w-full max-h-[300px] object-cover" />
            <button onClick={() => setImg(null)} className="absolute top-2 right-2 glass-deep rounded-full p-2 text-[var(--tx)] cursor-pointer" aria-label="Убрать фото">
              <IconTrash size={15} />
            </button>
          </div>
        ) : (
          <button onClick={() => fileRef.current?.click()}
            className="w-full rounded-2xl border-2 border-dashed border-[var(--g-border-hi)] py-10 flex flex-col items-center gap-3 text-[var(--tx-dim)] hover:text-[var(--acc)] hover:border-[var(--acc)] transition-colors cursor-pointer mb-4">
            {busy ? <Spinner size={26} /> : <IconCamera size={30} />}
            <span className="text-[14px] font-bold">Выбрать фото</span>
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />

        <input className="field mb-4" placeholder="Подпись (необязательно)" value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={120} />

        <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5 tracking-wide">ИСТОЧНИК ВРЕМЕНИ</label>
        <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-2 gap-1.5 mb-4">
          {([24, 48] as const).map((h) => (
            <button key={h} onClick={() => setDuration(h)}
              className={`relative rounded-xl py-2 text-[13.5px] font-bold cursor-pointer ${duration === h ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)]"}`}>
              {duration === h && <motion.span layoutId="story-dur" className="absolute inset-0 rounded-xl" style={{ background: "var(--acc-grad)" }} />}
              <span className="relative z-10">{h} часов</span>
            </button>
          ))}
        </div>

        <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5 tracking-wide">КТО ВИДИТ</label>
        <div className="space-y-1.5 mb-4">
          {([["all", "Все пользователи"], ["friends", "Только друзья"], ["private", "Только я"]] as const).map(([v, label]) => (
            <button key={v} onClick={() => setPrivacy(v)}
              className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[13.5px] font-semibold cursor-pointer transition-all border ${
                privacy === v ? "glass text-[var(--tx)] !border-[color-mix(in_srgb,var(--acc)_55%,transparent)]" : "glass-soft text-[var(--tx-dim)]"}`}>
              <span className={`w-[16px] h-[16px] rounded-full border-2 flex items-center justify-center ${privacy === v ? "!border-[var(--acc)]" : "border-[var(--tx-faint)]"}`}>
                {privacy === v && <span className="w-[8px] h-[8px] rounded-full" style={{ background: "var(--acc)" }} />}
              </span>
              {label}
            </button>
          ))}
        </div>

        <button onClick={() => setSaved((v) => !v)}
          className="w-full flex items-center gap-3 glass-soft rounded-xl px-3.5 py-3 mb-5 cursor-pointer hover:border-[var(--g-border-hi)] transition-colors">
          <span className="text-[var(--acc)]"><IconBookmark size={18} /></span>
          <span className="flex-1 text-left">
            <span className="block text-[13.5px] font-bold text-[var(--tx)]">Сохранить в профиле</span>
            <span className="block text-[11.5px] text-[var(--tx-faint)]">История останется в профиле после истечения срока</span>
          </span>
          <span className={`w-[40px] h-[23px] rounded-full transition-all relative shrink-0 ${saved ? "" : "opacity-60"}`}
            style={{ background: saved ? "var(--acc-grad)" : "color-mix(in srgb, var(--tx-faint) 30%, transparent)" }}>
            <span className="absolute top-[2.5px] w-[18px] h-[18px] rounded-full bg-white transition-all" style={{ left: saved ? "19px" : "2.5px" }} />
          </span>
        </button>

        <GlassButton variant="primary" size="lg" className="w-full" onClick={() => void publish()} disabled={!img || busy}>
          {busy ? <Spinner size={18} /> : "Опубликовать"}
        </GlassButton>
      </motion.div>
    </motion.div>
  );
}

/* ================= ПРОСМОТРЩИК ================= */
export function StoryViewer({ userId, onClose, initialStoryId }: { userId: string; onClose: () => void; initialStoryId?: string | null }) {
  const { user, tick, pushToast } = useApp();
  const [idx, setIdx] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const progressRef = useRef(0);

  const author = useMemo(() => db.getUser(userId), [userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => (user ? db.userProfileStories(userId, user.id).filter((s) => {
    const active = s.created_at + s.duration_h * 3600000 > Date.now();
    return active || s.saved;
  }) : []), [user, userId, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = user?.id === userId;
  const cur = list[idx];

  useEffect(() => {
    if (cur && user && cur.user_id !== user.id) db.markStoryViewed(cur.id, user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur?.id]);

  /* Старт с конкретной истории (клик по тайлу в профиле), а не всегда с первой */
  const initAppliedRef = useRef(false);
  useEffect(() => {
    if (initAppliedRef.current || !initialStoryId || list.length === 0) return;
    const i = list.findIndex((s) => s.id === initialStoryId);
    initAppliedRef.current = true;
    if (i > 0) setIdx(i);
  }, [list, initialStoryId]);

  /* Escape — закрыть, стрелки — навигация */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" && idx < list.length - 1) setIdx((i) => i + 1);
      else if (e.key === "ArrowLeft" && idx > 0) setIdx((i) => i - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, idx, list.length]);

  /* Прогресс сбрасываем ТОЛЬКО при смене истории. Раньше эффект зависел от paused
     и на каждом unpause обнулял прогресс — история начиналась заново. */
  const lastCurIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!cur || paused) return;
    if (lastCurIdRef.current !== cur.id) {
      lastCurIdRef.current = cur.id;
      progressRef.current = 0;
      setProgress(0);
    }
    const iv = window.setInterval(() => {
      progressRef.current += 100 / (5000 / 60);
      setProgress(progressRef.current);
      if (progressRef.current >= 100) {
        if (idx < list.length - 1) setIdx((i) => i + 1);
        else onClose();
      }
    }, 60);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur?.id, paused, idx]);

  if (!user || !cur || !author) return null;
  const views = mine ? db.storyViews(cur.id) : [];

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.22, ease: "easeOut" }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-[70] flex items-center justify-center" style={{ background: "rgba(2,6,12,0.92)", backdropFilter: "blur(14px)" }}>
      <div className="relative h-full w-full max-w-[440px] flex flex-col">
        {/* прогресс-бары */}
        <div className="absolute top-3 left-3 right-3 z-20 flex gap-1">
          {list.map((s, i) => (
            <span key={s.id} className="h-[3px] flex-1 rounded-full overflow-hidden bg-[rgba(255,255,255,0.25)]">
              <span className="block h-full rounded-full" style={{ background: "var(--acc)", width: i < idx ? "100%" : i === idx ? `${Math.min(progress, 100)}%` : "0%" }} />
            </span>
          ))}
        </div>

        {/* шапка */}
        <div className="absolute top-7 left-4 right-4 z-20 flex items-center gap-3">
          <Avatar name={db.displayName(author)} avatar={author.avatar} size={38} />
          <div className="min-w-0">
            <div className="font-bold text-[14px] text-white truncate">{mine ? "Моя история" : db.displayName(author)}</div>
            <div className="text-[11.5px] text-[rgba(255,255,255,0.6)]">
              {mine
                ? `${formatDayLabel(cur.created_at)}, ${formatTime(cur.created_at)} · ${cur.duration_h} ч`
                : `${formatDayLabel(cur.created_at)}, ${formatTime(cur.created_at)}`}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-1">
            {mine && (
              <>
                <button onClick={() => setShowStats((v) => !v)} title="Статистика просмотров"
                  className={`rounded-full p-2 cursor-pointer transition-colors ${showStats ? "text-[var(--acc)] bg-[rgba(255,255,255,0.12)]" : "text-white/80 hover:text-white"}`}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M5 19V13M12 19V5M19 19v-8" /></svg>
                </button>
                <button onClick={() => { db.toggleStorySaved(cur.id); pushToast("info", cur.saved ? "Убрано из профиля" : "Сохранено в профиле"); }}
                  title={cur.saved ? "Убрать из профиля" : "Сохранить в профиле"}
                  className={`rounded-full p-2 cursor-pointer transition-colors ${cur.saved ? "text-[var(--acc)] bg-[rgba(255,255,255,0.12)]" : "text-white/80 hover:text-white"}`}>
                  <IconBookmark size={18} />
                </button>
                <button onClick={() => {
                  const wasLast = idx >= list.length - 1;
                  db.deleteStory(cur.id); pushToast("info", "История удалена");
                  if (list.length <= 1) onClose();
                  else if (wasLast && idx > 0) setIdx(idx - 1);
                }}
                  title="Удалить историю" className="rounded-full p-2 text-white/80 hover:text-[#ff8aa5] cursor-pointer transition-colors">
                  <IconTrash size={18} />
                </button>
              </>
            )}
            <button onClick={onClose} aria-label="Закрыть" className="rounded-full p-2 text-white/80 hover:text-white cursor-pointer">
              <IconClose size={20} />
            </button>
          </div>
        </div>

        {/* фото истории */}
        <motion.img key={cur.id} initial={{ opacity: 0, scale: 1.02 }} animate={{ opacity: 1, scale: 1 }}
          src={cur.data} alt={cur.caption ?? ""}
          onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)}
          className="flex-1 w-full object-cover select-none" draggable={false} />

        {/* переход по тапу */}
        <button className="absolute left-0 top-20 bottom-16 w-1/3 z-10 cursor-pointer" aria-label="Назад"
          onClick={() => (idx > 0 ? setIdx((i) => i - 1) : onClose())} />
        <button className="absolute right-0 top-20 bottom-16 w-1/3 z-10 cursor-pointer" aria-label="Далее"
          onClick={() => (idx < list.length - 1 ? setIdx((i) => i + 1) : onClose())} />

        {cur.caption && (
          <div className="absolute bottom-5 left-4 right-4 z-20 glass-deep rounded-2xl px-4 py-3 text-[14px] text-white font-medium">
            {cur.caption}
          </div>
        )}

        {/* статистика (только автор) */}
        <AnimatePresence>
          {mine && showStats && (
            <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }}
              className="absolute bottom-0 left-0 right-0 z-30 glass-deep rounded-t-[24px] p-5 max-h-[46%] overflow-y-auto scroll-slim">
              <div className="w-10 h-1 rounded-full mx-auto mb-4" style={{ background: "rgba(255,255,255,0.25)" }} />
              <div className="flex items-center justify-between mb-3">
                <span className="font-display font-bold text-[15px] text-[var(--tx)]">
                  {views.length === 0 ? "Просмотров пока нет" : `${views.length} ${views.length === 1 ? "просмотр" : views.length < 5 ? "просмотра" : "просмотров"}`}
                </span>
                <button onClick={() => setShowStats(false)} className="text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={17} /></button>
              </div>
              {views.length === 0 ? (
                <p className="text-[13px] text-[var(--tx-dim)]">Когда вашу историю посмотрят, здесь появится список зрителей.</p>
              ) : (
                <div className="space-y-1">
                  {views.map((v) => (
                    <div key={v.user_id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                      <Avatar name={v.name} avatar={v.avatar} size={36} />
                      <span className="flex-1 font-bold text-[13.5px] text-[var(--tx)] truncate">{v.name}</span>
                      <span className="text-[11.5px] text-[var(--tx-faint)]">{formatDayLabel(v.viewed_at)}, {formatTime(v.viewed_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
