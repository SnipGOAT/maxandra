import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { compressImage, formatDayLabel, formatTime } from "../lib/utils";
import { useEnergyEnabled } from "../lib/energySaving";
import { Avatar, GlassButton, IconBookmark, IconCamera, IconClose, IconEye, IconHeart, IconPlus, IconPoll, IconSend, IconTrash, MODAL_BACKDROP, ModalPortal, Spinner, useEscapeClose } from "./ui";

import { translate as __t } from "../lib/i18n";

function HeartIcon({ size = 22, filled = false }: { size?: number; filled?: boolean }) {
  return <IconHeart size={size} fill={filled ? "currentColor" : "none"} />;
}
function EyeIcon({ size = 18 }: { size?: number }) {
  return <IconEye size={size} />;
}
function SendIcon({ size = 19 }: { size?: number }) {
  return <IconSend size={size} />;
}

/* Кольцо историй автора: один кружок на пользователя, но с сегментами по числу
   его историй (как в Instagram/Telegram): новые (непросмотренные) — зелёные,
   просмотренные — серые. */
export const STORY_RING_NEW = "var(--success)";
export const STORY_RING_VIEWED = "color-mix(in srgb, var(--tx-faint) 70%, transparent)";
export function sortStoriesAsc<T extends { created_at: number }>(list: T[]): T[] {
  return [...list].sort((a, b) => a.created_at - b.created_at);
}
export interface StoryAuthorGroup { authorId: string; stories: db.StoryRow[] }
/** Строго один автор = одна группа-кружок; дубли по id отбрасываются,
 *  все истории автора остаются сегментами одного кольца. */
export function groupStoriesByAuthor(list: db.StoryRow[]): StoryAuthorGroup[] {
  const byAuthor = new Map<string, db.StoryRow[]>();
  const seen = new Set<string>();
  for (const s of list) {
    const id = String(s?.user_id || "");
    const sid = String(s?.id || "");
    if (!id || !sid || seen.has(sid)) continue;
    seen.add(sid);
    const arr = byAuthor.get(id) ?? [];
    arr.push(s);
    byAuthor.set(id, arr);
  }
  return [...byAuthor.entries()].map(([authorId, stories]) => ({ authorId, stories: sortStoriesAsc(stories) }));
}
export function firstUnviewedStoryIndex(list: db.StoryRow[], viewerId: string): number {
  const i = list.findIndex((s) => !db.storyViews(s.id).some((v) => v.user_id === viewerId));
  return i >= 0 ? i : 0;
}
export function storyRingBackground(list: db.StoryRow[], viewerId: string, activeColor: string, viewedColor: string): string {
  const n = list.length;
  if (n <= 0) return "transparent";
  if (n === 1) {
    const viewed = db.storyViews(list[0].id).some((v) => v.user_id === viewerId);
    return viewed ? viewedColor : activeColor;
  }
  const seg = 360 / n;
  const gap = Math.min(14, seg * 0.24);
  const stops: string[] = [];
  for (let i = 0; i < n; i++) {
    const viewed = db.storyViews(list[i].id).some((v) => v.user_id === viewerId);
    const col = viewed ? viewedColor : activeColor;
    const a0 = i * seg;
    const a1 = (i + 1) * seg;
    stops.push(`transparent ${a0}deg ${a0 + gap / 2}deg`, `${col} ${a0 + gap / 2}deg ${a1 - gap / 2}deg`, `transparent ${a1 - gap / 2}deg ${a1}deg`);
  }
  return `conic-gradient(from -90deg, ${stops.join(", ")})`;
}

/** Горизонтальная лента историй над списком чатов. */
export function StoriesBar() {
  const { user, tick } = useApp();
  const [publishOpen, setPublishOpen] = useState(false);
  const [viewerFor, setViewerFor] = useState<{ userId: string; authorIds: string[]; chatId?: string } | null>(null);

  const stories = useMemo(() => (user ? db.visibleFeedStories(user.id) : []), [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!user) return null;

  /* Один пользователь — один кружок; все его истории идут сегментами кольца
     в хронологическом порядке (тот же порядок, что и в просмотрщике).
     Истории каналов/групп показываются отдельными кружками по chat_id. */
  const groups = groupStoriesByAuthor(stories.filter((s) => !s.chat_id)).map((g) => [g.authorId, g.stories] as const);
  const chatGroupsMap = new Map<string, db.StoryRow[]>();
  for (const s of stories) {
    if (!s.chat_id) continue;
    const arr = chatGroupsMap.get(s.chat_id);
    if (arr) arr.push(s); else chatGroupsMap.set(s.chat_id, [s]);
  }
  const chatGroups = [...chatGroupsMap.entries()].map(([cid, list]) => [cid, sortStoriesAsc(list)] as const);
  const myGroup = groups.find(([id]) => id === user.id);
  const myHas = !!myGroup;
  const myList = myGroup ? myGroup[1] : [];
  const orderedAuthors = [...(myHas ? [user.id] : []), ...groups.filter(([id]) => id !== user.id).map(([id]) => id)];
  const viewedColor = STORY_RING_VIEWED;
  const myRing = myHas ? storyRingBackground(myList, user.id, STORY_RING_NEW, viewedColor) : "transparent";

  return (
    <div className="px-3 pb-2">
      <div className="flex gap-2.5 overflow-x-auto scroll-slim py-1">
        <button onClick={() => (myHas ? setViewerFor({ userId: user.id, authorIds: orderedAuthors }) : setPublishOpen(true))} data-story-author={user.id} data-story-count={myList.length} title={myHas ? __t("Мои истории: {0}", { 0: myList.length }) : __t("Добавить историю")} className="story-feed-btn shrink-0 flex flex-col items-center gap-1 cursor-pointer group">
          <span className="relative">
            <span className="block rounded-full p-[3.5px]" style={{ background: myRing }}>
              <span className="block rounded-full p-[2px]" style={{ background: "var(--bg-1)" }}>
                <Avatar name={user.name} avatar={user.avatar} video={user.video_avatar} size={52} />
              </span>
            </span>
            {!myHas && (
              <span className="absolute -bottom-0.5 -right-0.5 w-[20px] h-[20px] rounded-full flex items-center justify-center text-[var(--acc-ink)] control-motion"
                style={{ background: "var(--acc)" }}>
                <IconPlus size={13} sw={3} />
              </span>
            )}
          </span>
          <span className="text-[11px] font-bold text-[var(--tx-dim)]">{myHas ? __t("Моя история") : __t("Добавить")}</span>
        </button>

        {groups.filter(([id]) => id !== user.id).map(([authorId, list]) => {
          const author = db.getUser(authorId);
          const viewed = list.every((s) => db.storyViews(s.id).some((v) => v.user_id === user.id));
          return (
            <button key={authorId} data-story-author={authorId} data-story-count={list.length} title={`${author ? db.displayName(author) : __t("Истории")}: ${list.length}`} onClick={() => setViewerFor({ userId: authorId, authorIds: orderedAuthors })} className="story-feed-btn shrink-0 flex flex-col items-center gap-1 cursor-pointer">
              <span className="rounded-full p-[3.5px]" style={{ background: storyRingBackground(list, user.id, STORY_RING_NEW, viewedColor) }}>
                <span className="block rounded-full p-[2px]" style={{ background: "var(--bg-1)" }}>
                  <Avatar name={author ? db.displayName(author) : "?"} avatar={author?.avatar} video={author?.video_avatar} size={48} />
                </span>
              </span>
              <span className={`text-[11px] font-bold max-w-[64px] truncate ${viewed ? "text-[var(--tx-faint)]" : "text-[var(--tx-dim)]"}`}>
                {author ? (db.getContactName(author.id) ?? author.name).split(" ")[0] : "…"}
              </span>
            </button>
          );
        })}
        {chatGroups.map(([cid, list]) => {
          const cm = db.getChatMeta(cid, user.id);
          if (!cm) return null;
          const viewed = list.every((s) => db.storyViews(s.id).some((v) => v.user_id === user.id));
          return (
            <button key={`chat:${cid}`} data-story-chat={cid} data-story-count={list.length} title={__t("{0}: историй {1}", { 0: cm.title || __t("Чат"), 1: list.length })}
              onClick={() => setViewerFor({ userId: user.id, authorIds: [], chatId: cid })} className="story-feed-btn shrink-0 flex flex-col items-center gap-1 cursor-pointer">
              <span className="rounded-full p-[3.5px]" style={{ background: storyRingBackground(list, user.id, STORY_RING_NEW, viewedColor) }}>
                <span className="block rounded-full p-[2px]" style={{ background: "var(--bg-1)" }}>
                  <Avatar name={cm.title || __t("Чат")} avatar={cm.avatar} video={cm.videoAvatar} size={48} />
                </span>
              </span>
              <span className={`text-[11px] font-bold max-w-[64px] truncate ${viewed ? "text-[var(--tx-faint)]" : "text-[var(--tx-dim)]"}`}>
                {(cm.title || __t("Чат")).split(" ")[0]}
              </span>
            </button>
          );
        })}
      </div>

      <AnimatePresence>{publishOpen && <StoryPublisher onClose={() => setPublishOpen(false)} />}</AnimatePresence>
      <AnimatePresence>{viewerFor && <StoryViewer userId={viewerFor.userId} authorIds={viewerFor.authorIds} chatId={viewerFor.chatId} onClose={() => setViewerFor(null)} />}</AnimatePresence>
    </div>
  );
}

/* ================= ПУБЛИКАЦИЯ ================= */
export function StoryPublisher({ onClose, chatId, chatTitle }: { onClose: () => void; chatId?: string | null; chatTitle?: string }) {
  const { user, pushToast } = useApp();
  const [img, setImg] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [duration, setDuration] = useState<24 | 48>(24);
  const [privacy, setPrivacy] = useState<"all" | "friends" | "private">("all");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEscapeClose(true, onClose);

  if (!user) return null;

  const pick = async (f: File | undefined) => {
    if (!f || !f.type.startsWith("image/")) return;
    setBusy(true);
    try { setImg(await compressImage(f, 1280, 0.82)); } catch { pushToast("error", __t("Не удалось обработать фото")); }
    finally { setBusy(false); }
  };

  const publish = async () => {
    if (!img) return;
    setBusy(true);
    try {
      if (chatId) {
        db.publishStory(user.id, img, caption.trim(), duration, "chat", saved, chatId);
        pushToast("success", __t("История опубликована"), __t("От имени «{0}» · видна участникам {1} ч", { 0: chatTitle || __t("чата"), 1: duration }));
      } else {
        db.publishStory(user.id, img, caption.trim(), duration, privacy, saved);
        pushToast("success", __t("История опубликована"), __t("Видна {0} ч · {1}{2}", { 0: duration, 1: privacy === "all" ? __t("всем") : privacy === "friends" ? __t("друзьям") : __t("только вам"), 2: saved ? __t(" · сохранена в профиле") : "" }));
      }
      onClose();
    } catch { pushToast("error", __t("Не удалось опубликовать")); }
    finally { setBusy(false); }
  };

  return (
    <ModalPortal>
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.16, ease: "easeOut" }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={MODAL_BACKDROP} onClick={onClose}>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.16, ease: "easeOut" }} onClick={(e) => e.stopPropagation()}
        className="glass-panel rounded-[var(--radius-panel)] w-full max-w-[420px] max-h-[85dvh] overflow-y-auto scroll-slim p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-display font-bold text-[18px] text-[var(--tx)]">{chatId ? __t("История: {0}", { 0: chatTitle || __t("канал") }) : __t("Новая история")}</h3>
          <button onClick={onClose} aria-label={__t("Закрыть")} className="text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={20} /></button>
        </div>

        {img ? (
          <div className="relative rounded-2xl overflow-hidden border border-[var(--g-border)] mb-4">
            <img src={img} alt="" className="w-full max-h-[300px] object-cover" />
            <button onClick={() => setImg(null)} className="absolute top-2 right-2 glass-deep rounded-full p-2 text-[var(--tx)] cursor-pointer" aria-label={__t("Убрать фото")}>
              <IconTrash size={15} />
            </button>
          </div>
        ) : (
          <button onClick={() => fileRef.current?.click()}
            className="w-full rounded-2xl border-2 border-dashed border-[var(--g-border-hi)] py-10 flex flex-col items-center gap-3 text-[var(--tx-dim)] hover:text-[var(--acc)] hover:border-[var(--acc)] control-motion cursor-pointer mb-4">
            {busy ? <Spinner size={26} /> : <IconCamera size={30} />}
            <span className="text-[14px] font-bold">{__t("Выбрать фото")}</span>
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />

        <input className="field mb-4" placeholder={__t("Подпись (необязательно)")} value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={120} />

        <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Время истории")}</label>
        <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-2 gap-1.5 mb-4">
          {([24, 48] as const).map((h) => (
            <button key={h} onClick={() => setDuration(h)}
              className={`rounded-[var(--radius-control)] py-2 text-[13.5px] font-bold control-motion cursor-pointer ${duration === h ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
              <span className="relative z-10">{h} {__t("часов")}</span>
            </button>
          ))}
        </div>

        {!chatId && (
          <>
            <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Кто видит")}</label>
            <div className="space-y-1.5 mb-4">
              {([["all", __t("Все пользователи")], ["friends", __t("Только друзья")], ["private", __t("Только я")]] as const).map(([v, label]) => (
                <button key={v} onClick={() => setPrivacy(v)}
                  className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[13.5px] font-semibold cursor-pointer control-motion border ${
                    privacy === v ? "glass text-[var(--tx)] !border-[color-mix(in_srgb,var(--acc)_55%,transparent)]" : "glass-soft text-[var(--tx-dim)]"}`}>
                  <span className={`w-[16px] h-[16px] rounded-full border-2 flex items-center justify-center ${privacy === v ? "!border-[var(--acc)]" : "border-[var(--tx-faint)]"}`}>
                    {privacy === v && <span className="w-[8px] h-[8px] rounded-full" style={{ background: "var(--acc)" }} />}
                  </span>
                  {label}
                </button>
              ))}
            </div>
          </>
        )}
        {chatId && (
          <p className="text-[12.5px] text-[var(--tx-dim)] leading-relaxed mb-4">
            {__t("История появится в ленте от имени «")}{chatTitle || __t("чата")}{__t("» и будет видна всем его участникам.")}</p>
        )}

        <button type="button" aria-pressed={saved} onClick={() => setSaved((v) => !v)}
          className="w-full flex items-center gap-3 glass-soft rounded-xl px-3.5 py-3 mb-5 cursor-pointer hover:border-[var(--g-border-hi)] control-motion">
          <span className="text-[var(--acc)]"><IconBookmark size={18} /></span>
          <span className="flex-1 text-left">
            <span className="block text-[13.5px] font-bold text-[var(--tx)]">{__t("Сохранить в профиль")}</span>
            <span className="block text-[11.5px] text-[var(--tx-faint)]">{__t("История останется в разделе «Истории» даже после 24/48 часов")}</span>
          </span>
          <span className="w-[40px] h-[23px] rounded-full control-motion relative shrink-0"
            style={{ background: saved ? "var(--acc)" : "color-mix(in srgb, var(--tx-faint) 30%, transparent)" }}>
            <span className="toggle-knob absolute top-[2.5px] left-[2px] w-[18px] h-[18px] rounded-full bg-white" style={{ transform: saved ? "translateX(17px)" : "translateX(0)" }} />
          </span>
        </button>

        <GlassButton variant="primary" size="lg" className="w-full" onClick={() => void publish()} disabled={!img || busy}>
          {busy ? <Spinner size={18} /> : __t("Опубликовать")}
        </GlassButton>
      </motion.div>
    </motion.div>
    </ModalPortal>
  );
}

/* ================= ПРОСМОТРЩИК ================= */
export function StoryViewer({ userId, authorIds, chatId, onClose, initialStoryId, storiesOverride }: { userId: string; authorIds?: string[]; chatId?: string | null; onClose: () => void; initialStoryId?: string | null; storiesOverride?: db.StoryRow[] }) {
  const { user, tick, pushToast, openChat, setTab } = useApp();
  const [authorId, setAuthorId] = useState(userId);
  const [idx, setIdx] = useState(0);
  const [startReady, setStartReady] = useState(false);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replySending, setReplySending] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const [burstVisible, setBurstVisible] = useState(false);
  const progressRef = useRef(0);
  const burstTimerRef = useRef<number | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const animateStoryEmoji = useEnergyEnabled("emojiStatuses");

  const author = useMemo(() => db.getUser(authorId), [authorId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const chatMeta = useMemo(() => (chatId && user ? db.getChatMeta(chatId, user.id) : null), [chatId, user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    if (chatId) return sortStoriesAsc(storiesOverride ?? db.chatStories(chatId));
    if (storiesOverride) return sortStoriesAsc(storiesOverride.filter((s) => s.user_id === authorId));
    return sortStoriesAsc(user ? db.userProfileStories(authorId, user.id).filter((s) => {
      const active = s.created_at + s.duration_h * 3600000 > Date.now();
      return active || s.saved;
    }) : []);
  }, [user, authorId, chatId, tick, storiesOverride]); // eslint-disable-line react-hooks/exhaustive-deps
  const authorIdx = authorIds ? authorIds.indexOf(authorId) : -1;
  const cur = startReady ? list[idx] : undefined;
  /* Автор истории — тот, кто её опубликовал (в т.ч. от имени канала/группы).
     Раньше для историй чата authorId был равен viewer id, и статистика/удаление
     показывались всем зрителям. */
  const mine = !!user && !!cur && cur.user_id === user.id;

  const authorStories = (id: string) => sortStoriesAsc(user ? db.userProfileStories(id, user.id).filter((s) => {
    const active = s.created_at + s.duration_h * 3600000 > Date.now();
    return active || s.saved;
  }) : []);
  /* Переход к следующему/предыдущему автору ленты (как в Instagram/Telegram):
     пустые ленты пропускаем, на последнем авторе закрываем просмотрщик. */
  const switchAuthor = (dir: 1 | -1, settleIdx: "first" | "last") => {
    if (!authorIds || authorIds.length === 0) { onClose(); return; }
    let pos = authorIds.indexOf(authorId);
    if (pos < 0) pos = 0;
    for (let step = 1; step < authorIds.length; step++) {
      const nextPos = pos + dir * step;
      if (nextPos < 0 || nextPos >= authorIds.length) break;
      const nextId = authorIds[nextPos];
      if (nextId === authorId || (storiesOverride && nextId !== userId)) continue;
      const nextList = authorStories(nextId);
      if (!nextList.length) continue;
      progressRef.current = 0;
      setProgress(0);
      setIdx(settleIdx === "last" ? nextList.length - 1 : firstUnviewedStoryIndex(nextList, user?.id ?? ""));
      setAuthorId(nextId);
      return;
    }
    onClose();
  };
  const advanceStory = () => {
    if (idx < list.length - 1) setIdx((i) => i + 1);
    else if (authorIds && authorIdx >= 0 && authorIdx < authorIds.length - 1) switchAuthor(1, "first");
    else onClose();
  };
  const previousStory = () => {
    if (idx > 0) setIdx((i) => i - 1);
    else if (authorIds && authorIdx > 0) switchAuthor(-1, "last");
    else onClose();
  };

  useEffect(() => {
    if (!startReady || !cur || !user) return;
    if (cur.user_id !== user.id) db.markStoryViewed(cur.id, user.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur?.id, startReady]);

  /* Стартовая история: из профиля — конкретная (initialStoryId), из ленты — первая
     непросмотренная история автора; если все просмотрены — с первой. */
  const initAppliedRef = useRef(false);
  useEffect(() => {
    if (initAppliedRef.current || !user || list.length === 0) return;
    initAppliedRef.current = true;
    let i = 0;
    if (initialStoryId) {
      const found = list.findIndex((s) => s.id === initialStoryId);
      if (found >= 0) i = found;
    } else if (userId !== user.id) {
      i = firstUnviewedStoryIndex(list, user.id);
    }
    setIdx(i);
    setStartReady(true);
  }, [list, initialStoryId, user, userId]);

  useEffect(() => {
    setReplyOpen(false); setReplyText(""); setShowStats(false); setPaused(false);
  }, [cur?.id]);

  useEffect(() => () => { if (burstTimerRef.current) window.clearTimeout(burstTimerRef.current); }, []);

  useEscapeClose(true, onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) return;
      if (replyOpen || showStats) return;
      if (e.key === "ArrowRight") advanceStory();
      else if (e.key === "ArrowLeft") previousStory();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose, idx, list.length, authorIds, authorId, authorIdx, replyOpen, showStats]);

  const lastCurIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!startReady || !cur || paused || showStats || replyOpen) return;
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
        else if (authorIds && authorIdx >= 0 && authorIdx < authorIds.length - 1) switchAuthor(1, "first");
        else onClose();
      }
    }, 60);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur?.id, paused, idx, showStats, replyOpen, authorIds, authorId, authorIdx, list.length, startReady]);

  if (!user || !cur || (!author && !chatMeta)) return null;
  const likes = db.storyLikes(cur.id);
  const liked = likes.some((l) => l.user_id === user.id);
  const views = mine ? db.storyViews(cur.id) : [];
  const viewerIds = new Set<string>([...views.map((v) => v.user_id), ...likes.map((l) => l.user_id)]);
  const people = [...viewerIds].map((id) => ({ id, user: db.getUser(id) }));

  const popHeart = () => {
    if (!animateStoryEmoji) return;
    setBurstKey((k) => k + 1);
    setBurstVisible(true);
    if (burstTimerRef.current) window.clearTimeout(burstTimerRef.current);
    burstTimerRef.current = window.setTimeout(() => setBurstVisible(false), 900);
  };
  const likeCurrent = () => {
    if (cur.user_id === user.id) return;
    if (!db.isStoryLiked(cur.id, user.id)) {
      db.toggleStoryLike(cur.id, user.id);
      popHeart();
    }
  };
  const toggleLike = () => {
    if (cur.user_id === user.id) return;
    const nowLiked = db.toggleStoryLike(cur.id, user.id);
    if (nowLiked) popHeart();
  };
  const sendReply = async () => {
    const text = replyText.trim();
    if (!text || replySending || cur.user_id === user.id) return;
    setReplySending(true);
    try {
      const cid = db.materializeDirectChat(user.id, cur.user_id);
      db.sendMessage({ chatId: cid, senderId: user.id, senderName: user.name, kind: "text", text });
      setReplyText(""); setReplyOpen(false);
      pushToast("success", __t("Ответ отправлен"), __t("Сообщение доставлено в личный чат"));
    } catch { pushToast("error", __t("Не удалось отправить ответ")); }
    finally { setReplySending(false); }
  };
  const deleteCurrent = () => {
    const wasLast = idx >= list.length - 1;
    db.deleteStory(cur.id); pushToast("info", __t("История удалена"));
    if (list.length <= 1) onClose();
    else if (wasLast && idx > 0) setIdx(idx - 1);
  };

  return (
    <ModalPortal>
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.22, ease: "easeOut" }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onPointerDown={(e) => {
        const el = e.target as HTMLElement;
        if (el.closest("button,input")) return;
        swipeStartRef.current = { x: e.clientX, y: e.clientY };
        setPaused(true);
      }}
      onPointerUp={(e) => {
        const s = swipeStartRef.current;
        swipeStartRef.current = null;
        setPaused(false);
        if (s && e.clientY - s.y > 90 && Math.abs(e.clientX - s.x) < 80) onClose();
      }}
      onPointerCancel={() => { swipeStartRef.current = null; setPaused(false); }}
      className="fixed inset-0 z-[70] flex items-center justify-center story-shell" style={MODAL_BACKDROP}>
      <div className="relative h-full w-full max-w-[440px] flex flex-col overflow-hidden sm:rounded-[20px] sm:my-3 sm:h-[calc(100dvh-24px)]">
        {/* фото истории */}
        <div className="absolute inset-0 z-0"
          onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)}>
          <motion.img key={cur.id} initial={{ opacity: 0, scale: 1.015 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.25, ease: "easeOut" }}
            src={cur.data} alt={cur.caption ?? ""} draggable={false}
            onDoubleClick={likeCurrent}
            className="h-full w-full object-cover select-none" />
        </div>
        <div className="story-top-shade absolute inset-x-0 top-0 h-36 z-10 pointer-events-none" aria-hidden="true" />
        <div className="story-bottom-shade absolute inset-x-0 bottom-0 h-48 z-10 pointer-events-none" aria-hidden="true" />

        {/* прогресс-бары */}
        <div className="absolute top-2.5 left-2.5 right-2.5 z-30 flex gap-1">
          {list.map((s, i) => (
            <span key={s.id} className="h-[3px] flex-1 rounded-full overflow-hidden bg-[rgba(255,255,255,0.28)]">
              <span className="block h-full w-full origin-left rounded-full" style={{ background: "#fff", transform: `scaleX(${i < idx ? 1 : i === idx ? Math.min(progress, 100) / 100 : 0})` }} />
            </span>
          ))}
        </div>

        {/* шапка */}
        <div className="absolute top-6 left-3 right-3 z-30 flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              if (chatId) { onClose(); openChat(chatId); return; }
              if (!user || !author) return;
              if (cur.user_id === user.id) { onClose(); setTab("profile"); return; }
              const cid = db.openDirectChat(user.id, cur.user_id);
              onClose();
              openChat(cid);
            }}
            aria-label={chatId ? __t("Открыть чат") : mine ? __t("Открыть профиль") : __t("Написать {0}", { 0: author ? db.displayName(author) : "" })}
            title={chatId ? __t("Открыть чат") : mine ? __t("Мой профиль") : __t("Написать в личные сообщения")}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer group"
          >
            <span className="rounded-full p-[2px] shrink-0" style={{ background: "var(--acc)" }}>
              <span className="block rounded-full p-[1.5px]" style={{ background: "rgba(2,6,12,0.7)" }}>
                {chatMeta
                  ? <Avatar name={chatMeta.title || __t("Чат")} avatar={chatMeta.avatar} video={chatMeta.videoAvatar} size={34} />
                  : <Avatar name={author ? db.displayName(author) : "?"} avatar={author?.avatar} video={author?.video_avatar} size={34} />}
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="font-bold text-[13.5px] text-white truncate drop-shadow-sm block group-hover:underline">
                {chatMeta ? (chatMeta.title || __t("Чат")) : mine ? __t("Моя история") : (author ? db.displayName(author) : __t("История"))}
              </span>
              <span className="text-[11px] text-[rgba(255,255,255,0.72)] truncate block">
                {mine ? __t("{0}, {1} · {2} ч", { 0: formatDayLabel(cur.created_at), 1: formatTime(cur.created_at), 2: cur.duration_h }) : `${formatDayLabel(cur.created_at)}, ${formatTime(cur.created_at)}`}
              </span>
            </span>
          </button>
          <div className="flex items-center gap-0.5 shrink-0">
            {mine && (
              <>
                <button onClick={() => { setShowStats((v) => !v); setReplyOpen(false); }} title={__t("Статистика истории")} aria-label={__t("Статистика истории")}
                  className={`story-feed-btn rounded-full p-2 cursor-pointer control-motion ${showStats ? "text-[var(--acc)] bg-[rgba(255,255,255,0.16)]" : "text-white/85 hover:text-white"}`}>
                  <IconPoll size={18} />
                </button>
                <button onClick={() => { db.toggleStorySaved(cur.id); pushToast("info", cur.saved ? __t("Убрано из профиля") : __t("Сохранено в профиле")); }}
                  title={cur.saved ? __t("Убрать из профиля") : __t("Сохранить в профиле")} aria-label={cur.saved ? __t("Убрать из профиля") : __t("Сохранить в профиле")}
                  className={`story-feed-btn rounded-full p-2 cursor-pointer control-motion ${cur.saved ? "text-[var(--acc)] bg-[rgba(255,255,255,0.16)]" : "text-white/85 hover:text-white"}`}>
                  <IconBookmark size={17} />
                </button>
                <button onClick={deleteCurrent} title={__t("Удалить историю")} aria-label={__t("Удалить историю")}
                  className="story-feed-btn rounded-full p-2 text-white/85 hover:text-[var(--danger)] cursor-pointer control-motion">
                  <IconTrash size={17} />
                </button>
              </>
            )}
            <button onClick={onClose} aria-label={__t("Закрыть")} className="story-feed-btn rounded-full p-2 text-white/85 hover:text-white cursor-pointer control-motion">
              <IconClose size={20} />
            </button>
          </div>
        </div>

        {/* переход по тапу: слева — назад, справа — вперёд; удержание ставит на паузу */}
        <button className="absolute left-0 top-16 bottom-20 w-1/3 z-10 cursor-pointer" aria-label={__t("Назад")}
          onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)} onPointerCancel={() => setPaused(false)}
          onClick={previousStory} />
        <button className="absolute right-0 top-16 bottom-20 w-1/3 z-10 cursor-pointer" aria-label={__t("Далее")}
          onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)} onPointerCancel={() => setPaused(false)}
          onClick={advanceStory} />

        {/* всплывающее сердце при лайке */}
        <AnimatePresence>
          {burstVisible && (
            <motion.div key={burstKey} initial={{ opacity: 0, scale: 0.4, y: 0 }} animate={{ opacity: [0, 1, 1, 0], scale: [0.4, 1.28, 1, 1.08], y: [0, -10, -22, -34] }}
              transition={{ duration: 0.9, ease: "easeOut" }} exit={{ opacity: 0 }}
              className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center text-white">
              <span className="drop-shadow-lg"><HeartIcon size={92} filled /></span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* подпись */}
        {cur.caption && (
          <div className="absolute bottom-[92px] left-3 right-3 z-20 story-caption-glass rounded-2xl px-3.5 py-2.5 text-[13.5px] text-white font-medium leading-snug">
            {cur.caption}
          </div>
        )}

        {/* нижняя панель действий */}
        <div className="absolute bottom-0 left-0 right-0 z-30 px-3 pb-[calc(10px+env(safe-area-inset-bottom))] pt-3">
          {replyOpen ? (
            <div className="flex items-center gap-2">
              <input autoFocus className="story-reply-input flex-1 min-w-0 rounded-full px-4 py-2.5 text-[13.5px] text-white placeholder:text-white/60 outline-none"
                placeholder={__t("Написать ответ…")} value={replyText} onChange={(e) => setReplyText(e.target.value)} maxLength={500}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void sendReply(); } if (e.key === "Escape") setReplyOpen(false); }} />
              <button onClick={() => void sendReply()} disabled={!replyText.trim() || replySending} aria-label={__t("Отправить ответ")}
                className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--acc-ink)] disabled:opacity-50 cursor-pointer control-motion" style={{ background: "var(--acc)" }}>
                {replySending ? <Spinner size={16} /> : <SendIcon size={18} />}
              </button>
              <button onClick={() => setReplyOpen(false)} aria-label={__t("Отмена")} className="w-9 h-9 rounded-full flex items-center justify-center text-white/85 cursor-pointer" style={{ background: "rgba(255,255,255,0.14)" }}>
                <IconClose size={16} />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {!mine ? (
                <button onClick={() => setReplyOpen(true)} className="story-reply-pill flex-1 min-w-0 text-left rounded-full px-4 py-2.5 text-[13px] text-white/85 truncate cursor-pointer control-motion">
                  {__t("Ответить…")}</button>
              ) : (
                <button onClick={() => setShowStats((v) => !v)} className="story-reply-pill flex-1 min-w-0 flex items-center gap-2 rounded-full px-4 py-2.5 text-[13px] text-white/90 cursor-pointer control-motion">
                  <EyeIcon size={17} /><span>{views.length}</span>
                  <span className="ml-1 opacity-70">{__t("просмотров")}</span>
                  <span className="ml-auto flex items-center gap-1"><HeartIcon size={16} filled /> {likes.length}</span>
                </button>
              )}
              {!mine && (
                <>
                  <span className="flex items-center gap-1 text-[13px] font-bold text-white shrink-0" title={__t("Нравится")}>
                    <button onClick={toggleLike} aria-label={liked ? __t("Убрать лайк") : __t("Нравится")} aria-pressed={liked}
                      className={`w-10 h-10 rounded-full flex items-center justify-center cursor-pointer control-motion ${liked ? "text-[var(--danger)]" : "text-white"}`}
                      style={{ background: "rgba(2,6,12,0.34)" }}>
                      <HeartIcon size={23} filled={liked} />
                    </button>
                  </span>
                  <button onClick={() => { setReplyOpen(true); }} aria-label={__t("Ответить")} className="w-10 h-10 rounded-full flex items-center justify-center text-white cursor-pointer control-motion" style={{ background: "rgba(2,6,12,0.34)" }}>
                    <SendIcon size={20} />
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* статистика истории (владелец) */}
        <AnimatePresence>
          {mine && showStats && (
            <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="absolute bottom-0 left-0 right-0 z-40 story-sheet-glass rounded-t-[24px] p-5 max-h-[62%] overflow-y-auto scroll-slim">
              <div className="w-10 h-1 rounded-full mx-auto mb-4 bg-[var(--g-border-hi)]" />
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <div className="font-display font-bold text-[16px] text-white">{__t("Статистика истории")}</div>
                  <div className="text-[11.5px] text-white/60 mt-0.5">{formatDayLabel(cur.created_at)}, {formatTime(cur.created_at)}</div>
                </div>
                <button onClick={() => setShowStats(false)} aria-label={__t("Закрыть статистику")} className="rounded-full p-2 text-white/75 hover:text-white cursor-pointer" style={{ background: "rgba(255,255,255,0.12)" }}>
                  <IconClose size={17} />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 mb-4">
                <div className="story-stat-tile rounded-2xl p-3 text-center">
                  <div className="text-[22px] font-bold text-white">{views.length}</div>
                  <div className="text-[11px] text-white/65">{__t("просмотров")}</div>
                </div>
                <div className="story-stat-tile rounded-2xl p-3 text-center">
                  <div className="text-[22px] font-bold text-[var(--danger)] flex items-center justify-center gap-1"><HeartIcon size={20} filled />{likes.length}</div>
                  <div className="text-[11px] text-white/65">{__t("лайков")}</div>
                </div>
                <div className="story-stat-tile rounded-2xl p-3 text-center">
                  <div className="text-[22px] font-bold text-[var(--acc)]">{people.length}</div>
                  <div className="text-[11px] text-white/65">{__t("откликнулись")}</div>
                </div>
              </div>
              {people.length === 0 ? (
                <p className="text-[13px] text-white/65 text-center py-4">{__t("Пока нет просмотров и лайков — история появится в лентах у других пользователей.")}</p>
              ) : (
                <div className="space-y-0.5">
                  {people.map(({ id, user: u }) => {
                    const v = views.find((x) => x.user_id === id);
                    const l = likes.find((x) => x.user_id === id);
                    return (
                      <div key={id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                        <Avatar name={u?.name ?? "?"} avatar={u?.avatar} size={36} />
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-[13.5px] text-white truncate">{u?.name ?? (id === user.id ? user.name : __t("Пользователь"))}</div>
                          <div className="text-[11px] text-white/55 truncate">
                            {v ? __t("Просмотр · {0}, {1}", { 0: formatDayLabel(v.viewed_at), 1: formatTime(v.viewed_at) }) : __t("Только лайк")}
                          </div>
                        </div>
                        {l && <span className="text-[var(--danger)] shrink-0" title={__t("Нравится")}><HeartIcon size={18} filled /></span>}
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
    </ModalPortal>
  );
}
