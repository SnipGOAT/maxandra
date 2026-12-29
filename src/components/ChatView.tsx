import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import * as net from "../lib/net";
import * as router from "../lib/router";
import * as stickers from "../lib/stickers";
import * as groupCalls from "../lib/groupCalls";
import { globalPlayer } from "../lib/globalPlayer";
import { globalVideoPlayer } from "../lib/globalVideoPlayer";
import { WALLPAPER_PRESETS } from "../lib/wallpapers";
import { useApp } from "../state/store";
import { compressDataUrl, compressImage, dataUrlBytes, fileToDataURL, formatDayLabel, formatDuration, formatTime, plural, uid, uiLocale } from "../lib/utils";
import { snippetAroundMatch } from "../lib/search";
import HighlightText from "./HighlightText";
import { pickRecorderFormat, processRecordedVideo } from "../lib/video";
import { saveFileToDevice } from "../lib/fileSave";
import { useI18n } from "../lib/i18n";
import {
  Avatar, GlassButton, IconAttach, IconBack, IconBell, IconBellOff, IconCamera, IconChats, IconCheck, IconChevronDown, IconChevronUp, IconClose, IconCopy, IconDots, IconDownload, IconEdit, IconFileText,
  IconForward, IconGear, IconImage, IconInfo, IconMapPin, IconMegaphone, IconMic, IconMusic, IconPhone, IconPin, IconPlus, IconPoll, IconReply, IconSearch,
  IconSend, IconShare, IconSmile, IconStop, IconTrash, IconUsers, IconVideo, IconVolume, IconVolumeOff, IconWarning, IconLogout, MenuRow, Spinner,
  ErrorBoundary, MODAL_BACKDROP, ModalPortal, useEscapeClose,
} from "./ui";
import { Bubble, ForwardModal, ModalShell, REACTION_EMOJIS, VoicePreviewPanel, renderLinked } from "./ChatParts";
import { applyRichFormat, type FormatKind } from "../lib/richText";
import { applyMention, mentionCandidates, parseMentionTrigger } from "../lib/mentions";
import { NotificationBell } from "./NotificationBell";
import { LottieSticker } from "./LottieSticker";
import { StoryPublisher, StoryViewer } from "./Stories";
import LiveModal from "./LiveModal";
import { PhotoLightbox } from "./PhotoLightbox";
import { PhotoEditor } from "./PhotoEditor";

import { translate as __t } from "../lib/i18n";

const INPUT_EMOJIS = [
  // Смайлы и эмоции
  "😀", "😃", "😄", "😁", "😆", "😅", "😂", "🤣", "😊", "😇", "🙂", "🙃", "😉", "😌", "😍", "🥰",
  "😘", "😗", "😙", "😚", "😋", "😛", "😝", "😜", "🤪", "🤨", "🧐", "🤓", "😎", "🥳", "🤩", "😏",
  "😒", "😞", "😔", "😟", "😕", "🙁", "😣", "😖", "😫", "😩", "🥺", "😢", "😭", "😤", "😠", "😡",
  "🤯", "😳", "🥵", "🥶", "😱", "😨", "😰", "😥", "😓", "🤗", "🤔", "🤭", "🤫", "😴", "🤤", "😪",
  // Жесты и люди
  "👍", "👎", "👏", "🙌", "🤝", "🙏", "💪", "👌", "✌️", "🤞", "🫶", "👋", "🖐️", "☝️", "👀", "🫡",
  // Сердца и символы
  "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "💖", "💔", "💯", "🔥", "✨", "🌟", "⚡", "🎉",
  // Природа, еда, спорт, прочее
  "🎊", "🎁", "🎂", "🌊", "🌸", "🌹", "🌈", "☀️", "🌙", "⭐", "☕", "🍕", "🍔", "🍩", "🍓", "🥑",
  "⚽", "🏀", "🎮", "🎸", "🎵", "🚀", "✈️", "🚗", "🏠", "💡", "📌", "✅", "❌", "❄️", "🎄", "🐱",
];
const MUSIC_MENU_ICON = (
  <IconMusic size={16} />
);

interface MenuState { msg: db.MessageRow; x: number; y: number }
type FeedItem = { type: "day"; label: string; key: string } | { type: "unread"; key: string } | { type: "msg"; m: db.MessageRow };

const FEED_CHUNK_SIZE = 30;
function estimateMsgHeight(m: db.MessageRow): number {
  if (m.kind === "image" || m.kind === "video" || m.kind === "poll" || m.kind === "album") return 240;
  if (m.kind === "sticker") return (stickers.stickerImageSrc(m.text) || stickers.stickerLottieSrc(m.text)) ? 136 : 110;
  if (m.kind === "voice") return 96;
  if (m.kind === "file") return 84;
  return 48 + Math.min(6, Math.ceil((m.text || "").length / 60)) * 18;
}
/* Группируем ленту в чанки по 30 сообщений ОТ НАЧАЛА. Ключ чанка — его позиция
   в ленте, а не id сообщения: окно последних N сообщений сдвигается при
   приходе нового (старое выпадает), и ключи по id менялись бы на каждом
   сообщении — все чанки перемонтировались, история пропадала/мигала
   заглушками. Позиционные ключи сохраняют состояние near/высоту чанков и при
   добавлении в конец, и при подгрузке старых сообщений в начало. */
function buildFeedChunks(items: FeedItem[]): Array<{ key: string; items: FeedItem[]; estimate: number }> {
  const rawChunks: FeedItem[][] = [];
  let cur: FeedItem[] = [];
  let msgs = 0;
  for (const it of items) {
    if (it.type === "msg" && msgs >= FEED_CHUNK_SIZE) { rawChunks.push(cur); cur = []; msgs = 0; }
    cur.push(it);
    if (it.type === "msg") msgs++;
  }
  if (cur.length) rawChunks.push(cur);
  return rawChunks.map((forward, idx) => {
    const estimate = Math.max(48, forward.reduce((s, x) => s + (x.type === "msg" ? estimateMsgHeight(x.m) : 44), 0));
    return { key: `chunk-${idx}`, items: forward, estimate };
  });
}
function FeedChunk({
  chunkKey, items, estimate, initialNear, focusId, heightCache, renderItem,
}: {
  chunkKey: string; items: FeedItem[]; estimate: number; initialNear: boolean;
  focusId: string | null; heightCache: Map<string, number>; renderItem: (item: FeedItem) => ReactNode;
}) {
  const [near, setNear] = useState(initialNear);
  const ref = useRef<HTMLDivElement>(null);
  const hasFocus = useMemo(() => !!focusId && items.some((x) => x.type === "msg" && x.m.id === focusId), [focusId, items]);
  useEffect(() => { if (hasFocus) setNear(true); }, [hasFocus]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setNear(true); return; }
    const io = new IntersectionObserver((entries) => {
      const e = entries[0];
      if (e) setNear(e.isIntersecting);
    }, { rootMargin: "900px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) heightCache.set(chunkKey, h);
    };
    measure();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") { ro = new ResizeObserver(measure); ro.observe(el); }
    return () => ro?.disconnect();
  }, [near, chunkKey, heightCache, items]);
  const placeholderHeight = heightCache.get(chunkKey) ?? estimate;
  return (
    <div ref={ref} className={near ? "flex flex-col gap-2" : undefined} style={near ? undefined : { height: placeholderHeight }} data-chunk={chunkKey}>
      {near ? items.map((item) => renderItem(item)) : null}
    </div>
  );
}

function ChatViewInner({ chatId, pendingChatId = null, metaOverride = null, threadPostId = null, onCloseThread }: { chatId: string; pendingChatId?: string | null; metaOverride?: db.ChatMeta | null; threadPostId?: string | null; onCloseThread?: () => void }) {
  const isThread = !!threadPostId;
  const { user, tick, closeChat, openChat, presence, lastSeen, typing, sendTyping, clearTyping, pushToast, settings, highlight, clearHighlight, openUserProfile, unreadNotificationsCount, notifications, notificationsHasMore, loadMoreNotifications, markNotificationRead, markAllNotificationsRead, deleteNotification, clearAllNotifications } = useApp();
  const { t } = useI18n();
  /* Слабому железу — без layout-анимации высоты (height 0<->auto заставляет браузер
     каждый кадр пересчитывать layout): блоки поиска/закрепа просто появляются (opacity). */

  const [text, setText] = useState("");
  const [textSelection, setTextSelection] = useState<{ start: number; end: number } | null>(null);
  const [replyTo, setReplyTo] = useState<db.MessageRow | null>(null);
  const [editing, setEditing] = useState<db.MessageRow | null>(null);
  const [editReplace, setEditReplace] = useState<{ kind: "image" | "file"; b64: string; file?: File; name: string; mime: string } | null>(null);
  const editReplaceRef = useRef(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  
  // Mention autocomplete
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionSuggestions, setMentionSuggestions] = useState<Array<{ id: string; name: string; username: string; avatar: string | null; video_avatar?: string | null }>>([]);
  const [showMentions, setShowMentions] = useState(false);
  const mentionTriggerRef = useRef<number>(-1);

  const [pickerFor, setPickerFor] = useState<string | null>(null);
  const [hoveredMsg, setHoveredMsg] = useState<string | null>(null);
  const hoverTimeoutRef = useRef<number | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState<"emoji" | "stickers" | "gif">("emoji");
  const [gifQuery, setGifQuery] = useState("");
  const [gifResults, setGifResults] = useState<net.GifResult[]>([]);
  const [gifLoading, setGifLoading] = useState(false);
  const gifSeqRef = useRef(0);
  const [attachOpen, setAttachOpen] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [videoModal, setVideoModal] = useState<{ src: string; name: string; poster: string | null } | null>(null);
  useEscapeClose(!!lightbox, () => setLightbox(null));
  useEscapeClose(!!videoModal, () => setVideoModal(null));
  const [pendingImages, setPendingImages] = useState<Array<{ key: string; b64: string; name: string; mime: string; width?: number; height?: number }>>([]);
  const [imageEditor, setImageEditor] = useState<{ src: string; index: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [caption, setCaption] = useState("");
  const [sendingFile, setSendingFile] = useState(false);
  const [fileProgress, setFileProgress] = useState(0);
  const [pendingFile, setPendingFile] = useState<{ b64?: string; file?: File; name: string; mime: string; size: number } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);
  const [searchListOpen, setSearchListOpen] = useState(false);
  const [searchNavigated, setSearchNavigated] = useState(false);
  const [serverSearchState, setServerSearchState] = useState<{ q: string; rows: db.MessageRow[] } | null>(null);
  const [scrollTargetId, setScrollTargetId] = useState<string | null>(null);
  const heightCacheRef = useRef<Map<string, number>>(new Map());
  const [headMenu, setHeadMenu] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const [forwardMsg, setForwardMsg] = useState<db.MessageRow | null>(null);
  const [confirmDel, setConfirmDel] = useState<db.MessageRow | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState(0);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const [dividerId, setDividerId] = useState<string | null>(() => (user ? db.firstUnreadId(chatId, user.id) : null));
  const [infoMsg, setInfoMsg] = useState<db.MessageRow | null>(null);
  const [replyCache, setReplyCache] = useState<Map<string, db.MessageRow>>(() => new Map());
  const replyFetchedRef = useRef<Set<string>>(new Set());
  const [pollOpen, setPollOpen] = useState(false);
  const [scheduleText, setScheduleText] = useState<string | null>(null);
  /* голос */
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [pendingVoice, setPendingVoice] = useState<{ src: string; dur: number; mime: string } | null>(null);
  /* видео */
  const [videoRecording, setVideoRecording] = useState(false);
  const [vidSec, setVidSec] = useState(0);
  const [pendingVideo, setPendingVideo] = useState<{ src: string; dur: number; poster: string | null } | null>(null);
  const [videoProcessing, setVideoProcessing] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [calling, setCalling] = useState(false); // состояние вызова
  /* Открытая ветка комментариев к посту (канал/группа). */
  const [threadPost, setThreadPost] = useState<string | null>(null);
  /* Прямой эфир канала/группы: активный эфир для баннера + модалка ведущего/зрителя. */
  const [liveInfo, setLiveInfo] = useState<net.LiveInfo | null>(null);
  const [liveViewLive, setLiveViewLive] = useState<net.LiveInfo | null>(null);
  const [liveHostOpen, setLiveHostOpen] = useState(false);
  const [liveViewOpen, setLiveViewOpen] = useState(false);
  /* Системная кнопка «назад»/Escape закрывают открытые слои чата по очереди. */
  useEscapeClose(attachOpen, () => setAttachOpen(false));
  useEscapeClose(emojiOpen, () => setEmojiOpen(false));
  useEscapeClose(!!menu, () => setMenu(null));
  useEscapeClose(headMenu, () => setHeadMenu(false));
  useEscapeClose(searchOpen, () => { if (searchQ.trim()) setSearchQ(""); else setSearchOpen(false); });
  useEscapeClose(!!threadPost, () => setThreadPost(null));

  /* ---------- окно ленты: последние N сообщений, догрузка вверх наращивает окно ----------
   * Раньше было «первые 50 за всё время» (ORDER ASC LIMIT 50 OFFSET) — в чатах
   * длиннее 50 новые сообщения не появлялись никогда. Теперь окно растёт от конца. */
  /* Первый кадр чата рисует только последние 12 сообщений — остальные до 30
     догружаются маленькими порциями после отрисовки, чтобы открытие чата
     не блокировало главный поток на телефоне. */
  const FIRST_PAINT_LIMIT = 12;
  const [loadedCount, setLoadedCount] = useState(FIRST_PAINT_LIMIT);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const initialLimit = 30;
  const preserveScrollRef = useRef<{ h: number; t: number } | null>(null);
  const lastRenderedIdRef = useRef<string | null>(null);
  const renderedChatRef = useRef<string | null>(null);
  const historyLoadingRef = useRef(false);
  const historyHasMoreRef = useRef(true);
  const jumpTopPendingRef = useRef(false);
  const stickBottomRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const scrollIntentRef = useRef<"up" | "down" | null>(null);
  const feedTouchYRef = useRef<number | null>(null);
  const scrollMsgTimerRef = useRef<number | null>(null);
  const scrollNavRunRef = useRef(0);
  const scrollNavTimersRef = useRef<number[]>([]);

  const scrollRef = useRef<HTMLDivElement>(null);
  /* Отменяет отложенную навигацию к сообщению (пин/ответ/гиперссылка),
     если пользователь сам начал листать ленту. */
  const cancelScrollNavigation = useCallback(() => {
    scrollNavRunRef.current += 1;
    if (scrollMsgTimerRef.current) {
      window.clearInterval(scrollMsgTimerRef.current);
      scrollMsgTimerRef.current = null;
    }
    for (const t of scrollNavTimersRef.current) window.clearTimeout(t);
    scrollNavTimersRef.current = [];
    programmaticScrollRef.current = false;
  }, []);
  /* Заморозка живого фона на время скролла ленты (фаза A4): таймер перезапускается
     на каждом событии скролла, атрибут снимается через 150 мс после последнего. */

  /* Стрелки быстрого перехода в начало/конец чата (видимость — от позиции скролла) */
  const [showJumpTop, setShowJumpTop] = useState(false);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const jumpToTop = () => {
    const el = scrollRef.current;
    if (!el) return;
    cancelScrollNavigation();
    stickBottomRef.current = false;
    scrollIntentRef.current = "up";
    if (loadedCount < totalMsgCount) {
      jumpTopPendingRef.current = true;
      startTransition(() => setLoadedCount(totalMsgCount));
    } else {
      el.scrollTo({ top: 0 });
      if (net.isServer() && historyHasMoreRef.current) void loadOlderHistory();
    }
  };
  const jumpToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    cancelScrollNavigation();
    stickBottomRef.current = true;
    scrollIntentRef.current = null;
    /* Мгновенно: плавный скролл на тысячи пикселей в фоне/на слабом железе
       может не доезжать (проверено: dist оставался ~5800px) */
    el.scrollTo({ top: el.scrollHeight });
  };
  const fileImgRef = useRef<HTMLInputElement>(null);
  const fileDocRef = useRef<HTMLInputElement>(null);
  const replaceImgRef = useRef<HTMLInputElement>(null);
  const replaceDocRef = useRef<HTMLInputElement>(null);
  /* чаты, для которых уже пробовали «долечить» битые вложения — чтобы не зациклиться */
  const healTried = useRef<Set<string>>(new Set());
  const taRef = useRef<HTMLTextAreaElement>(null);
  /* Горячие клавиши: фокус в поле ввода и поиск по открытому чату. */
  useEffect(() => {
    const onFocus = () => { taRef.current?.focus(); };
    const onSearch = () => { setSearchOpen(true); };
    const onScrollKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (["PageUp", "ArrowUp", "Home"].includes(e.key)) {
        cancelScrollNavigation();
        scrollIntentRef.current = "up";
        stickBottomRef.current = false;
      } else if (["PageDown", "ArrowDown", "End"].includes(e.key)) {
        scrollIntentRef.current = "down";
      }
    };
    window.addEventListener("maxandra:focus-composer", onFocus);
    window.addEventListener("maxandra:chat-search", onSearch);
    window.addEventListener("keydown", onScrollKey);
    return () => {
      window.removeEventListener("maxandra:focus-composer", onFocus);
      window.removeEventListener("maxandra:chat-search", onSearch);
      window.removeEventListener("keydown", onScrollKey);
    };
  }, [cancelScrollNavigation]);
  const textRef = useRef("");
  const msgEls = useRef<Map<string, HTMLDivElement>>(new Map());
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recSecRef = useRef(0);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const mediaGenRef = useRef(0);
  const recStartingRef = useRef(false);
  const vidStartingRef = useRef(false);
  const videoRecRef = useRef<MediaRecorder | null>(null);
  const vidTimerRef = useRef<number | null>(null);
  const vidPreviewRef = useRef<HTMLVideoElement>(null);
  const vidSecRef = useRef(0);
  const videoMimeRef = useRef("video/mp4");
  const longPressRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);
  textRef.current = text;
  recSecRef.current = recSec;
  vidSecRef.current = vidSec;

  const meta = metaOverride ?? (user ? db.getChatMeta(chatId, user.id) : null);
  /* Личный чат ещё не создан на сервере: материализуем его при первом сообщении или черновике. */
  const ensureWriteChat = useCallback((): string => {
    if (!pendingChatId || !user) return chatId;
    const otherId = db.pendingDirectOtherId(pendingChatId);
    if (!otherId) return chatId;
    return db.materializeDirectChat(user.id, otherId);
  }, [pendingChatId, chatId, user]);
  const messages = useMemo(
    () => (threadPostId ? db.listThreadComments(chatId, threadPostId) : db.listMessagesRecent(chatId, loadedCount)),
    [chatId, threadPostId, loadedCount, tick]
  ); // eslint-disable-line react-hooks/exhaustive-deps
  const totalMsgCount = useMemo(
    () => (threadPostId ? db.listThreadComments(chatId, threadPostId).length : db.countMessages(chatId)),
    [chatId, threadPostId, tick]
  ); // eslint-disable-line react-hooks/exhaustive-deps
  /* Ветка комментариев: подгружаем все комментарии поста с сервера (снапшот несёт только посты). */
  useEffect(() => {
    if (!threadPostId || !net.isServer()) return;
    let alive = true;
    void net.apiMessageComments(threadPostId).then((res) => {
      if (!alive) return;
      db.importComments({
        postId: res.postId || threadPostId,
        comments: res.comments, reactions: res.reactions, votes: res.votes, reads: res.reads, hasMore: res.hasMore,
      });
    }).catch(() => { /* сеть недоступна — покажем локальные */ });
    return () => { alive = false; };
  }, [threadPostId]);
  /* Прямой эфир: активный эфир чата (переживает перезагрузку) + live-события WS. */
  useEffect(() => {
    const mt = meta?.type;
    if (!mt || mt === "direct" || threadPostId || !net.isServer()) { setLiveInfo(null); return; }
    let alive = true;
    void net.apiGetLive(chatId).then((r) => { if (alive) setLiveInfo(r.live); }).catch(() => { /* нет эфира */ });
    const off = net.addLiveHandler((msg) => {
      const msgChat = String(msg.chatId || (msg.live as { chat_id?: string } | undefined)?.chat_id || "");
      if (msgChat !== chatId) return;
      const kind = String(msg.kind || "");
      if (kind === "started") {
        const lv = msg.live as net.LiveInfo;
        if (lv && lv.id) {
          setLiveInfo(lv);
          pushToast("info", __t("Прямой эфир"), __t("{0} — нажмите «Смотреть»", { 0: lv.title || __t("Эфир") }));
        }
      } else if (kind === "ended") {
        setLiveInfo((prev) => (prev && prev.id === String(msg.liveId) ? null : prev));
      }
    });
    return () => { alive = false; off(); };
  }, [chatId, meta?.type, threadPostId, pushToast]);
  const reactions = useMemo(() => db.reactionsForChat(chatId), [chatId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const readSet = useMemo(() => (user ? db.readsByOthers(chatId, user.id) : new Set<string>()), [chatId, user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const deliveredSet = useMemo(() => (user ? db.deliveriesByOthers(chatId, user.id) : new Set<string>()), [chatId, user, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const pinnedMsgs = useMemo(() => db.pinnedMessagesForChat(chatId, user?.id), [chatId, user?.id, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const pinnedCurId = pinnedMsgs.length ? pinnedMsgs[Math.min(pinnedIndex, pinnedMsgs.length - 1)]?.message_id ?? null : null;
  const votes = useMemo(() => db.pollVotesForChat(chatId), [chatId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  /* Группировка реакций/голосов по message_id один раз (O(n)) — раньше каждый
     пузырь фильтровал весь массив на каждом рендере (O(n²) в длинных чатах). */
  const reactionsByMsg = useMemo(() => {
    const m = new Map<string, typeof reactions>();
    for (const r of reactions) { const id = String(r.message_id); const arr = m.get(id); if (arr) arr.push(r); else m.set(id, [r]); }
    return m;
  }, [reactions]);
  const votesByMsg = useMemo(() => {
    const m = new Map<string, typeof votes>();
    for (const v of votes) { const id = String(v.message_id); const arr = m.get(id); if (arr) arr.push(v); else m.set(id, [v]); }
    return m;
  }, [votes]);
  const votesFor = useCallback((msgId: string) => votesByMsg.get(msgId) ?? [], [votesByMsg]);
  const pinnedIds = useMemo(() => new Set(pinnedMsgs.map((p) => p.message_id)), [pinnedMsgs]);
  const localSearchResults = useMemo(() => (searchQ.trim() ? db.searchInChat(chatId, searchQ) : []), [chatId, searchQ, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const q = searchQ.trim();
    if (!q || !net.isServer()) { setServerSearchState(null); return; }
    let alive = true;
    const t = window.setTimeout(() => {
      void net.apiSearchChatMessages(chatId, q).then((rows) => {
        if (!alive) return;
        setServerSearchState({ q, rows: rows as unknown as db.MessageRow[] });
      });
    }, 300);
    return () => { alive = false; window.clearTimeout(t); };
  }, [chatId, searchQ]);
  /* Сервер может вернуть и собственное отложенное сообщение — в ленте его ещё нет,
     поэтому в результатах поиска показываем только реально видимые сообщения. */
  const serverSearchRows = useMemo(() => {
    if (!(net.isServer() && serverSearchState?.q === searchQ.trim())) return [];
    return serverSearchState.rows.filter((r) => {
      try {
        const ex = JSON.parse(String((r as unknown as { extra?: string }).extra || "{}")) as { scheduledAt?: number; delivered?: number };
        return !(ex.scheduledAt && !ex.delivered);
      } catch { return true; }
    });
  }, [serverSearchState, searchQ]);
  /* Объединяем серверную историю (FTS) с локальными совпадениями: локальный поиск
     умеет имена файлов и вложения, сервер — старые сообщения вне локального окна. */
  const searchResults = useMemo(() => {
    const map = new Map<string, db.MessageRow>();
    for (const r of [...serverSearchRows, ...localSearchResults]) if (!map.has(String(r.id))) map.set(String(r.id), r);
    return [...map.values()].sort((a, b) => (Number(b.created_at) || 0) - (Number(a.created_at) || 0)).slice(0, 50);
  }, [serverSearchRows, localSearchResults]);
  const searchActive = searchOpen && !!searchQ.trim() && searchResults.length > 0;
  const safeSearchIndex = Math.min(searchIndex, Math.max(0, searchResults.length - 1));
  useEffect(() => { setSearchIndex(0); setSearchListOpen(false); setSearchNavigated(false); }, [searchQ, chatId]);

  const msgById = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  const reactionArr = useCallback((msgId: string) => reactionsByMsg.get(msgId) ?? [], [reactionsByMsg]);

  /* «Печатает…» только пока не истёк TTL записи (раньше висело вечно) */
  const typingRaw = typing[chatId];
  const [typingNow, setTypingNow] = useState(() => Date.now());
  useEffect(() => {
    if (!typingRaw || !Object.keys(typingRaw).length) return;
    const iv = window.setInterval(() => setTypingNow(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, [typingRaw]);
  const typingInfo = typingRaw && Object.values(typingRaw).some((t) => t.until > typingNow) ? typingRaw : undefined;
  const pendingScheduled = useMemo(
    () => messages.filter((m) => m.sender_id === user?.id && db.isScheduledPending(m)),
    [messages, user]
  );

  if (!user || !meta) return null;
  const saved = db.isSavedChat(meta);
  const isDirect = meta.type === "direct";
  const myRole = db.myRole(chatId, user.id);
  /* В личных чатах имя — у собеседника (meta.title пустое), иначе — название чата/группы/канала */
  const title = isDirect ? (meta.other ? db.displayName(meta.other) : __t("Диалог")) : (meta.title || __t("Чат"));
  const otherSeenTs = isDirect && meta.other ? Math.max(meta.other.last_seen ?? 0, lastSeen[meta.other.id] ?? 0) : 0;
  /* если собеседник скрывает время входа — показываем «был(а) недавно» и не светим «в сети» */
  const otherHideSeen = isDirect && meta.other ? db.getSettings(meta.other.id).prefs.hideLastSeen : false;
  const otherOnline = !!(isDirect && meta.other && presence[meta.other.id] !== undefined && !otherHideSeen);
  const subtitle = saved
    ? __t("ваши заметки и пересланные сообщения")
    : isDirect
      ? meta.other
        ? otherOnline
          ? __t("в сети")
          : otherHideSeen
            ? __t("был(а) недавно")
            : otherSeenTs > 0
              ? __t("был(а) {0}", { 0: formatLastSeen(otherSeenTs) })
              : __t("был(а) недавно")
        : ""
      : meta.type === "channel"
        ? `${meta.members.length} ${plural(meta.members.length, __t("подписчик"), __t("подписчика"), __t("подписчиков"))}${meta.description ? " · " + meta.description : ""}`
        : `${meta.members.length} ${plural(meta.members.length, __t("участник"), __t("участника"), __t("участников"))}${meta.description ? " · " + meta.description : ""}`;
  const memberById = new Map(meta.members.map((m) => [m.id, m]));
  const memberLabel = (id: string) => { const m = memberById.get(id); return m ? db.displayName(m) : "…"; };
  const memberTagOf = (id: string): string | null => {
    const m = memberById.get(id);
    if (!m) return null;
    if (m.role === "owner") return __t("Владелец");
    const custom = String(m.tag || "").trim();
    if (custom) return custom;
    if (m.role === "admin") return __t("Админ");
    if (m.role === "moderator") return __t("Модератор");
    return null;
  };
  const isManager = myRole === "owner" || myRole === "admin";
  /* Писать могут: личные чаты — всегда; группы — все участники; каналы — только
     owner/админы (комментарии в ветке под постом — все подписчики, кроме заглушённых). */
  const mutedHere = !isDirect && (db.isChatMuted(chatId, user.id) || db.isChatBanned(chatId, user.id));
  const canPost = isThread
    ? (!!myRole && !mutedHere)
    : (!mutedHere && (isDirect || meta.type === "group" || isManager));
  const otherBlocked = isDirect && meta.other ? db.isBlocked(user.id, meta.other.id) : false;
  const isChannelReader = !isThread && meta.type === "channel" && !myRole;

  /* ---------- эффекты ---------- */
  useEffect(() => {
    /* Отметка «прочитано» только для видимой вкладки: в фоне не отправляем
       read-чек. Небольшая задержка — сначала кадр открытого чата, потом запись
       в БД и рассылка read.add, иначе открытие делает второй синхронный рендер. */
    if (!user) return;
    let timer = 0;
    const mark = () => {
      if (document.visibilityState !== "hidden" && db.hasUnread(chatId, user.id)) db.markChatRead(chatId, user.id);
    };
    timer = window.setTimeout(mark, 80);
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") {
        window.clearTimeout(timer);
        timer = window.setTimeout(mark, 80);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", onVisibility); };
  }, [chatId, user, tick]);
  /* Цитаты ответов на старые сообщения вне локального окна: подгружаем
     родителя с сервера и показываем в блоке ответа. */
  useEffect(() => {
    if (!net.isServer()) return;
    const missing = new Set<string>();
    for (const m of messages) {
      if (!m.reply_to) continue;
      if (msgById.has(m.reply_to) || replyFetchedRef.current.has(m.reply_to) || replyCache.has(m.reply_to)) continue;
      missing.add(m.reply_to);
    }
    if (!missing.size) return;
    let alive = true;
    for (const rid of missing) {
      replyFetchedRef.current.add(rid);
      void net.fetchMessage(rid).then((row) => {
        if (!alive || !row || String(row.chat_id || "") !== chatId) return;
        setReplyCache((prev) => {
          if (prev.has(rid)) return prev;
          const next = new Map(prev);
          next.set(rid, row as unknown as db.MessageRow);
          return next;
        });
      }).catch(() => { /* повторим при следующем рендере */ });
    }
    return () => { alive = false; };
  }, [messages, msgById, chatId, replyCache]);
  /* Превью закреплённого сообщения вне локального окна (как в Telegram):
     подгружаем текст с сервера, чтобы плашка не показывала «Сообщение». */
  useEffect(() => {
    if (!net.isServer() || !pinnedCurId) return;
    if (msgById.has(pinnedCurId) || replyFetchedRef.current.has(pinnedCurId) || replyCache.has(pinnedCurId)) return;
    replyFetchedRef.current.add(pinnedCurId);
    let alive = true;
    void net.fetchMessage(pinnedCurId).then((row) => {
      if (!alive || !row || String(row.chat_id || "") !== chatId) return;
      setReplyCache((prev) => {
        if (prev.has(pinnedCurId)) return prev;
        const next = new Map(prev);
        next.set(pinnedCurId, row as unknown as db.MessageRow);
        return next;
      });
    }).catch(() => { replyFetchedRef.current.delete(pinnedCurId); });
    return () => { alive = false; };
  }, [pinnedCurId, msgById, chatId, replyCache]);
  /* «Долечивание» вложений: если у сообщения нет ни данных, ни ссылки на серверный
     файл (остаток от старых сбоев), один раз перезапрашиваем снапшот — серверная
     копия почти всегда содержит file_ref, и вложение снова становится видимым. */
  useEffect(() => {
    if (!user || !db.isServer() || healTried.current.has(chatId)) return;
    const broken = messages.some((m) =>
      (m.kind === "image" || m.kind === "file" || m.kind === "voice" || m.kind === "video") && !m.file_data && !m.file_ref);
    if (broken) {
      healTried.current.add(chatId);
      void db.resyncNow();
    }
  }, [messages, user, chatId]);
  /* Скролл: вниз — при смене чата и при новых сообщениях у нижнего края;
     вверх при догрузке истории — с сохранением позиции (preserveScrollRef). */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const lastId = messages.length ? messages[messages.length - 1].id : null;
    if (jumpTopPendingRef.current) {
      jumpTopPendingRef.current = false;
      preserveScrollRef.current = null;
      el.scrollTo({ top: 0 });
      lastRenderedIdRef.current = lastId;
      renderedChatRef.current = chatId;
      return;
    }
    if (preserveScrollRef.current) {
      const d = el.scrollHeight - preserveScrollRef.current.h;
      el.scrollTop = preserveScrollRef.current.t + d;
      preserveScrollRef.current = null;
      lastRenderedIdRef.current = lastId;
      renderedChatRef.current = chatId;
      return;
    }
    const chatChanged = renderedChatRef.current !== chatId;
    const newLast = lastId !== null && lastId !== lastRenderedIdRef.current;
    renderedChatRef.current = chatId;
    lastRenderedIdRef.current = lastId;
    if (chatChanged) {
      cancelScrollNavigation();
      stickBottomRef.current = true;
      scrollIntentRef.current = null;
      el.scrollTo({ top: el.scrollHeight });
      window.setTimeout(() => {
        const e2 = scrollRef.current;
        if (e2 && e2.scrollHeight - e2.clientHeight < 60) setDividerId(null);
      }, 300);
      return;
    }
    if (newLast) {
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 220;
      const lm = messages[messages.length - 1];
      if (lm?.sender_id === user?.id) {
        cancelScrollNavigation();
        scrollIntentRef.current = null;
        stickBottomRef.current = true;
        el.scrollTo({ top: el.scrollHeight });
      } else if (nearBottom && stickBottomRef.current && !programmaticScrollRef.current) {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, chatId]);
  const loadOlderHistory = useCallback(async () => {
    if (isThread || !net.isServer() || historyLoadingRef.current || !historyHasMoreRef.current) return;
    historyLoadingRef.current = true;
    setLoadingOlder(true);
    try {
      const oldest = db.listMessages(chatId, 1, 0)[0];
      const res = await net.apiChatMessages(chatId, oldest?.created_at, oldest?.id, 100);
      if (res.messages.length) {
        const added = db.importHistoryMessages(res);
        historyHasMoreRef.current = !!res.hasMore;
        if (added > 0) {
          const el = scrollRef.current;
          if (el) preserveScrollRef.current = { h: el.scrollHeight, t: el.scrollTop };
          startTransition(() => setLoadedCount((c) => c + added));
        }
      } else {
        historyHasMoreRef.current = false;
      }
    } catch { /* сеть недоступна — повторим при следующей прокрутке */ }
    finally { historyLoadingRef.current = false; setLoadingOlder(false); }
  }, [chatId]);
  const showJumpTopRef = useRef(false);
  const showJumpBottomRef = useRef(false);
  const growGuardRef = useRef(false);
  const growTimerRef = useRef<number | null>(null);
  const handleFeedScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    /* Стрелки быстрой навигации: в начало/конец чата; порог меняется редко —
       не дёргаем setState на каждый scroll-event. */
    const nextTop = el.scrollTop > 350;
    if (nextTop !== showJumpTopRef.current) { showJumpTopRef.current = nextTop; setShowJumpTop(nextTop); }
    const nextBottom = el.scrollHeight - el.scrollTop - el.clientHeight > 350;
    if (nextBottom !== showJumpBottomRef.current) { showJumpBottomRef.current = nextBottom; setShowJumpBottom(nextBottom); }
    /* Прижатие к низу управляется только явными действиями (открытие чата,
       отправка своего сообщения, кнопка «в конец», прокрутка вниз пользователем).
       События скролла во время плавного перехода к сообщению или случайный
       «недолёт» до низа не должны возвращать ленту вниз. */
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (!programmaticScrollRef.current && distFromBottom <= 2 && scrollIntentRef.current !== "up") {
      stickBottomRef.current = true;
      scrollIntentRef.current = null;
    }
    if (dividerId && distFromBottom < 150) setDividerId(null);
    /* Догрузка старых сообщений: окно наращивается от конца истории. */
    if (!programmaticScrollRef.current && el.scrollTop < 100) {
      if (!growGuardRef.current && loadedCount < totalMsgCount) {
        growGuardRef.current = true;
        const prev = { h: el.scrollHeight, t: el.scrollTop };
        preserveScrollRef.current = prev;
        setLoadingOlder(true);
        startTransition(() => setLoadedCount((c) => Math.min(totalMsgCount, c + 10)));
        if (growTimerRef.current) window.clearTimeout(growTimerRef.current);
        growTimerRef.current = window.setTimeout(() => {
          growGuardRef.current = false;
          growTimerRef.current = null;
          setLoadingOlder(false);
        }, 120);
      } else if (!growGuardRef.current && !loadingOlder && historyHasMoreRef.current) {
        void loadOlderHistory();
      }
    }
  }, [dividerId, loadingOlder, loadedCount, totalMsgCount, initialLimit, loadOlderHistory]);
  useEffect(() => {
    setText(""); setPickerFor(null); setEmojiOpen(false); setAttachOpen(false); setPendingImages([]); setImageEditor(null);
    setCaption(""); setPendingVoice(null); setPendingFile(null); setEditReplace(null);
    editReplaceRef.current = false; setPinnedIndex(0); setReplyTo(null); setEditing(null);
    cancelScrollNavigation();
    stickBottomRef.current = true;
    scrollIntentRef.current = null;
    feedTouchYRef.current = null;
    setScrollTargetId(null);
    setLoadedCount(FIRST_PAINT_LIMIT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);
  /* Высота чанков меняется по мере догрузки/ленивого монтажа — если пользователь внизу,
     держим ленту прижатой к последнему сообщению, а не оставляем его ниже экрана. */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const content = el.firstElementChild as HTMLElement | null;
    if (!content || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (!stickBottomRef.current || preserveScrollRef.current || jumpTopPendingRef.current || programmaticScrollRef.current) return;
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (gap > 2) el.scrollTop = el.scrollHeight;
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [chatId]);
  /* Догрузка окна после первого кадра: мелкими порциями по 6 сообщений,
     с сохранением позиции скролла (пользователь остаётся внизу чата). */
  useEffect(() => {
    if (isThread || loadedCount >= initialLimit || loadedCount >= totalMsgCount) return;
    const timer = window.setTimeout(() => {
      const el = scrollRef.current;
      if (el) preserveScrollRef.current = { h: el.scrollHeight, t: el.scrollTop };
      setLoadedCount((c) => (c < initialLimit ? Math.min(initialLimit, c + 6) : c));
    }, 90);
    return () => window.clearTimeout(timer);
  }, [loadedCount, initialLimit, totalMsgCount, chatId]);
  useEffect(() => {
    if (!highlight || highlight.chatId !== chatId) return;
    const t = window.setTimeout(() => { scrollToMessage(highlight.msgId); clearHighlight(); }, 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight, chatId, tick]);
  useEffect(() => {
    // восстановление черновика (в ветке комментариев черновик чата не трогаем)
    if (isThread) { setText(""); return; }
    const d = db.getDraftSafe(user.id, chatId);
    if (d) setText(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, threadPostId]);
  useEffect(() => () => {
    /* Смена чата/размонтирование инвалидирует незавершённый getUserMedia и
       гарантированно освобождает микрофон/камеру. */
    mediaGenRef.current += 1;
    recStartingRef.current = false;
    vidStartingRef.current = false;
    stopRecorder(false); stopVideoRec(false);
    try { streamRef.current?.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
    streamRef.current = null;
    if (scrollMsgTimerRef.current) window.clearInterval(scrollMsgTimerRef.current);
    for (const t of scrollNavTimersRef.current) window.clearTimeout(t);
    if (hoverTimeoutRef.current) window.clearTimeout(hoverTimeoutRef.current);
    if (longPressRef.current) window.clearTimeout(longPressRef.current);
    if (growTimerRef.current) window.clearTimeout(growTimerRef.current);
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
  }, [chatId, threadPostId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- действия ---------- */
  const scrollToMessage = (id: string, opts?: { unpinIfMissing?: boolean; keepSearch?: boolean }) => {
    cancelScrollNavigation();
    const run = scrollNavRunRef.current;
    stickBottomRef.current = false;
    scrollIntentRef.current = "up";
    programmaticScrollRef.current = true;
    setMenu(null); setPickerFor(null);
    if (!opts?.keepSearch) setSearchOpen(false);
    const center = (smooth: boolean) => {
      if (scrollNavRunRef.current !== run) return false;
      const el = msgEls.current.get(id);
      if (!el || !el.isConnected) return false;
      el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" });
      return true;
    };
    const finishNavigation = () => {
      /* После плавного перехода высоты чанков могут ещё доехать — мягко
         доцентрируем цель и только потом снимаем защиту от автопина. */
      for (const delay of [280, 620]) {
        scrollNavTimersRef.current.push(window.setTimeout(() => {
          if (scrollNavRunRef.current !== run || scrollIntentRef.current !== "up") return;
          center(false);
        }, delay));
      }
      scrollNavTimersRef.current.push(window.setTimeout(() => {
        if (scrollNavRunRef.current === run) {
          programmaticScrollRef.current = false;
          setScrollTargetId(null);
        }
      }, 1000));
    };
    const doScroll = () => {
      if (!center(true)) return false;
      setHighlightId(id);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => { highlightTimerRef.current = null; setHighlightId(null); }, 1600);
      finishNavigation();
      return true;
    };
    if (doScroll()) return;
    setScrollTargetId(id);
    let missingConfirmed = !net.isServer();
    const stopMissing = () => {
      if (scrollMsgTimerRef.current) { window.clearInterval(scrollMsgTimerRef.current); scrollMsgTimerRef.current = null; }
      if (scrollNavRunRef.current === run) {
        programmaticScrollRef.current = false;
        setScrollTargetId(null);
      }
    };
    const removeBrokenPin = () => {
      if (!opts?.unpinIfMissing) return;
      db.unpinMessage(chatId, id);
      pushToast("info", __t("Закреплённое сообщение удалено"), __t("Сообщение больше не существует"));
    };
    /* Сообщение вне локального окна (закреп/ответ/ссылка): подгружаем его с сервера
       или узнаём, что оно удалено. */
    if (!db.getMessageById(chatId, id) && net.isServer()) {
      void net.fetchMessageResult(id).then(({ row, notFound }) => {
        if (scrollNavRunRef.current !== run) return;
        if (row && String(row.chat_id || "") === chatId) {
          db.importHistoryMessages({ messages: [row] });
          setLoadedCount((c) => Math.max(c, db.countMessages(chatId)));
          return;
        }
        if (notFound && !db.getMessageById(chatId, id)) {
          missingConfirmed = true;
          stopMissing();
          removeBrokenPin();
        }
      }).catch(() => { /* сеть недоступна — попробуем доискать по таймеру */ });
    }
    /* Расширяем окно до актуального количества сообщений в локальной БД
       (рендер виртуализирован чанками, лишние сотни сообщений не монтируются в DOM). */
    setLoadedCount((c) => {
      const all = db.countMessages(chatId);
      return all > c ? all : c;
    });
    let tries = 0;
    scrollMsgTimerRef.current = window.setInterval(() => {
      if (scrollNavRunRef.current !== run) {
        if (scrollMsgTimerRef.current) window.clearInterval(scrollMsgTimerRef.current);
        scrollMsgTimerRef.current = null;
        return;
      }
      tries += 1;
      if (db.getMessageById(chatId, id)) {
        setLoadedCount((c) => {
          const all = db.countMessages(chatId);
          return all > c ? all : c;
        });
      }
      if (doScroll()) {
        if (scrollMsgTimerRef.current) window.clearInterval(scrollMsgTimerRef.current);
        scrollMsgTimerRef.current = null;
        return;
      }
      if (tries >= 28) {
        stopMissing();
        if (missingConfirmed && !db.getMessageById(chatId, id)) removeBrokenPin();
      }
    }, 180);
  };
  /* Навигация по результатам поиска в чате (как в Telegram): «1 из N», стрелки
     вверх/вниз и режим «Списком». Переход не закрывает поиск. */
  const jumpSearchResult = (idx: number) => {
    if (!searchResults.length) return;
    const n = searchResults.length;
    const i = ((idx % n) + n) % n;
    setSearchIndex(i);
    setSearchNavigated(true);
    setSearchListOpen(false);
    scrollToMessage(searchResults[i].id, { keepSearch: true });
  };
  const launchGroupCall = async (kind: "audio" | "video") => {
    try { await groupCalls.startGroupCall(chatId, kind); }
    catch (e) { pushToast("error", kind === "video" ? __t("Не удалось начать групповой видеозвонок") : __t("Не удалось начать групповой аудиозвонок"), e instanceof Error ? e.message : undefined); }
  };
  const launchCall = (video: boolean) => {
    if (!user || calling || !meta?.other) return;
    setCalling(true);
    import("../lib/calls").then((calls) => {
      const p = video ? calls.startCall(user.id, meta.other!.id) : calls.startAudioCall(user.id, meta.other!.id);
      void p.catch((e) => {
        pushToast("error", __t("Не удалось начать звонок"), e instanceof Error ? e.message : undefined);
      }).finally(() => setCalling(false));
    }).catch(() => {
      setCalling(false);
      pushToast("error", __t("Не удалось начать звонок"), __t("Проверьте соединение"));
    });
  };
  const clearComposer = () => { setReplyTo(null); setEditing(null); setEditReplace(null); editReplaceRef.current = false; };
  const syncTextSelection = (el: HTMLTextAreaElement) => {
    const start = el.selectionStart ?? 0, end = el.selectionEnd ?? 0;
    setTextSelection(end > start ? { start, end } : null);
  };
  const applyTextFormat = (kind: FormatKind) => {
    const sel = textSelection;
    if (!sel || sel.end <= sel.start) return;
    let url: string | undefined;
    if (kind === "link") {
      const entered = window.prompt(__t("Введите ссылку (https://… или /внутренний/путь)"), "https://");
      if (!entered) return;
      url = entered;
    }
    const res = applyRichFormat(text, sel.start, sel.end, kind, url);
    if (res.text === text) return;
    setText(res.text);
    setTextSelection(null);
    if (!pendingChatId) sendTyping(chatId);
    if (!isThread && res.text) db.setDraft(user.id, ensureWriteChat(), res.text);
    window.setTimeout(() => {
      const el = taRef.current;
      if (!el) return;
      el.focus();
      try { el.setSelectionRange(res.selectionStart, res.selectionEnd); } catch { /* noop */ }
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, 130) + "px";
      syncTextSelection(el);
    }, 0);
  };
  const sendLockRef = useRef(false);
  const send = () => {
    /* Защита от дублей при зажатом Enter: состояние text ещё не перерендерилось */
    if (!editing && sendLockRef.current) return;
    sendLockRef.current = true;
    window.setTimeout(() => { sendLockRef.current = false; }, 120);
    const t = text.trim();
    if (editing) {
      const hasChange = t !== (editing.text ?? "") || !!editReplace;
      if (!hasChange) { setText(""); clearComposer(); return; }
      let extraPatch: string | undefined;
      if (editReplace) {
        const nextExtra = { ...db.parseExtra(editing) } as Record<string, unknown>;
        delete nextExtra.thumbFileId;
        if (editReplace.kind === "image") {
          nextExtra.size = dataUrlBytes(editReplace.b64 || "");
        } else {
          const size = editReplace.file?.size ?? (editReplace.b64 ? dataUrlBytes(editReplace.b64) : undefined);
          if (size != null) nextExtra.size = size;
          else delete nextExtra.size;
        }
        extraPatch = JSON.stringify(nextExtra);
      }
      db.updateMessage(editing.id, {
        text: t,
        ...(editReplace ? { fileName: editReplace.name, fileMime: editReplace.mime, fileData: editReplace.file ? undefined : editReplace.b64, fileBlob: editReplace.file, extra: extraPatch } : {}),
      });
      pushToast("success", __t("Сообщение изменено"));
    } else {
      if (!t) return;
      const cid = ensureWriteChat();
      db.sendMessage({ chatId: cid, senderId: user.id, senderName: user.name, kind: "text", text: t, replyTo: replyTo?.id ?? null, threadPostId: threadPostId ?? null });
      if (!isThread) db.setDraft(user.id, cid, "");
    }
    setText(""); setEditReplace(null); editReplaceRef.current = false; clearComposer();
    if (editing && !isThread) db.setDraft(user.id, chatId, "");
    if (taRef.current) taRef.current.style.height = "auto";
  };
  /* Стикеры для пикера в чате: встроенные наборы эмодзи (src/lib/stickers.ts). */
  const pickerEmojiStickers = useMemo<string[]>(() => {
    if (!user || pickerTab !== "stickers") return [];
    return stickers.pickerStickers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, pickerTab, emojiOpen]);
  const sendSticker = (emoji: string) => {
    stickBottomRef.current = true;
    scrollIntentRef.current = null;
    db.sendMessage({ chatId: ensureWriteChat(), senderId: user.id, senderName: user.name, kind: "sticker", text: emoji || "✨", replyTo: replyTo?.id ?? null, threadPostId: threadPostId ?? null });
    stickers.addRecentSticker(emoji || "✨");
    setEmojiOpen(false);
    setReplyTo(null);
    window.setTimeout(() => { const el = scrollRef.current; if (el) el.scrollTo({ top: el.scrollHeight }); }, 30);
  };
  /* Онлайн-поиск GIF (Tenor через сервер): при открытии вкладки — подборка/поиск. */
  useEffect(() => {
    if (!emojiOpen || pickerTab !== "gif") return;
    const seq = ++gifSeqRef.current;
    setGifLoading(true);
    const t = window.setTimeout(() => {
      void net.apiSearchGifs(gifQuery.trim()).then((r) => {
        if (seq !== gifSeqRef.current) return;
        setGifResults(Array.isArray(r.gifs) ? r.gifs : []);
      }).catch(() => { if (seq === gifSeqRef.current) setGifResults([]); })
        .finally(() => { if (seq === gifSeqRef.current) setGifLoading(false); });
    }, gifQuery.trim() ? 320 : 0);
    return () => { window.clearTimeout(t); };
  }, [emojiOpen, pickerTab, gifQuery]);
  const sendGif = (g: net.GifResult) => {
    stickBottomRef.current = true;
    scrollIntentRef.current = null;
    db.sendMessage({
      chatId: ensureWriteChat(), senderId: user.id, senderName: user.name, kind: "gif", text: "",
      replyTo: replyTo?.id ?? null, threadPostId: threadPostId ?? null,
      extra: JSON.stringify({ gif: { url: g.url, preview: g.preview, width: g.width, height: g.height, title: g.title } }),
    });
    setReplyTo(null);
    setEmojiOpen(false);
    window.setTimeout(() => { const el = scrollRef.current; if (el) el.scrollTo({ top: el.scrollHeight }); }, 30);
  };
  const startEdit = (m: db.MessageRow) => {
    setEditing(m); setReplyTo(null); setText(m.text); setMenu(null);
    setEditReplace(null); editReplaceRef.current = false;
    window.setTimeout(() => taRef.current?.focus(), 50);
  };
  const copyMsg = (m: db.MessageRow) => {
    navigator.clipboard?.writeText(m.text).then(() => pushToast("success", __t("Скопировано")), () => pushToast("error", __t("Не удалось скопировать")));
    setMenu(null);
  };
  /* «Поделиться»: системное меню «Поделиться» (Web Share API, в т.ч. файлы),
     иначе — копируем текст и ссылку на вложение для вставки в другое приложение. */
  const shareMessage = async (m: db.MessageRow) => {
    setMenu(null);
    const ex = db.parseExtra(m);
    let text = m.text || "";
    if (m.kind === "poll") {
      const poll = ex.poll;
      text = poll ? `${poll.question}\n${poll.options.map((o, i) => `${i + 1}. ${o.text}`).join("\n")}` : __t("Опрос");
    } else if (m.kind === "sticker") {
      text = stickers.stickerPreviewText(m.text);
    } else if (!text) {
      text = m.kind === "image" ? __t("Фотография") : m.kind === "voice" ? __t("Голосовое сообщение") : m.kind === "video" ? __t("Видеосообщение") : m.kind === "file" ? (m.file_name || __t("Файл")) : __t("Сообщение MAXandra");
    }
    let url = "";
    if (m.file_ref || m.file_data) {
      try { url = (await db.getAttachmentUrl(m)) || ""; } catch { /* без ссылки */ }
    }
    type ShareData = { title?: string; text?: string; url?: string; files?: File[] };
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void>; canShare?: (d: ShareData) => boolean };
    if (nav.share) {
      try {
        if (url && /^(image|voice|video|file|audio)$/.test(m.kind) && nav.canShare) {
          try {
            const resp = await fetch(url);
            if (resp.ok) {
              const blob = await resp.blob();
              const file = new File([blob], m.file_name || (m.kind === "image" ? "photo.jpg" : m.kind === "video" ? "video.mp4" : m.kind === "voice" ? "voice.webm" : "file"), { type: m.file_mime || blob.type || "application/octet-stream" });
              if (nav.canShare({ files: [file] })) {
                await nav.share({ files: [file], title: "MAXandra", text });
                return;
              }
            }
          } catch { /* попробуем поделиться текстом/ссылкой */ }
        }
        await nav.share({ title: "MAXandra", ...(text ? { text } : {}), ...(url ? { url } : {}) });
        return;
      } catch (e) {
        if ((e as { name?: string })?.name === "AbortError") return;
      }
    }
    const payload = [text, url].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(payload);
      pushToast("success", __t("Скопировано для отправки"), __t("Вставьте в другое приложение"));
    } catch {
      pushToast("info", __t("Поделиться"), payload.slice(0, 120));
    }
  };
  const pinAudioToProfile = async (m: db.MessageRow, pin = true) => {
    try {
      let fileRef = m.file_ref || "";
      if (!fileRef && m.file_data) {
        fileRef = await net.uploadFile(m.file_name || "track.mp3", m.file_mime || "audio/mpeg", m.file_data);
      }
      if (!fileRef) throw new Error(__t("Аудиофайл недоступен"));
      const title = ((m.file_name ? m.file_name.replace(/\.[^.]+$/, "") : m.text) || __t("Трек")).trim().slice(0, 120) || __t("Трек");
      await net.apiAddMusic(fileRef, title, "", { pin });
      pushToast("success", pin ? __t("Трек закреплён в профиле") : __t("Добавлено в любимую музыку"), title);
      window.dispatchEvent(new Event("maxandra:music-changed"));
    } catch (e) {
      pushToast("error", pin ? __t("Не удалось закрепить трек") : __t("Не удалось добавить трек"), e instanceof Error ? e.message : undefined);
    }
  };
  /* Скачивание любого вложения (фото/видео/голос/файл): на Android — нативный
     плагин с выбранной папкой (Загрузки/Документы/диалог), на вебе — blob-ссылка. */
  const saveUrlToDevice = async (url: string, fileName: string, toastOnError = true) => {
    try {
      const r = await saveFileToDevice({ url, fileName });
      if (r.cancelled) return;
      const nativeSaved = r.location === "ask" || r.location === "downloads" || r.location === "documents";
      pushToast("success", nativeSaved ? __t("Файл сохранён") : __t("Скачивание началось"), r.name || fileName);
    } catch (e) {
      if (toastOnError) pushToast("error", __t("Не удалось скачать файл"), e instanceof Error ? e.message : undefined);
    }
  };
  const downloadAttachment = async (m: db.MessageRow) => {
    const url = await db.getAttachmentUrl(m);
    if (!url) { pushToast("error", __t("Вложение недоступно")); return; }
    const defName = m.kind === "image" ? "photo.jpg" : m.kind === "voice" ? "voice.webm" : m.kind === "video" ? "video.mp4" : "file";
    await saveUrlToDevice(url, m.file_name || defName);
  };
  const doForward = (targetChatId: string, hideAuthor = false) => {
    if (!forwardMsg) return;
    /* Автор оригинала: если пересылаем уже пересланное — сохраняем исходного автора. */
    const fromName = forwardMsg.forwarded_from || memberLabel(forwardMsg.sender_id);
    const tmeta = db.getChatMeta(targetChatId, user.id);
    /* extra при пересылке копируется выборочно: poll — целиком; для фото
       переносим thumbFileId (+size), чтобы у пересланного фото миниатюра
       не терялась (legacy dataURL-thumb при этом не возим — только id).
       Учтите: сервер индексирует доступ к файлу только по file_ref, поэтому
       у нового получателя thumb может дать 403 — пузырь тогда покажет
       основной файл (onError-фолбэк в ChatParts). */
    let forwardedExtra: string | null = null;
    if (forwardMsg.kind === "poll") {
      forwardedExtra = forwardMsg.extra;
    } else if (forwardMsg.kind === "album" || forwardMsg.kind === "gif" || forwardMsg.kind === "location") {
      forwardedExtra = forwardMsg.extra;
    } else if (forwardMsg.kind === "image") {
      const ex = db.parseExtra(forwardMsg);
      const o: { thumbFileId?: string; size?: number } = {};
      if (typeof ex.thumbFileId === "string" && ex.thumbFileId) o.thumbFileId = ex.thumbFileId;
      if (typeof ex.size === "number") o.size = ex.size;
      forwardedExtra = Object.keys(o).length ? JSON.stringify(o) : null;
    } else if (forwardMsg.kind === "voice") {
      const ex = db.parseExtra(forwardMsg);
      forwardedExtra = typeof ex.dur === "number" ? JSON.stringify({ dur: ex.dur }) : null;
    } else if (forwardMsg.kind === "video") {
      const ex = db.parseExtra(forwardMsg);
      const o: { dur?: number; poster?: string | null } = {};
      if (typeof ex.dur === "number") o.dur = ex.dur;
      if (typeof ex.poster === "string") o.poster = ex.poster;
      forwardedExtra = Object.keys(o).length ? JSON.stringify(o) : null;
    } else if (forwardMsg.kind === "file") {
      const ex = db.parseExtra(forwardMsg);
      forwardedExtra = typeof ex.size === "number" ? JSON.stringify({ size: ex.size }) : null;
    }
    db.sendMessage({
      chatId: targetChatId, senderId: user.id, senderName: user.name, kind: forwardMsg.kind, text: forwardMsg.text,
      fileName: forwardMsg.file_name ?? undefined, fileMime: forwardMsg.file_mime ?? undefined,
      fileData: forwardMsg.file_data ?? undefined, fileRef: forwardMsg.file_ref ?? undefined,
      forwardedFrom: hideAuthor ? null : fromName,
      extra: forwardedExtra,
      threadPostId: targetChatId === chatId && isThread ? threadPostId : null,
    });
    pushToast("success", db.isSavedChat(tmeta) ? __t("Сохранено в «Избранное»") : __t("Сообщение переслано"));
    setForwardMsg(null);
  };
  const exportChat = async () => {
    setHeadMenu(false);
    /* Экспорт — вся серверная история, а не только локальное окно 500. */
    let all: db.MessageRow[];
    if (net.isServer()) {
      try {
        const res = await net.apiChatExport(chatId);
        all = (res.messages || []) as unknown as db.MessageRow[];
        if (!all.length) all = db.listMessages(chatId, 1000000);
        if (res.truncated) pushToast("info", __t("Экспорт ограничен 100000 сообщений"));
      } catch { all = db.listMessages(chatId, 1000000); }
    } else {
      all = db.listMessages(chatId, 1000000);
    }
    const lines = all.map((m) => `[${new Date(m.created_at).toLocaleString(uiLocale())}] ${memberById.get(m.sender_id) ? memberLabel(m.sender_id) : m.sender_id}: ${m.text || `[${m.kind}]`}`);
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = __t("{0}-история.txt", { 0: title || "chat" });
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    pushToast("success", __t("История экспортирована"));
  };

  /* ---------- голосовые ---------- */
  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      pushToast("error", __t("Запись недоступна"), __t("Браузер не поддерживает запись звука"));
      return;
    }
    if (recStartingRef.current || recorderRef.current || videoRecRef.current) return;
    recStartingRef.current = true;
    const gen = mediaGenRef.current;
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      /* Пока ждали разрешение — размонтировались, сменили чат или уже пишем видео. */
      if (gen !== mediaGenRef.current || recorderRef.current || videoRecRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      setRecSec(0);
      /* Кап 180 с: без него запись росла в многосотмегабайтный base64 в памяти */
      recTimerRef.current = window.setInterval(() => {
        setRecSec((s) => {
          if (s + 1 >= 180) { stopRecorder(true); return s; }
          return s + 1;
        });
      }, 1000);
    } catch {
      try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
      if (stream && streamRef.current === stream) streamRef.current = null;
      if (recorderRef.current && recorderRef.current.state === "inactive") recorderRef.current = null;
      pushToast("error", __t("Нет доступа к микрофону"), __t("Разрешите доступ в настройках браузера"));
    } finally {
      recStartingRef.current = false;
    }
  };
  const stopRecorder = (save: boolean) => {
    if (recTimerRef.current) { window.clearInterval(recTimerRef.current); recTimerRef.current = null; }
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      const recStream = streamRef.current;
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        chunksRef.current = [];
        recStream?.getTracks().forEach((t) => t.stop());
        if (streamRef.current === recStream) streamRef.current = null;
        if (save && blob.size > 0) {
          void fileToDataURL(blob).then((d) => setPendingVoice({ src: d, dur: recSecRef.current, mime: blob.type }));
        }
      };
      rec.stop();
    } else {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
    setRecording(false);
  };
  const sendVoice = () => {
    if (!pendingVoice) return;
    const cid = ensureWriteChat();
    db.sendMessage({ chatId: cid, senderId: user.id, senderName: user.name, kind: "voice", fileMime: pendingVoice.mime, fileData: pendingVoice.src, extra: JSON.stringify({ dur: pendingVoice.dur }), threadPostId: threadPostId ?? null });
    setPendingVoice(null);
    if (!isThread) db.setDraft(user.id, cid, "");
  };

  /* ---------- видеосообщения (только с микрофоном) ---------- */
  const startVideoRec = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      pushToast("error", __t("Запись недоступна"), __t("Браузер не поддерживает запись видео"));
      return;
    }
    if (vidStartingRef.current || videoRecRef.current || recorderRef.current) return;
    vidStartingRef.current = true;
    const gen = mediaGenRef.current;
    let stream: MediaStream | null = null;
    try {
      const fmt = pickRecorderFormat();
      const constraintsList: MediaStreamConstraints[] = [
        { video: { width: { ideal: 480 }, height: { ideal: 480 } }, audio: true },
        { video: { facingMode: "user" }, audio: true },
      ];
      for (const c of constraintsList) {
        try { stream = await navigator.mediaDevices.getUserMedia(c); break; } catch { /* пробуем проще */ }
      }
      if (!stream) {
        pushToast("error", __t("Нет доступа к камере и микрофону"), __t("Видеосообщения записываются только со звуком — разрешите доступ и к камере, и к микрофону"));
        return;
      }
      if (gen !== mediaGenRef.current || videoRecRef.current || recorderRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      if (stream.getAudioTracks().length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        pushToast("error", __t("Микрофон не захвачен"), __t("Видеосообщения записываются только со звуком — разрешите доступ к микрофону в браузере"));
        return;
      }
      streamRef.current = stream;
      videoMimeRef.current = fmt.mime || "video/webm";
      const recOptions: MediaRecorderOptions = { videoBitsPerSecond: 900_000, audioBitsPerSecond: 64_000 };
      if (fmt.mime) recOptions.mimeType = fmt.mime;
      const rec = new MediaRecorder(stream, recOptions);
      chunksRef.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
      videoRecRef.current = rec;
      rec.start();
      setVideoRecording(true);
      setVidSec(0);
      vidTimerRef.current = window.setInterval(() => {
        setVidSec((s) => {
          if (s + 1 >= 30) { stopVideoRec(true); return s; }
          return s + 1;
        });
      }, 1000);
      window.setTimeout(() => {
        if (gen !== mediaGenRef.current) return;
        const pv = vidPreviewRef.current;
        if (pv) { pv.srcObject = stream; void pv.play().catch(() => undefined); }
      }, 60);
    } catch {
      try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
      if (stream && streamRef.current === stream) streamRef.current = null;
      if (videoRecRef.current && videoRecRef.current.state === "inactive") videoRecRef.current = null;
      pushToast("error", __t("Не удалось начать запись"), __t("Попробуйте ещё раз"));
    } finally {
      vidStartingRef.current = false;
    }
  };
  const stopVideoRec = (sendIt: boolean) => {
    if (vidTimerRef.current) { window.clearInterval(vidTimerRef.current); vidTimerRef.current = null; }
    const rec = videoRecRef.current;
    if (rec && rec.state !== "inactive") {
      const recStream = streamRef.current;
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "video/webm" });
        chunksRef.current = [];
        recStream?.getTracks().forEach((t) => t.stop());
        if (streamRef.current === recStream) streamRef.current = null;
        if (sendIt && blob.size > 0) void finalizeVideo(blob, vidSecRef.current);
      };
      rec.stop();
    } else {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    videoRecRef.current = null;
    setVideoRecording(false);
    setVidSec(0);
  };
  const finalizeVideo = async (blob: Blob, dur: number) => {
    setVideoProcessing(true);
    setVideoProgress(0);
    try {
      const result = await processRecordedVideo(blob, dur, setVideoProgress);
      if (!result) {
        /* Конвертация не удалась — запись не теряем: отправляем оригинал как есть */
        pushToast("info", __t("Отправим видео как есть"), __t("Не удалось сконвертировать в MP4 — отправим записанный формат"));
        videoMimeRef.current = blob.type || "video/webm";
        const b64 = await fileToDataURL(new File([blob], "circle.webm", { type: blob.type || "video/webm" }));
        setPendingVideo({ src: b64, dur, poster: null });
        return;
      }
      videoMimeRef.current = result.mime;
      const b64 = await fileToDataURL(new File([result.blob], "circle.mp4", { type: result.mime }));
      setPendingVideo({ src: b64, dur: result.duration, poster: result.poster });
    } catch {
      pushToast("error", __t("Не удалось обработать видео"), __t("Попробуйте записать ещё раз"));
    } finally {
      setVideoProcessing(false);
      setVideoProgress(0);
    }
  };
  const sendVideo = () => {
    if (!pendingVideo) return;
    const cid = ensureWriteChat();
    db.sendMessage({
      chatId: cid, senderId: user.id, senderName: user.name, kind: "video",
      fileMime: videoMimeRef.current || "video/mp4", fileData: pendingVideo.src,
      extra: JSON.stringify({ dur: pendingVideo.dur, poster: pendingVideo.poster }),
      threadPostId: threadPostId ?? null,
    });
    setPendingVideo(null);
    if (!isThread) db.setDraft(user.id, cid, "");
  };

  /* ---------- файлы / фото ---------- */
  const imageSizeOf = (dataUrl: string): Promise<{ width?: number; height?: number }> =>
    new Promise((resolve) => {
      const im = new Image();
      im.onload = () => resolve({ width: im.naturalWidth || undefined, height: im.naturalHeight || undefined });
      im.onerror = () => resolve({});
      im.src = dataUrl;
    });
  const onPickImages = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith("image/")).slice(0, 10);
    if (!images.length) { pushToast("error", __t("Это не изображение"), __t("Выберите файлы картинок")); return; }
    if (files.length > images.length) pushToast("info", __t("Можно прикрепить только изображения"), __t("Остальные файлы пропущены"));
    setSendingFile(true);
    try {
      const items: Array<{ key: string; b64: string; name: string; mime: string; width?: number; height?: number }> = [];
      for (const f of images) {
        try {
          const isGif = f.type === "image/gif";
          const b64 = isGif ? await fileToDataURL(f) : await compressImage(f, 1920, 0.85);
          const dims = await imageSizeOf(b64);
          items.push({ key: uid(), b64, name: f.name, mime: isGif ? "image/gif" : "image/jpeg", ...dims });
        } catch {
          if (/heic|heif/i.test(f.type) || /heic|heif/i.test(f.name)) {
            pushToast("info", __t("Формат HEIC отправим файлом"), __t("Браузер не может показать его как картинку"));
            setPendingFile({ file: f, name: f.name, mime: f.type || "application/octet-stream", size: f.size });
          } else {
            pushToast("error", __t("Ошибка"), __t("Не удалось обработать изображение"));
          }
        }
      }
      if (items.length) setPendingImages((prev) => [...prev, ...items].slice(0, 10));
    } finally { setSendingFile(false); }
  };
  const onPickImage = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) { pushToast("error", __t("Это не изображение"), __t("Выберите файл картинки")); return; }
    setSendingFile(true);
    try {
      /* GIF не сжимаем в статичный JPEG — анимация сохраняется как есть */
      if (f.type === "image/gif") {
        const gifB64 = await fileToDataURL(f);
        if (editReplaceRef.current) setEditReplace({ kind: "image", b64: gifB64, name: f.name, mime: "image/gif" });
        else await onPickImages([f]);
        return;
      }
      const imgB64 = await compressImage(f, 1920, 0.85);
      if (editReplaceRef.current) setEditReplace({ kind: "image", b64: imgB64, name: f.name, mime: "image/jpeg" });
      else await onPickImages([f]);
    } catch (e) {
      /* HEIC и прочие canvas-неподдерживаемые форматы — отправляем файлом */
      if (/heic|heif/i.test(f.type) || /heic|heif/i.test(f.name)) {
        pushToast("info", __t("Формат HEIC отправим файлом"), __t("Браузер не может показать его как картинку"));
        if (editReplaceRef.current) setEditReplace({ kind: "file", b64: "", file: f, name: f.name, mime: f.type || "application/octet-stream" });
        else setPendingFile({ file: f, name: f.name, mime: f.type || "application/octet-stream", size: f.size });
      } else {
        pushToast("error", __t("Ошибка"), e instanceof Error ? e.message : undefined);
      }
    }
    finally { setSendingFile(false); }
  };
  const onPickDoc = async (f: File | undefined) => {
    if (!f) return;
    /* Размер проверяем ДО чтения в память/загрузки: сверх лимита сервера — сразу отказ */
    const maxBytes = net.getMaxUploadSizeBytes();
    if (f.size > maxBytes) {
      pushToast("error", __t("Файл слишком большой"), __t("Максимум {0} ГБ, ваш файл — {1} ГБ", { 0: Math.round(maxBytes / (1024 * 1024 * 1024)), 1: (f.size / (1024 * 1024 * 1024)).toFixed(2) }));
      return;
    }
    /* Крупные файлы (>25 МБ) НЕ читаем в base64 целиком — это уронило бы вкладку.
       Они уйдут потоково по частям (Blob-путь chunked upload). */
    const BLOB_THRESHOLD = 25 * 1024 * 1024;
    if (f.size > BLOB_THRESHOLD) {
      if (editReplaceRef.current) setEditReplace({ kind: "file", b64: "", file: f, name: f.name, mime: f.type || "application/octet-stream" });
      else setPendingFile({ file: f, name: f.name, mime: f.type || "application/octet-stream", size: f.size });
      return;
    }
    setSendingFile(true);
    setFileProgress(0);
    try {
      const docB64 = await fileToDataURL(f, setFileProgress);
      if (editReplaceRef.current) setEditReplace({ kind: "file", b64: docB64, name: f.name, mime: f.type || "application/octet-stream" });
      else setPendingFile({ b64: docB64, name: f.name, mime: f.type || "application/octet-stream", size: f.size });
    } catch (e) { pushToast("error", __t("Не удалось прочитать файл"), e instanceof Error ? e.message : __t("Файл не поместился в память устройства")); }
    finally { setSendingFile(false); setFileProgress(0); }
  };
  const sendLocation = () => {
    setAttachOpen(false);
    if (!navigator.geolocation) { pushToast("error", __t("Геолокация недоступна"), __t("Устройство не поддерживает геолокацию")); return; }
    if (locating) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const cid = ensureWriteChat();
        db.sendMessage({
          chatId: cid, senderId: user.id, senderName: user.name, kind: "location", text: "",
          extra: JSON.stringify({ location: {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
            accuracy: Math.round(Number(pos.coords.accuracy) || 0),
          } }),
          threadPostId: threadPostId ?? null,
        });
        if (!isThread) db.setDraft(user.id, cid, "");
      },
      (err) => {
        setLocating(false);
        const msg = err.code === 1 ? __t("Разрешите доступ к геолокации в настройках") : err.code === 3 ? __t("Не удалось определить местоположение вовремя") : __t("Не удалось получить геолокацию");
        pushToast("error", __t("Геолокация недоступна"), msg);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  };
  const sendImages = async () => {
    const items = pendingImages;
    if (!items.length) return;
    const cid = ensureWriteChat();
    const extraBase = { replyTo: replyTo?.id ?? null, threadPostId: threadPostId ?? null };
    if (items.length === 1) {
      const item = items[0];
      setSendingFile(true);
      try {
        let thumbFileId: string | undefined;
        if (net.isServer() && item.mime !== "image/gif") {
          try {
            const thumb = await compressDataUrl(item.b64, 480, 0.7);
            const thumbName = `${item.name.replace(/\.[^.]+$/, "") || "photo"}-thumb.jpg`;
            thumbFileId = await net.uploadFile(thumbName, "image/jpeg", thumb);
          } catch { thumbFileId = undefined; }
        }
        const extraObj: { thumbFileId?: string; size: number } = { size: dataUrlBytes(item.b64) };
        if (thumbFileId) extraObj.thumbFileId = thumbFileId;
        db.sendMessage({ chatId: cid, senderId: user.id, senderName: user.name, kind: "image", text: caption.trim(), fileName: item.name, fileMime: item.mime || "image/jpeg", fileData: item.b64, ...extraBase, extra: JSON.stringify(extraObj) });
        setPendingImages([]); setCaption(""); clearComposer();
        if (!isThread) db.setDraft(user.id, cid, "");
      } catch (e) {
        pushToast("error", __t("Не удалось отправить фото"), e instanceof Error ? e.message : undefined);
      } finally { setSendingFile(false); }
      return;
    }
    /* Несколько медиа: на сервере — один альбом (общий пузырь), локально — отдельные фото. */
    if (!net.isServer()) {
      for (const item of items) {
        db.sendMessage({ chatId: cid, senderId: user.id, senderName: user.name, kind: "image", text: caption.trim(), fileName: item.name, fileMime: item.mime || "image/jpeg", fileData: item.b64, ...extraBase, extra: JSON.stringify({ size: dataUrlBytes(item.b64) }) });
      }
      setPendingImages([]); setCaption(""); clearComposer();
      if (!isThread) db.setDraft(user.id, cid, "");
      return;
    }
    setSendingFile(true);
    setFileProgress(0);
    try {
      const media: Array<{ file_ref: string; thumbFileId?: string; mime: string; name: string; size: number; width?: number; height?: number; thumbFailed?: boolean }> = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const mainRef = await net.uploadFile(it.name, it.mime || "image/jpeg", it.b64);
        let thumbFileId: string | undefined;
        if (it.mime !== "image/gif") {
          try {
            const thumb = await compressDataUrl(it.b64, 480, 0.7);
            thumbFileId = await net.uploadFile(`${it.name.replace(/\.[^.]+$/, "") || "photo"}-thumb.jpg`, "image/jpeg", thumb);
          } catch { thumbFileId = undefined; }
        }
        media.push({ file_ref: mainRef, ...(thumbFileId ? { thumbFileId } : {}), mime: it.mime || "image/jpeg", name: it.name, size: dataUrlBytes(it.b64), ...(it.width ? { width: it.width, height: it.height } : {}) });
        setFileProgress(Math.round(((i + 1) / items.length) * 100));
      }
      db.sendMessage({ chatId: cid, senderId: user.id, senderName: user.name, kind: "album", text: caption.trim(), ...extraBase, extra: JSON.stringify({ media }) });
      setPendingImages([]); setCaption(""); clearComposer();
      if (!isThread) db.setDraft(user.id, cid, "");
    } catch (e) {
      pushToast("error", __t("Не удалось отправить фото"), e instanceof Error ? e.message : undefined);
    } finally { setSendingFile(false); setFileProgress(0); }
  };
  const sendFile = () => {
    if (!pendingFile) return;
    /* размер сохраняем в extra — он останется виден и после того, как
       тяжёлый file_data будет заменён ссылкой file_ref на сервере */
    const cid = ensureWriteChat();
    db.sendMessage({ chatId: cid, senderId: user.id, senderName: user.name, kind: "file", fileName: pendingFile.name, fileMime: pendingFile.mime, fileData: pendingFile.b64, fileBlob: pendingFile.file, replyTo: replyTo?.id ?? null, extra: JSON.stringify({ size: pendingFile.size }), threadPostId: threadPostId ?? null });
    setPendingFile(null);
    if (!isThread) db.setDraft(user.id, cid, "");
  };

  /* ---------- лента ---------- */
  const clearDeletedRefs = (id: string) => {
    if (replyTo?.id === id) setReplyTo(null);
    if (editing?.id === id) { setEditing(null); setEditReplace(null); editReplaceRef.current = false; setText(""); }
    setForwardMsg(null);
    setInfoMsg(null);
    if (pickerFor === id) setPickerFor(null);
  };
  /* «Избранное» — личные заметки: удаляем сразу и полностью из локальной и серверной БД,
     без выбора «у всех / у меня» и без записи в message_hides. */
  const deleteSavedMessage = (id: string) => {
    db.deleteMessage(id);
    clearDeletedRefs(id);
    pushToast("info", t("Сообщение удалено"));
  };
  const feed: FeedItem[] = [];
  let lastDay = "";
  for (const m of messages) {
    if (db.isScheduledPending(m)) continue;
    const day = formatDayLabel(m.created_at);
    if (day !== lastDay) { lastDay = day; feed.push({ type: "day", label: day, key: "day-" + m.id }); }
    if (dividerId === m.id) feed.push({ type: "unread", key: "unread-" + m.id });
    feed.push({ type: "msg", m });
  }
  const feedChunks = buildFeedChunks(feed);
  const renderFeedItem = (item: FeedItem): ReactNode =>
    item.type === "day" ? (
      <div key={item.key} className="flex justify-center my-3">
        <span className="glass-soft rounded-full px-3.5 py-1 text-[12px] font-bold text-[var(--tx-dim)]">{item.label}</span>
      </div>
    ) : item.type === "unread" ? (
      <div key={item.key} className="flex items-center gap-3 my-2.5">
        <span className="h-px flex-1 bg-[var(--g-border)]" />
        <span className="text-[11.5px] font-bold text-[var(--acc)] glass-soft rounded-full px-3 py-1">{t("Новые сообщения")}</span>
        <span className="h-px flex-1 bg-[var(--g-border)]" />
      </div>
    ) : (
      <div key={item.m.id} data-msg-id={item.m.id} className="w-full min-w-0" ref={(el) => { if (el) msgEls.current.set(item.m.id, el); }}
        onMouseEnter={() => { if (hoverTimeoutRef.current) window.clearTimeout(hoverTimeoutRef.current); setHoveredMsg(item.m.id); }}
        onMouseLeave={() => { hoverTimeoutRef.current = window.setTimeout(() => setHoveredMsg(null), 150); }}>
        <Bubble
          m={item.m}
          mine={item.m.sender_id === user.id}
          showSender={!isDirect && item.m.sender_id !== user.id}
          senderName={memberLabel(item.m.sender_id)}
          senderTag={memberTagOf(item.m.sender_id)}
          read={readSet.has(item.m.id)}
          delivered={readSet.has(item.m.id) || deliveredSet.has(item.m.id)}
          reactions={reactionArr(item.m.id)}
          meId={user.id}
          highlighted={highlightId === item.m.id}
          replyToMsg={item.m.reply_to ? msgById.get(item.m.reply_to) ?? replyCache.get(item.m.reply_to) ?? null : null}
          replyToSender={item.m.reply_to && msgById.get(item.m.reply_to) ? (msgById.get(item.m.reply_to)!.sender_id === user.id ? __t("Вы") : memberLabel(msgById.get(item.m.reply_to)!.sender_id)) : null}
          votes={votesFor(item.m.id)}
          onVote={(optId) => db.vote(item.m.id, user.id, optId)}
          onAddOption={(text) => { if (!db.addPollOption(item.m.id, user.id, text)) pushToast("error", __t("Не удалось добавить вариант")); }}
          pinned={pinnedIds.has(item.m.id)}
          sendState={db.getSendState(item.m.id)}
          onRetry={() => db.retrySend(item.m.id)}
          pickerOpen={pickerFor === item.m.id || hoveredMsg === item.m.id}
          onTogglePicker={() => setPickerFor((p) => (p === item.m.id ? null : item.m.id))}
          onReact={(e) => db.toggleReaction(item.m.id, user.id, e)}
          onImage={(src) => {
            if (src) { globalPlayer.pause(); globalVideoPlayer.close(); setLightbox(src); return; }
            void db.getAttachmentUrl(item.m).then((u) => { if (u) { globalPlayer.pause(); globalVideoPlayer.close(); setLightbox(u); } });
          }}
          onReplyClick={item.m.reply_to ? () => scrollToMessage(item.m.reply_to!) : undefined}
          onSwipeReply={() => { setReplyTo(item.m); setEditing(null); window.setTimeout(() => taRef.current?.focus(), 50); }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu({ msg: item.m, x: Math.max(8, Math.min(e.clientX, window.innerWidth - 220)), y: Math.max(8, Math.min(e.clientY, window.innerHeight - 360)) });
          }}
          onDelete={() => { if (saved) deleteSavedMessage(item.m.id); else setConfirmDel(item.m); }}
          onSenderClick={openUserProfile}
          onOpenVideoModal={(src, name, poster) => { globalPlayer.pause(); globalVideoPlayer.close(); setVideoModal({ src, name, poster }); }}
          autoLoadMedia={isMediaAutoLoadAllowed(settings.prefs.autoDownloadMedia)}
          vibration={settings.prefs.vibration !== false}
        />
        {!isThread && meta.type === "channel" && (() => {
          const cc = db.getCommentCount(item.m.id);
          return (
            <div className={`px-2 mt-1 flex ${item.m.sender_id === user.id ? "justify-end" : "justify-start"}`}>
              <div className="w-full max-w-[82%] sm:max-w-[68%] flex items-center gap-2">
                <button type="button" onClick={(e) => { e.stopPropagation(); setThreadPost(item.m.id); }}
                  data-comment-btn={item.m.id}
                  className="flex-1 min-w-0 flex items-center gap-2 rounded-2xl glass-soft px-3 py-2 text-[13px] font-bold text-[var(--acc)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
                  <IconChats size={17} />
                  <span className="truncate">{cc > 0 ? __t("Комментарии · {0}", { 0: cc }) : __t("Прокомментировать")}</span>
                  <IconChevronDown size={16} className="-rotate-90 ml-auto shrink-0" />
                </button>
                <button type="button" onClick={(e) => { e.stopPropagation(); void shareMessage(item.m); }}
                  aria-label={__t("Поделиться постом")} title={__t("Поделиться")}
                  className="w-9 h-9 rounded-full glass-soft flex items-center justify-center text-[var(--tx-dim)] hover:text-[var(--acc)] shrink-0 control-motion cursor-pointer">
                  <IconForward size={17} />
                </button>
              </div>
            </div>
          );
        })()}
      </div>
    );

  const pinnedCur = pinnedMsgs.length ? pinnedMsgs[Math.min(pinnedIndex, pinnedMsgs.length - 1)] : null;

  return (
    <div className="relative flex flex-col h-full min-h-0 chat-root" onClick={() => { setMenu(null); setPickerFor(null); setEmojiOpen(false); setAttachOpen(false); }}>
      <span className="screen-veil" aria-hidden="true" />
      {/* ======= Шапка ======= */}
      {isThread && (
        <div className="relative z-40 glass-panel glass-panel--top px-3 sm:px-5 py-3 flex items-center gap-3 shrink-0">
          <button onClick={() => onCloseThread?.()} className="p-1 -ml-1 rounded-xl text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer" aria-label={__t("Назад к чату")} title={__t("Назад")}>
            <IconBack size={22} />
          </button>
          <div className="min-w-0 flex-1">
            <div className="font-bold text-[15.5px] text-[var(--tx)] truncate">{__t("Комментарии")}</div>
            <div className="text-[12px] text-[var(--tx-faint)] truncate">{title} · {messages.length}</div>
          </div>
        </div>
      )}
      {/* relative+z-40: шапка (и её меню «…» z-30 внутри) рисуется ПОВЕРХ закреплённой панели — раньше glass/backdrop-filter шапки создавал свой stacking-context, и закреп позже в DOM перекрывал меню */}
      {!isThread && (
      <div className="relative z-40 glass-panel glass-panel--top px-3 sm:px-5 py-3 flex items-center gap-3 shrink-0">
        <button onClick={closeChat} className="md:hidden text-[var(--tx-dim)] hover:text-[var(--tx)] p-1 cursor-pointer" aria-label={__t("Назад")}>
          <IconBack size={22} />
        </button>
        {isDirect && !saved && meta.other ? (
          <button onClick={() => openUserProfile(meta.other!.id)} className="flex items-center gap-3 min-w-0 cursor-pointer group text-left">
            <Avatar name={title} avatar={meta.other.avatar} video={meta.other.video_avatar} size={42} online={otherOnline} />
            <span className="min-w-0">
              <span className="font-bold text-[15.5px] text-[var(--tx)] truncate block group-hover:text-[var(--acc)] control-motion">{title}</span>
              <span className={`text-[12.5px] truncate block ${otherOnline ? "text-[var(--acc)] font-semibold" : "text-[var(--tx-faint)]"}`}>{subtitle}</span>
            </span>
          </button>
        ) : saved ? (
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-[42px] h-[42px] rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc)" }}>
              <IconPin size={19} />
            </span>
            <span className="min-w-0">
              <span className="font-bold text-[15.5px] text-[var(--tx)] truncate block">{t("Избранное")}</span>
              <span className="text-[12.5px] text-[var(--tx-faint)] truncate block">{subtitle}</span>
            </span>
          </div>
        ) : meta.type === "group" ? (
          <button type="button" onClick={() => setGroupOpen(true)} className="flex items-center gap-3 min-w-0 cursor-pointer group text-left">
            <Avatar name={title} avatar={meta.avatar} video={meta.videoAvatar} size={42} />
            <span className="min-w-0">
              <span className="font-bold text-[15.5px] text-[var(--tx)] truncate block group-hover:text-[var(--acc)] control-motion">{title}</span>
              <span className="text-[12.5px] truncate block text-[var(--tx-faint)]">
                {meta.members.length} {plural(meta.members.length, __t("участник"), __t("участника"), __t("участников"))}
              </span>
            </span>
          </button>
        ) : (
          <button type="button" onClick={() => setGroupOpen(true)} className="flex items-center gap-3 min-w-0 cursor-pointer group text-left">
            <Avatar name={title} avatar={meta.avatar} video={meta.videoAvatar} size={42} />
            <span className="min-w-0">
              <span className="font-bold text-[15.5px] text-[var(--tx)] truncate block group-hover:text-[var(--acc)] control-motion">{title}</span>
              <span className="text-[12.5px] truncate block text-[var(--tx-faint)]">
                {meta.members.length} {plural(meta.members.length, __t("подписчик"), __t("подписчика"), __t("подписчиков"))}
              </span>
            </span>
          </button>
        )}

        {/* кнопки звонков — только для личных чатов; на узких экранах уезжают
            в меню «…», иначе шапка не помещается (фиксированные группы > 320px) */}
        {isDirect && !saved && meta.other && (
          <div className="hidden lg:flex items-center gap-1 shrink-0">
            {/* аудиозвонок */}
            <button
              onClick={() => launchCall(false)}
              className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              title={t("Аудиозвонок")}
            >
              <IconPhone size={20} />
            </button>
            {/* видеозвонок */}
            <button
              onClick={() => launchCall(true)}
              className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              title={t("Видеозвонок")}
            >
              <IconVideo size={20} />
            </button>
          </div>
        )}
        {!isDirect && meta.type === "group" && (
          <div className="hidden lg:flex items-center gap-1 shrink-0">
            <button
              onClick={() => void launchGroupCall("audio")}
              className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer"
              title={t("Групповой аудиозвонок")} aria-label={t("Групповой аудиозвонок")}
            >
              <IconPhone size={20} />
            </button>
            <button
              onClick={() => void launchGroupCall("video")}
              className="p-2 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer"
              title={t("Групповой видеозвонок")} aria-label={t("Групповой видеозвонок")}
            >
              <IconVideo size={20} />
            </button>
          </div>
        )}

        <div className="ml-auto flex items-center gap-1 shrink-0">
          <span className="hidden sm:block">
          <NotificationBell
            count={unreadNotificationsCount}
            notifications={notifications}
            hasMoreServer={notificationsHasMore}
            onLoadMore={loadMoreNotifications}
            onMarkRead={markNotificationRead}
            onMarkAllRead={markAllNotificationsRead}
            onDelete={deleteNotification}
            onClearAll={clearAllNotifications}
            onOpenChat={(cid) => { if (cid !== chatId) openChat(cid); }}
            onOpenProfile={(uid, username) => openUserProfile(uid, username)}
          />
          </span>
          <button onClick={(e) => { e.stopPropagation(); setSearchOpen((v) => !v); }} aria-label={t("Поиск")}
            className={`p-2.5 rounded-xl control-motion cursor-pointer ${searchOpen ? "text-[var(--acc)] bg-[var(--g-hover)]" : "text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)]"}`}>
            <IconSearch size={19} />
          </button>
          <div className="relative">
            <button onClick={(e) => { e.stopPropagation(); setHeadMenu((v) => !v); }} aria-label={t("Меню")}
              className="p-2.5 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
              <IconDots size={19} />
            </button>
            <AnimatePresence>
              {headMenu && (
                <motion.div initial={{ opacity: 0, y: 6, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 4, scale: 0.96 }}
                  className="absolute right-0 top-12 glass-deep rounded-2xl p-1.5 w-56 z-30" onClick={(e) => e.stopPropagation()}>
                  {!isDirect && isManager && (
                    <MenuRow icon={<IconGear size={16} />} label={meta.type === "channel" ? __t("Управление каналом") : __t("Управление группой")}
                      onClick={() => { setGroupOpen(true); setHeadMenu(false); }} />
                  )}
                  {isChannelReader && (
                    <MenuRow icon={<IconMegaphone size={16} />} label={__t("Подписаться")} onClick={() => { db.joinChannel(chatId, user.id); setHeadMenu(false); pushToast("success", __t("Вы подписались"), title); }} />
                  )}
                  {/* Звонки на узких экранах живут здесь (кнопки в шапке скрыты ниже lg) */}
                  {isDirect && !saved && meta.other && (
                    <>
                      <MenuRow icon={<IconPhone size={16} />} label={__t("Аудиозвонок")} onClick={() => {
                        setHeadMenu(false);
                        launchCall(false);
                      }} />
                      <MenuRow icon={<IconVideo size={16} />} label={__t("Видеозвонок")} onClick={() => {
                        setHeadMenu(false);
                        launchCall(true);
                      }} />
                    </>
                  )}
                  {!isDirect && meta.type === "group" && (
                    <>
                      <MenuRow icon={<IconPhone size={16} />} label={__t("Групповой аудиозвонок")} onClick={() => {
                        setHeadMenu(false);
                        void launchGroupCall("audio");
                      }} />
                      <MenuRow icon={<IconVideo size={16} />} label={__t("Групповой видеозвонок")} onClick={() => {
                        setHeadMenu(false);
                        void launchGroupCall("video");
                      }} />
                    </>
                  )}
                  {((isDirect && !saved) || ((meta.type === "group" || meta.type === "channel") && isManager)) && (
                    <MenuRow icon={<IconImage size={16} />} label={__t("Обои чата")}
                      onClick={() => { setHeadMenu(false); setWallpaperOpen(true); }} />
                  )}
                  <MenuRow icon={MUSIC_MENU_ICON} label={__t("Музыка чата")} onClick={() => { setHeadMenu(false); globalPlayer.openPlaylist({ type: "chat", chatId }); }} />
                  <MenuRow icon={<IconFileText size={16} />} label={__t("Экспорт истории (.txt)")} onClick={exportChat} />
                  {!isDirect && myRole && (
                    <MenuRow icon={<IconLogout size={16} />} label={meta.type === "channel" ? __t("Отписаться") : __t("Покинуть группу")}
                      onClick={() => { db.leaveChat(chatId, user.id); setHeadMenu(false); closeChat(); pushToast("info", meta.type === "channel" ? __t("Вы отписались") : __t("Вы покинули группу")); }} />
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
      )}

      {/* поиск по чату */}
      <AnimatePresence>
        {searchOpen && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="shrink-0 relative z-30">
            <div className="overflow-hidden">
            <div className="mx-3 sm:mx-6 mb-1.5 relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={15} /></span>
              <input autoFocus className="field pl-9 pr-9 !py-2" placeholder={t("Поиск по сообщениям")} aria-label={t("Поиск по сообщениям")} value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    if (searchListOpen) setSearchListOpen(false);
                    else setSearchOpen(false);
                  }
                  if (e.key === "Enter" && searchResults.length > 0) {
                    e.preventDefault();
                    if (e.shiftKey) jumpSearchResult(safeSearchIndex - 1);
                    else if (!searchNavigated) jumpSearchResult(0);
                    else jumpSearchResult(safeSearchIndex + 1);
                  }
                }} />
              {searchQ && (
                <button type="button" onClick={() => setSearchQ("")} aria-label={__t("Очистить поиск")} title={__t("Очистить")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer">
                  <IconClose size={15} />
                </button>
              )}
            </div>
            </div>
              {searchQ.trim() && searchListOpen && (
                <div data-search-list className="absolute left-3 right-3 sm:left-6 sm:right-6 top-full mt-1 z-30 glass-deep rounded-2xl p-1.5 max-h-[240px] overflow-y-auto scroll-slim">
                  {searchResults.length === 0 ? (
                    <div className="px-3 py-2 text-[12.5px] text-[var(--tx-faint)]">
                      {net.isServer() && !serverSearchState ? __t("Поиск…") : __t("Ничего не найдено")}
                    </div>
                  ) : (
                    searchResults.map((r, i) => {
                      const preview = r.kind === "sticker" ? stickers.stickerPreviewText(r.text) : (r.text || r.file_name || __t("[вложение]"));
                      return (
                        <button key={r.id} onClick={() => jumpSearchResult(i)}
                          className={`w-full text-left rounded-xl px-3 py-2 cursor-pointer ${i === safeSearchIndex ? "bg-[var(--g-hover)]" : "hover:bg-[var(--g-hover)]"}`}>
                          <span className="block text-[12.5px] text-[var(--tx)] truncate">
                            <HighlightText text={snippetAroundMatch(preview, searchQ.trim(), 120, 40)} query={searchQ.trim()} />
                          </span>
                          <span className="block text-[10.5px] text-[var(--tx-faint)]">{formatDayLabel(r.created_at)}, {formatTime(r.created_at)}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ======= Закреплённые ======= */}
      <AnimatePresence>
        {!isThread && pinnedCur && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="relative z-10 overflow-hidden shrink-0">
            <div className="pinned-bar mx-3 sm:mx-6 mb-1.5 glass-flat rounded-xl pr-3 flex items-stretch gap-1 overflow-hidden border-l-[3px] border-l-[var(--acc)]">
              <button className="flex-1 min-w-0 text-left cursor-pointer flex items-center gap-2.5 py-1.5 pl-3" onClick={() => scrollToMessage(pinnedCur.message_id, { unpinIfMissing: true })}>
                <span className="text-[var(--acc)] shrink-0"><IconPin size={15} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-bold text-[var(--acc)]">
                    {__t("Закреплённое сообщение")}{pinnedMsgs.length > 1 ? __t(" · {0} из {1}", { 0: Math.min(pinnedIndex, pinnedMsgs.length - 1) + 1, 1: pinnedMsgs.length }) : ""}
                  </span>
                  <span className="block text-[13px] text-[var(--tx-dim)] truncate">
                    {(() => {
                      const pm = msgById.get(pinnedCur.message_id) ?? replyCache.get(pinnedCur.message_id);
                      return pm ? (pm.kind === "sticker" ? stickers.stickerPreviewText(pm.text) : (pm.text || (pm.kind === "poll" ? __t("Опрос") : pm.kind === "image" ? __t("Фотография") : pm.kind === "video" ? __t("Видеосообщение") : __t("Вложение")))) : __t("Сообщение");
                    })()}
                  </span>
                </span>
              </button>
              {pinnedMsgs.length > 1 && (
                <div className="flex items-center gap-0.5 shrink-0">
                  <button onClick={(e) => { e.stopPropagation(); setPinnedIndex((i) => { const n = (i - 1 + pinnedMsgs.length) % pinnedMsgs.length; scrollToMessage(pinnedMsgs[n].message_id); return n; }); }}
                    aria-label={__t("Предыдущее")} className="p-1 rounded-lg text-[var(--tx-faint)] hover:text-[var(--acc)] cursor-pointer"><IconBack size={15} /></button>
                  <button onClick={(e) => { e.stopPropagation(); setPinnedIndex((i) => { const n = (i + 1) % pinnedMsgs.length; scrollToMessage(pinnedMsgs[n].message_id); return n; }); }}
                    aria-label={__t("Следующее")} className="p-1 rounded-lg text-[var(--tx-faint)] hover:text-[var(--acc)] cursor-pointer"><IconBack size={15} className="rotate-180" /></button>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Активный прямой эфир чата */}
      {!isThread && !isDirect && liveInfo && (
        <div className="shrink-0 mx-3 sm:mx-6 mt-2 relative z-10 glass rounded-2xl px-3.5 py-2.5 flex items-center gap-3" data-live-banner={liveInfo.id}>
          <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[10.5px] font-bold text-white shrink-0" style={{ background: "var(--danger-solid)" }}>
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" /> LIVE
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-bold text-[13.5px] text-[var(--tx)] truncate">{liveInfo.title || __t("Прямой эфир")}</div>
            <div className="text-[11.5px] text-[var(--tx-faint)] truncate">{db.getContactName(liveInfo.host_id) ?? (liveInfo.host_name || __t("Ведущий"))}</div>
          </div>
          <GlassButton variant="primary" size="sm" onClick={() => { setLiveViewLive(liveInfo); setLiveViewOpen(true); }} data-live-watch>{__t("Смотреть")}</GlassButton>
        </div>
      )}

      {/* ======= Лента ======= */}
      <div ref={scrollRef} onScroll={handleFeedScroll}
        onWheel={(e) => {
          if (e.deltaY < 0) {
            cancelScrollNavigation();
            scrollIntentRef.current = "up";
            stickBottomRef.current = false;
          } else if (e.deltaY > 0) {
            scrollIntentRef.current = "down";
          }
        }}
        onTouchStart={(e) => { feedTouchYRef.current = e.touches[0]?.clientY ?? null; }}
        onTouchMove={(e) => {
          const y = e.touches[0]?.clientY;
          const prev = feedTouchYRef.current;
          if (y != null && prev != null) {
            if (y > prev + 4) {
              cancelScrollNavigation();
              scrollIntentRef.current = "up";
              stickBottomRef.current = false;
            } else if (y < prev - 4) {
              scrollIntentRef.current = "down";
            }
          }
          feedTouchYRef.current = y ?? null;
        }}
        className="chat-feed flex-1 min-h-0 overflow-y-auto scroll-slim px-3 sm:px-6 py-4">
        {feed.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-3">
            <div className="glass rounded-3xl px-6 py-5 max-w-[320px]">
              <div className="font-display font-semibold text-[15px] text-[var(--tx)]">{saved ? __t("Это ваше «Избранное»") : __t("Сообщений пока нет")}</div>
              <p className="text-[13.5px] text-[var(--tx-dim)] mt-1.5 leading-relaxed">
                {saved ? __t("Сохраняйте сюда заметки, ссылки и пересылайте важные сообщения.") : __t("Напишите первым — сообщение мгновенно появится у собеседника на всех его устройствах.")}
              </p>
            </div>
          </div>
        ) : (
          <div className="max-w-[860px] w-full min-w-0 mx-auto flex flex-col gap-2">
            {feedChunks.map((chunk, idx) => (
              <FeedChunk
                key={chunk.key}
                chunkKey={chunk.key}
                items={chunk.items}
                estimate={chunk.estimate}
                initialNear={idx === 0 || idx === feedChunks.length - 1}
                focusId={scrollTargetId}
                heightCache={heightCacheRef.current}
                renderItem={renderFeedItem}
              />
            ))}
            <AnimatePresence>
              {typingInfo && (
                <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex justify-start mt-1">
                  <div className="bubble-other rounded-[20px] rounded-bl-[8px] px-4 py-3 flex items-center gap-1.5">
                    <span className="typing-dot w-[7px] h-[7px] rounded-full bg-[var(--acc)] inline-block" />
                    <span className="typing-dot w-[7px] h-[7px] rounded-full bg-[var(--acc)] inline-block" />
                    <span className="typing-dot w-[7px] h-[7px] rounded-full bg-[var(--acc)] inline-block" />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* ======= Отложенные ======= */}
      <AnimatePresence>
        {pendingScheduled.length > 0 && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} className="shrink-0 mx-3 sm:mx-6 mb-1.5">
            <div className="glass rounded-2xl px-3.5 py-2.5 flex items-center gap-3">
              <span className="text-[var(--tx-faint)] shrink-0"><IconInfo size={17} /></span>
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-bold text-[var(--tx-dim)]">{`${__t("Отложено ·")} `}{pendingScheduled.length}</div>
                <div className="text-[12px] text-[var(--tx-faint)] truncate">
                  {`${__t("Ближайшее —")} `}{new Date(Math.min(...pendingScheduled.map((m) => db.parseExtra(m).scheduledAt ?? 0))).toLocaleString(uiLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </div>
              </div>
              <button onClick={() => { pendingScheduled.forEach((m) => db.deleteMessage(m.id)); pushToast("info", __t("Отложенные сообщения отменены")); }}
                className="text-[12px] font-bold text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer shrink-0">{__t("Отменить")}</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ======= Панель ответа / правки ======= */}
      <AnimatePresence>
        {(replyTo || editing) && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} className="shrink-0 mx-3 sm:mx-6 mb-1.5 max-w-[860px]">
            <div className="glass rounded-2xl px-3.5 py-2.5 flex items-center gap-3">
              <span className="text-[var(--acc)]">{editing ? <IconEdit size={17} /> : <IconReply size={17} />}</span>
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-bold text-[var(--acc)]">{editing ? __t("Редактирование") : __t("Ответ: {0}", { 0: memberLabel(replyTo!.sender_id) })}</div>
                <div className="text-[13px] text-[var(--tx-dim)] truncate">{(editing ?? replyTo)!.kind === "sticker" ? stickers.stickerPreviewText((editing ?? replyTo)!.text) : ((editing ?? replyTo)!.text || __t("[вложение]"))}</div>
              </div>
              {editing && (editing.kind === "image" || editing.kind === "file") && (
                <div className="flex items-center gap-2 shrink-0">
                  {editReplace ? (
                    <span className="flex items-center gap-1.5 text-[11.5px] font-bold text-[var(--acc)]">
                      {editReplace.kind === "image" && editReplace.b64 && (
                        <img src={editReplace.b64} alt="" className="w-7 h-7 rounded-md object-cover border border-[var(--g-border)]" />
                      )}
                      {editReplace.kind === "image" ? <IconImage size={15} /> : <IconFileText size={15} />} {__t("новое")}<button onClick={() => { setEditReplace(null); editReplaceRef.current = false; }} aria-label={__t("Убрать замену")} className="text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={13} /></button>
                    </span>
                  ) : (
                    <button onClick={() => { if (editing.kind === "image") replaceImgRef.current?.click(); else replaceDocRef.current?.click(); }}
                      className="flex items-center gap-1.5 text-[11.5px] font-bold text-[var(--acc)] glass-soft rounded-lg px-2 py-1 hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
                      {editing.kind === "image" ? <IconImage size={14} /> : <IconFileText size={14} />} {__t("Заменить")}</button>
                  )}
                </div>
              )}
              <button onClick={() => { setReplyTo(null); setEditing(null); setEditReplace(null); editReplaceRef.current = false; if (editing) setText(""); }} aria-label={__t("Отмена")} className="text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={17} /></button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ======= Навигация по результатам поиска в чате ======= */}
      {searchOpen && !!searchQ.trim() && (
        <div data-search-nav className="shrink-0 px-3 sm:px-6 pb-1.5 relative z-20">
          <div className="max-w-[860px] mx-auto glass rounded-2xl px-3.5 py-2 flex items-center gap-3">
            <span className="text-[var(--acc)] shrink-0"><IconSearch size={18} /></span>
            <span className="text-[13px] font-bold text-[var(--tx)]">
              {searchResults.length > 0
                ? __t("{0} из {1}", { 0: safeSearchIndex + 1, 1: searchResults.length })
                : (net.isServer() && !serverSearchState ? __t("Поиск…") : __t("Ничего не найдено"))}
            </span>
            {searchResults.length > 0 && (
              <button type="button" onClick={() => setSearchListOpen((v) => !v)}
                className="ml-auto text-[13px] font-bold text-[var(--acc)] hover:underline cursor-pointer">
                {searchListOpen ? __t("Скрыть список") : __t("Списком")}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ======= Стрелки навигации: поиск по чату или в начало/конец ======= */}
      {searchActive ? (
        <div className="absolute right-3 sm:right-5 bottom-[calc(152px+env(safe-area-inset-bottom))] z-30 flex flex-col gap-2">
          <button onClick={() => jumpSearchResult(safeSearchIndex - 1)} aria-label={__t("Предыдущее совпадение")} title={__t("Предыдущее")}
            className="w-11 h-11 rounded-full glass-deep flex items-center justify-center text-[var(--acc)] cursor-pointer control-motion">
            <IconChevronUp size={19} sw={2.4} />
          </button>
          <button onClick={() => jumpSearchResult(safeSearchIndex + 1)} aria-label={__t("Следующее совпадение")} title={__t("Следующее")}
            className="w-11 h-11 rounded-full glass-deep flex items-center justify-center text-[var(--acc)] cursor-pointer control-motion">
            <IconChevronDown size={19} sw={2.4} />
          </button>
        </div>
      ) : (showJumpTop || showJumpBottom) && (
        <div className="absolute right-3 sm:right-5 bottom-[calc(96px+env(safe-area-inset-bottom))] z-30 flex flex-col gap-2">
          {showJumpTop && (
            <button onClick={jumpToTop} aria-label={__t("В начало чата")} title={__t("В начало чата")}
              className="w-11 h-11 rounded-full glass-deep flex items-center justify-center text-[var(--acc)] cursor-pointer control-motion">
              <IconChevronUp size={19} sw={2.4} />
            </button>
          )}
          {showJumpBottom && (
            <button onClick={jumpToBottom} aria-label={__t("В конец чата")} title={__t("В конец чата")}
              className="w-11 h-11 rounded-full glass-deep flex items-center justify-center text-[var(--acc)] cursor-pointer control-motion">
              <IconChevronDown size={19} sw={2.4} />
            </button>
          )}
        </div>
      )}

      {/* ======= Композер ======= */}
      {otherBlocked ? (
        <div className="shrink-0 text-center text-[13px] text-[var(--tx-faint)] font-semibold py-3.5 glass-soft border-x-0 border-b-0">
          {__t("Вы заблокировали этого пользователя — сообщения недоступны")}</div>
      ) : isChannelReader ? (
        <div className="shrink-0 px-3 sm:px-6 pb-4 pt-1">
          <GlassButton variant="primary" size="lg" className="w-full max-w-[860px] mx-auto flex"
            onClick={() => { db.joinChannel(chatId, user.id); pushToast("success", __t("Вы подписались"), title); }}>
            <IconMegaphone size={18} /> {__t("Подписаться на канал")}</GlassButton>
        </div>
      ) : !canPost ? (
        <div className="shrink-0 text-center text-[13px] text-[var(--tx-faint)] font-semibold py-3.5 glass-soft border-x-0 border-b-0">
          {mutedHere ? __t("Вы заглушены в этом чате и не можете писать") : isThread ? __t("Подпишитесь на канал, чтобы комментировать") : __t("Писать могут только администраторы")}
        </div>
      ) : (
        <div className="shrink-0 px-3 sm:px-6 pb-3 pt-1 relative z-20" style={{ paddingBottom: "calc(12px + env(safe-area-inset-bottom))" }} onClick={(e) => e.stopPropagation()}>
          <div className="max-w-[860px] mx-auto">
            <AnimatePresence>
              {emojiOpen && (
                <motion.div initial={{ opacity: 0, y: 10, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.96 }}
                  className="glass-deep rounded-2xl p-3 mb-2">
                  <div className="flex gap-1.5 mb-2">
                    <button onClick={() => setPickerTab("emoji")}
                      className={`relative overflow-hidden px-3 py-1 rounded-full text-[12px] font-bold cursor-pointer control-motion ${pickerTab === "emoji" ? "text-[var(--acc-ink)]" : "glass-soft text-[var(--tx-dim)]"}`}>
                      {pickerTab === "emoji" && <span aria-hidden="true" className="pointer-events-none absolute inset-0 morph-seg-pill" />}
                      <span className="relative z-10">{t("Эмодзи")}</span>
                    </button>
                    <button onClick={() => setPickerTab("stickers")}
                      className={`relative overflow-hidden px-3 py-1 rounded-full text-[12px] font-bold cursor-pointer control-motion ${pickerTab === "stickers" ? "text-[var(--acc-ink)]" : "glass-soft text-[var(--tx-dim)]"}`}>
                      {pickerTab === "stickers" && <span aria-hidden="true" className="pointer-events-none absolute inset-0 morph-seg-pill" />}
                      <span className="relative z-10">{t("Стикеры")}</span>
                    </button>
                    <button onClick={() => setPickerTab("gif")}
                      className={`relative overflow-hidden px-3 py-1 rounded-full text-[12px] font-bold cursor-pointer control-motion ${pickerTab === "gif" ? "text-[var(--acc-ink)]" : "glass-soft text-[var(--tx-dim)]"}`}>
                      {pickerTab === "gif" && <span aria-hidden="true" className="pointer-events-none absolute inset-0 morph-seg-pill" />}
                      <span className="relative z-10">GIF</span>
                    </button>
                  </div>
                  {pickerTab === "gif" ? (
                    <div>
                      <div className="relative mb-2">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]"><IconSearch size={14} /></span>
                        <input value={gifQuery} onChange={(e) => setGifQuery(e.target.value)} placeholder={__t("Поиск GIF…")}
                          aria-label={__t("Поиск GIF")} className="field pl-8 !py-1.5 !text-[13px]" autoComplete="off" />
                        {gifQuery && (
                          <button type="button" onClick={() => setGifQuery("")} aria-label={__t("Очистить")}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={13} /></button>
                        )}
                      </div>
                      {gifLoading && gifResults.length === 0 ? (
                        <div className="py-6 flex justify-center"><Spinner size={20} /></div>
                      ) : gifResults.length === 0 ? (
                        <div className="py-5 text-center text-[12.5px] text-[var(--tx-dim)]">{gifLoading ? __t("Загрузка…") : __t("GIF не найдены")}</div>
                      ) : (
                        <div className="grid grid-cols-2 gap-1.5 max-h-[240px] overflow-y-auto scroll-slim" data-gif-results>
                          {gifResults.map((g) => (
                            <button key={g.id} type="button" onClick={() => sendGif(g)} title={g.title}
                              className="rounded-xl overflow-hidden bg-black/25 border border-[var(--g-border)] hover:border-[var(--acc)] cursor-pointer control-motion aspect-video flex items-center justify-center">
                              <img src={g.preview} alt={g.title || "GIF"} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : pickerTab === "emoji" ? (
                    <div className="grid grid-cols-8 gap-1 max-h-[240px] overflow-y-auto scroll-slim">
                      {INPUT_EMOJIS.map((e) => (
                        <button key={e} onClick={() => { setText((txt) => txt + e); taRef.current?.focus(); }}
                          aria-label={e}
                          className="text-[20px] rounded-lg py-1 hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                          <span className={`energy-emoji-panel energy-sticker-panel inline-block sticker-anim ${stickers.stickerAnimationClass(e)}`}>{e}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-6 gap-1.5 max-h-[240px] overflow-y-auto scroll-slim">
                      {pickerEmojiStickers.length === 0 && (
                        <div className="col-span-6 text-[12.5px] text-[var(--tx-dim)] py-3 text-center">
                          {__t("Нет установленных наборов. Включите их в разделе «Стикеры».")}</div>
                      )}
                      {pickerEmojiStickers.map((emoji) => {
                        const img = stickers.stickerImageSrc(emoji);
                        const lottie = stickers.stickerLottieSrc(emoji);
                        return (
                          <button key={emoji} onClick={() => sendSticker(emoji)} aria-label={img || lottie ? __t("Стикер") : emoji}
                            className="sticker-tile rounded-xl py-1.5 flex items-center justify-center hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                            {lottie
                              ? <LottieSticker src={lottie} size={44} energyKey="stickersPanel" className="select-none pointer-events-none" />
                              : img
                                ? <img src={img} alt={__t("Стикер")} className="w-11 h-11 object-contain select-none pointer-events-none" loading="lazy" decoding="async" draggable={false} />
                                : <span className="inline-block text-[26px]">{emoji}</span>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {pendingVoice ? (
              <VoicePreviewPanel src={pendingVoice.src} dur={pendingVoice.dur} onSend={sendVoice} onCancel={() => setPendingVoice(null)}
                onRerecord={() => { setPendingVoice(null); void startRecording(); }} />
            ) : videoRecording ? (
              <div className="glass rounded-[var(--radius-panel)] p-3 flex items-center gap-3">
                <motion.span animate={{ opacity: [0.45, 1, 0.45] }} transition={{ repeat: Infinity, duration: 1.2 }} className="w-3 h-3 rounded-full bg-[var(--danger-solid)] shrink-0" />
                <span className="flex-1 text-[14.5px] text-[var(--tx)] font-semibold">{`${__t("Запись видео…")} `}{formatDuration(vidSec)} / 0:30</span>
                <GlassButton variant="ghost" size="sm" onClick={() => stopVideoRec(false)}>{__t("Отмена")}</GlassButton>
                <GlassButton variant="primary" size="sm" onClick={() => stopVideoRec(true)}><IconCheck size={15} /> {__t("Готово")}</GlassButton>
              </div>
            ) : recording ? (
              <div className="glass rounded-[var(--radius-panel)] p-3 flex items-center gap-3">
                <motion.span animate={{ opacity: [0.45, 1, 0.45] }} transition={{ repeat: Infinity, duration: 1.2 }} className="w-3 h-3 rounded-full bg-[var(--danger-solid)] shrink-0" />
                <span className="flex-1 text-[14.5px] text-[var(--tx)] font-semibold">{`${__t("Запись голосового…")} `}{formatDuration(recSec)}</span>
                <GlassButton variant="ghost" size="sm" onClick={() => stopRecorder(false)}>{__t("Отмена")}</GlassButton>
                <GlassButton variant="primary" size="sm" onClick={() => stopRecorder(true)}><IconCheck size={15} /> {__t("Готово")}</GlassButton>
              </div>
            ) : (
              <div className="glass-panel chat-composer relative rounded-[26px] p-1.5 pl-2 flex items-end gap-1">
                {textSelection && (
                  <div role="toolbar" aria-label={__t("Форматирование текста")} data-format-toolbar
                    className="absolute bottom-full left-0 mb-2 z-30 glass-deep rounded-2xl p-1.5 flex flex-wrap items-center gap-1 max-w-[min(420px,calc(100vw-24px))]"
                    onMouseDown={(e) => e.preventDefault()}>
                    {([
                      ["bold", "Ж", "Жирный"],
                      ["italic", "К", "Курсив"],
                      ["underline", "Ч", "Подчёркнутый"],
                      ["strike", "З", "Зачёркнутый"],
                      ["mono", "Моно", "Моноширинный шрифт"],
                      ["serif", "С засечками", "Шрифт с засечками"],
                      ["large", "Крупный", "Крупный шрифт"],
                      ["link", "Ссылка", "Добавить ссылку"],
                    ] as Array<[FormatKind, string, string]>).map(([kind, label, title]) => (
                      <button key={kind} type="button" title={__t(title)} aria-label={__t(title)}
                        data-format={kind}
                        onClick={() => applyTextFormat(kind)}
                        className={`rounded-lg px-2.5 py-1.5 text-[12px] font-bold glass-soft hover:border-[var(--g-border-hi)] text-[var(--tx)] cursor-pointer ${kind === "bold" ? "font-extrabold" : kind === "italic" ? "italic" : kind === "underline" ? "underline" : kind === "strike" ? "line-through" : kind === "mono" ? "font-mono" : ""}`}>
                        {__t(label)}
                      </button>
                    ))}
                  </div>
                )}
                <div className="relative">
                  <button onClick={() => { setEmojiOpen(false); setAttachOpen((v) => !v); }} aria-label={t("Вложения")} title={t("Вложения")}
                    className={`p-2.5 rounded-xl control-motion cursor-pointer ${attachOpen ? "text-[var(--acc)] bg-[var(--g-hover)]" : "text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)]"}`}>
                    <IconAttach size={21} />
                  </button>
                  <AnimatePresence>
                    {attachOpen && (
                      <>
                        <div className="fixed inset-0 z-20" onClick={() => setAttachOpen(false)} />
                        <motion.div initial={{ opacity: 0, y: 8, scale: 0.92 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6, scale: 0.94 }}
                          transition={{ type: "spring", stiffness: 420, damping: 30 }}
                          className="absolute bottom-full left-0 mb-2 z-30 glass-deep rounded-2xl p-1.5 w-[196px]">
                          <MenuRow icon={<IconImage size={18} />} label={t("Фото")} onClick={() => { setAttachOpen(false); fileImgRef.current?.click(); }} />
                          <MenuRow icon={<IconFileText size={18} />} label={t("Файл")} onClick={() => { setAttachOpen(false); fileDocRef.current?.click(); }} />
                          <MenuRow icon={<IconPoll size={18} />} label={t("Опрос")} onClick={() => { setAttachOpen(false); setPollOpen(true); }} />
                          <MenuRow icon={<IconMapPin size={18} />} label={locating ? __t("Определяем…") : t("Геолокация")} onClick={sendLocation} />
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>
                <button onClick={() => setEmojiOpen((v) => !v)} aria-label={t("Эмодзи")}
                  className={`p-2.5 rounded-xl control-motion cursor-pointer ${emojiOpen ? "text-[var(--acc)] bg-[var(--g-hover)]" : "text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)]"}`}>
                  <IconSmile size={21} />
                </button>
                <textarea ref={taRef} rows={1} value={text} placeholder={isThread ? t("Комментарий…") : t("Сообщение…")}
                  className="flex-1 min-w-0 bg-transparent outline-none resize-none text-[15px] text-[var(--tx)] placeholder-[var(--tx-faint)] px-1 py-2.5 max-h-[130px] scroll-slim"
                  onSelect={(e) => syncTextSelection(e.currentTarget)}
                  onMouseUp={(e) => syncTextSelection(e.currentTarget)}
                  onKeyUp={(e) => syncTextSelection(e.currentTarget)}
                  onTouchEnd={(e) => syncTextSelection(e.currentTarget)}
                  onChange={(e) => {
                    const value = e.target.value;
                    setText(value);
                    if (value.trim() === "") setTextSelection(null);
                    if (!pendingChatId) sendTyping(chatId);
                    const draftId = !isThread && value ? ensureWriteChat() : chatId;
                    if (!isThread) db.setDraft(user.id, draftId, value);
                    const el = e.target;
                    el.style.height = "auto";
                    el.style.height = Math.min(el.scrollHeight, 130) + "px";
                    
                    // Mention autocomplete: только в группах, по логину участника
                    const cursorPos = el.selectionStart;
                    const beforeCursor = value.slice(0, cursorPos);
                    const trigger = parseMentionTrigger(beforeCursor, meta?.type === "group");
                    if (trigger) {
                      setMentionQuery(trigger.query);
                      mentionTriggerRef.current = trigger.start;
                      const suggestions = mentionCandidates(meta?.members || [], trigger.query, user.id);
                      setMentionSuggestions(suggestions as typeof mentionSuggestions);
                      setShowMentions(suggestions.length > 0);
                    } else {
                      setShowMentions(false);
                      setMentionSuggestions([]);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") { setReplyTo(null); setEditing(null); setShowMentions(false); }
                    if (e.key === "Enter" && !e.shiftKey && settings.prefs.enterSend) { e.preventDefault(); if (!e.repeat) send(); }
                    if (e.key === "Tab" && showMentions && mentionSuggestions.length > 0) {
                      e.preventDefault();
                      const selected = mentionSuggestions[0];
                      const res = applyMention(text, mentionTriggerRef.current, selected.username);
                      setText(res.text);
                      if (!isThread) db.setDraft(user.id, chatId, res.text);
                      setShowMentions(false);
                      setMentionSuggestions([]);
                      setTimeout(() => { const el = taRef.current; if (el) { el.focus(); try { el.setSelectionRange(res.cursor, res.cursor); } catch { /* noop */ } } }, 0);
                    }
                  }} />
                {sendingFile ? (
                  <span className="p-2.5 text-[var(--acc)] flex items-center gap-1.5">
                    <Spinner size={22} />
                    {fileProgress > 0 && <span className="text-[11px] font-bold">{fileProgress}%</span>}
                  </span>
                ) : text.trim() ? (
                  <button type="button"
                    aria-label={editing ? t("Сохранить") : t("Отправить (удерживайте — отложить)")}
                    title={editing ? __t("Сохранить") : __t("Нажмите — отправить · удерживайте — отложить")}
                    onPointerDown={() => {
                      if (editing) return;
                      longPressedRef.current = false;
                      longPressRef.current = window.setTimeout(() => { longPressedRef.current = true; setScheduleText(text.trim()); }, 480);
                    }}
                    onPointerUp={() => { if (longPressRef.current) window.clearTimeout(longPressRef.current); }}
                    onPointerLeave={() => { if (longPressRef.current) window.clearTimeout(longPressRef.current); }}
                    onClick={() => { if (longPressedRef.current) { longPressedRef.current = false; return; } send(); }}
                    className="p-2.5 rounded-full text-[var(--acc-ink)] bg-[var(--acc)] hover:opacity-90 control-motion cursor-pointer select-none touch-none">
                    {editing ? <IconCheck size={21} /> : <IconSend size={21} />}
                  </button>
                ) : (
                  <div className="flex items-center">
                    <button type="button" onClick={() => void startRecording()} aria-label={t("Записать голосовое")} title={t("Голосовое сообщение")}
                      className="p-2.5 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                      <IconMic size={21} />
                    </button>
                    <button type="button" onClick={() => void startVideoRec()} aria-label={t("Записать видеосообщение")} title={t("Видеосообщение (кружок)")}
                      className="p-2.5 rounded-xl text-[var(--tx-dim)] hover:text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer">
                      <IconVideo size={21} />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
          <input ref={fileImgRef} type="file" accept="image/*" multiple hidden onChange={(e) => { void onPickImages(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          <input ref={fileDocRef} type="file" hidden onChange={(e) => { void onPickDoc(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={replaceImgRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; editReplaceRef.current = true; void onPickImage(f).finally(() => { editReplaceRef.current = false; }); }} />
          <input ref={replaceDocRef} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; editReplaceRef.current = true; void onPickDoc(f).finally(() => { editReplaceRef.current = false; }); }} />
          
          {/* Mention autocomplete dropdown */}
          <AnimatePresence>
            {showMentions && mentionSuggestions.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="absolute bottom-full left-0 mb-2 w-[260px] max-w-[calc(100vw-24px)] max-h-[45dvh] overflow-y-auto scroll-slim glass-deep rounded-2xl p-1.5 z-30"
              >
                {mentionSuggestions.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => {
                      const res = applyMention(text, mentionTriggerRef.current, m.username);
                      setText(res.text);
                      if (!isThread) db.setDraft(user.id, chatId, res.text);
                      setShowMentions(false);
                      setMentionSuggestions([]);
                      setTimeout(() => { const el = taRef.current; if (el) { el.focus(); try { el.setSelectionRange(res.cursor, res.cursor); } catch { /* noop */ } } }, 0);
                    }}
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left hover:bg-[var(--g-hover)] cursor-pointer"
                  >
                    <Avatar name={db.getContactName(m.id) ?? m.name} avatar={m.avatar} video={m.video_avatar} size={30} />
                    <span className="flex-1 min-w-0">
                      <span className="font-semibold text-[13.5px] text-[var(--tx)] truncate block">{db.getContactName(m.id) ?? m.name}</span>
                      <span className="text-[11.5px] text-[var(--tx-faint)] truncate block">@{m.username}</span>
                    </span>
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* ======= Меню сообщения ======= */}
      <div className="fixed inset-0 z-40" style={{ display: menu ? "block" : "none" }} onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
      <AnimatePresence>
        {menu && (
          <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.92 }} transition={{ duration: 0.13 }}
            className="fixed z-50 glass-deep rounded-2xl p-1.5 w-52 overflow-y-auto scroll-slim" style={{ left: menu.x, top: menu.y, maxHeight: `calc(100dvh - ${menu.y}px - 10px)` }} onClick={(e) => e.stopPropagation()}>
            <div className="grid grid-cols-6 gap-0.5 px-1 pt-1 pb-1.5 mb-1 border-b border-[var(--g-border)]">
              {REACTION_EMOJIS.map((e) => (
                <button type="button" key={e}
                  onClick={() => { db.toggleReaction(menu.msg.id, user.id, e); setMenu(null); }}
                  aria-label={__t("Реакция {0}", { 0: e })} className="text-[18px] w-7 h-7 flex items-center justify-center rounded-lg cursor-pointer hover:bg-[var(--g-hover)]">{e}</button>
              ))}
            </div>
            <MenuRow icon={<IconReply size={16} />} label={t("Ответить")} onClick={() => { setReplyTo(menu.msg); setEditing(null); setMenu(null); window.setTimeout(() => taRef.current?.focus(), 50); }} />
            {menu.msg.sender_id === user.id && (menu.msg.kind === "text" || menu.msg.kind === "image" || menu.msg.kind === "file") && !db.isScheduledPending(menu.msg) && (
              <MenuRow icon={<IconEdit size={16} />} label={t("Изменить")} onClick={() => startEdit(menu.msg)} />
            )}
            {/* В ветке комментариев закрепление создавало бы мёртвую запись: панель закреплённых показывается только в чате. */}
            {!isThread && (isDirect || isManager) && menu.msg.kind !== "poll" && (
              pinnedIds.has(menu.msg.id)
                ? <MenuRow icon={<IconPin size={16} />} label={t("Открепить")} onClick={() => { db.unpinMessage(chatId, menu.msg.id); setMenu(null); }} />
                : <MenuRow icon={<IconPin size={16} />} label={t("Закрепить")} onClick={() => { db.pinMessage(chatId, menu.msg.id, user.id); setMenu(null); }} />
            )}
            <MenuRow icon={<IconForward size={16} />} label={t("Переслать")} onClick={() => { setForwardMsg(menu.msg); setMenu(null); }} />
            <MenuRow icon={<IconShare size={16} />} label={t("Поделиться")} onClick={() => void shareMessage(menu.msg)} />
            {menu.msg.kind === "text" && <MenuRow icon={<IconCopy size={16} />} label={t("Копировать")} onClick={() => copyMsg(menu.msg)} />}
            {(menu.msg.kind === "image" || menu.msg.kind === "file" || menu.msg.kind === "voice" || menu.msg.kind === "video") && (menu.msg.file_data || menu.msg.file_ref) && (
              <MenuRow icon={<IconDownload size={16} />} label={t("Скачать")} onClick={() => { setMenu(null); void downloadAttachment(menu.msg); }} />
            )}
            {(menu.msg.kind === "audio" || (menu.msg.kind === "file" && String(menu.msg.file_mime || "").startsWith("audio/"))) && (menu.msg.file_ref || menu.msg.file_data) && (
              <>
                <MenuRow icon={MUSIC_MENU_ICON} label={t("Закрепить в профиле")} onClick={() => { const target = menu.msg; setMenu(null); void pinAudioToProfile(target, true); }} />
                <MenuRow icon={MUSIC_MENU_ICON} label={t("В любимую музыку")} onClick={() => { const target = menu.msg; setMenu(null); void pinAudioToProfile(target, false); }} />
              </>
            )}
            {menu.msg.sender_id === user.id && menu.msg.kind === "text" && !db.isScheduledPending(menu.msg) && (
              <MenuRow icon={<IconInfo size={16} />} label={t("Отложить…")} onClick={() => { setScheduleText(menu.msg.text); setMenu(null); }} />
            )}
            <MenuRow icon={<IconInfo size={16} />} label={t("Подробнее")} onClick={() => { setInfoMsg(menu.msg); setMenu(null); }} />
            {saved ? (
              <MenuRow danger icon={<IconTrash size={16} />} label={t("Удалить")} onClick={() => {
                const id = menu.msg.id;
                setMenu(null);
                deleteSavedMessage(id);
              }} />
            ) : (
              <MenuRow danger icon={<IconTrash size={16} />} label={t("Удалить")} onClick={() => { setConfirmDel(menu.msg); setMenu(null); }} />
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ======= Модалки ======= */}
      <AnimatePresence>{confirmDel && (() => {
        const canDeleteForAll = !saved && (confirmDel.sender_id === user.id || ((isManager || myRole === "moderator") && (meta.type === "group" || meta.type === "channel")));
        if (saved) {
          return (
            <ModalShell onClose={() => setConfirmDel(null)} width={380}>
              <div className="font-display font-bold text-[18px] text-[var(--tx)]">{t("Удалить сообщение?")}</div>
              <p className="text-[13.5px] text-[var(--tx-dim)] mt-2 leading-relaxed">
                {__t("Сообщение будет удалено из «Избранного» без возможности восстановления.")}
              </p>
              <div className="flex flex-col gap-2 mt-5">
                <GlassButton variant="danger" onClick={() => {
                  const id = confirmDel.id;
                  deleteSavedMessage(id);
                  setConfirmDel(null);
                }}>{t("Удалить")}</GlassButton>
                <GlassButton variant="ghost" onClick={() => setConfirmDel(null)}>{t("Отмена")}</GlassButton>
              </div>
            </ModalShell>
          );
        }
        return (
        <ModalShell onClose={() => setConfirmDel(null)} width={380}>
          <div className="font-display font-bold text-[18px] text-[var(--tx)]">{t("Удалить сообщение?")}</div>
          <p className="text-[13.5px] text-[var(--tx-dim)] mt-2 leading-relaxed">
            {canDeleteForAll
              ? __t("«Удалить у всех» — сообщение исчезнет у всех участников чата. «Удалить у меня» — скроется только в вашем аккаунте.")
              : __t("Сообщение скроется только у вас — у остальных участников оно останется.")}
          </p>
          <div className="flex flex-col gap-2 mt-5">
            {canDeleteForAll && (
              <GlassButton variant="danger" onClick={() => {
                const id = confirmDel.id;
                db.deleteMessage(id); clearDeletedRefs(id); setConfirmDel(null);
                pushToast("info", __t("Сообщение удалено у всех"));
              }}>{t("Удалить у всех")}</GlassButton>
            )}
            <GlassButton variant={canDeleteForAll ? "soft" : "danger"} onClick={() => {
              const id = confirmDel.id;
              db.hideMessageForMe(id, user.id); clearDeletedRefs(id); setConfirmDel(null);
              pushToast("info", __t("Сообщение удалено у вас"));
            }}>{t("Удалить у меня")}</GlassButton>
            <GlassButton variant="ghost" onClick={() => setConfirmDel(null)}>{t("Отмена")}</GlassButton>
          </div>
        </ModalShell>
        );
      })()}</AnimatePresence>
      <AnimatePresence>{forwardMsg && <ForwardModal meId={user.id} onClose={() => setForwardMsg(null)} onPick={(cid, hideAuthor) => doForward(cid, hideAuthor)} />}</AnimatePresence>
      <AnimatePresence>{groupOpen && (meta.type === "group" || meta.type === "channel") && (
        <GroupModal chatId={chatId} meId={user.id} type={meta.type} onClose={() => setGroupOpen(false)}
          onStartLive={() => { setGroupOpen(false); setLiveHostOpen(true); }}
          onLeave={myRole ? () => { db.leaveChat(chatId, user.id); setGroupOpen(false); closeChat(); pushToast("info", meta.type === "channel" ? __t("Вы отписались") : __t("Вы покинули группу")); } : undefined} />
      )}</AnimatePresence>
      {liveHostOpen && <LiveModal chatId={chatId} chatTitle={title} hostMode onClose={() => setLiveHostOpen(false)} />}
      {liveViewOpen && (liveViewLive ?? liveInfo) && (
        <LiveModal chatId={chatId} chatTitle={title} live={liveViewLive ?? liveInfo}
          onClose={() => { setLiveViewOpen(false); setLiveViewLive(null); }} />
      )}
      <AnimatePresence>{wallpaperOpen && <ChatWallpaperModal chatId={chatId} current={meta.wallpaper} onClose={() => setWallpaperOpen(false)} />}</AnimatePresence>
      <AnimatePresence>{infoMsg && <InfoModal m={infoMsg} meId={user.id} members={memberById} onClose={() => setInfoMsg(null)} />}</AnimatePresence>
      <AnimatePresence>{pollOpen && <PollModal allowAnonymous={!isDirect} onClose={() => setPollOpen(false)} onSend={(q, opts, pollOpts) => {
        const cid = ensureWriteChat();
        db.sendMessage({
          chatId: cid, senderId: user.id, senderName: user.name, kind: "poll",
          extra: JSON.stringify({ poll: {
            question: q,
            options: opts.map((t, i) => ({ id: "o" + i, text: t })),
            multiple: !!pollOpts.multiple,
            anonymous: !isDirect && !!pollOpts.anonymous,
            allowAddOptions: pollOpts.allowAddOptions !== false,
          } }),
          threadPostId: threadPostId ?? null,
        });
        setPollOpen(false);
        if (!isThread) db.setDraft(user.id, cid, "");
      }} />}</AnimatePresence>
      <AnimatePresence>{scheduleText !== null && (
        <ScheduleModal text={scheduleText} onClose={() => setScheduleText(null)} onSchedule={(ts) => {
          const cid = ensureWriteChat();
          db.scheduleMessage({ chatId: cid, senderId: user.id, senderName: user.name, text: scheduleText, deliverAt: ts });
          setText("");
          setScheduleText(null);
          db.setDraft(user.id, cid, "");
          pushToast("success", __t("Сообщение отложено"), new Date(ts).toLocaleString(uiLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
        }} />
      )}</AnimatePresence>

      {/* фото перед отправкой: одно или альбом (несколько медиа в одном пузыре) */}
      <AnimatePresence>
        {pendingImages.length > 0 && (
          <ModalShell onClose={() => setPendingImages([])} width={480}>
            <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-3 flex items-center gap-2">
              <IconImage size={19} />
              {pendingImages.length > 1 ? __t("Отправить {0} фото", { 0: pendingImages.length }) : t("Отправить фото")}
            </div>
            {pendingImages.length === 1 ? (
              <img src={pendingImages[0].b64} alt="" className="w-full max-h-[260px] object-contain rounded-2xl border border-[var(--g-border)]" />
            ) : (
              <div className="grid grid-cols-3 gap-1.5 max-h-[280px] overflow-y-auto scroll-slim">
                {pendingImages.map((it, idx) => (
                  <div key={it.key} className="relative aspect-square rounded-xl overflow-hidden border border-[var(--g-border)] bg-black/20" data-pending-image={idx}>
                    <img src={it.b64} alt={it.name} className="w-full h-full object-cover" />
                    <button type="button" onClick={() => setImageEditor({ src: it.b64, index: idx })}
                      aria-label={__t("Редактировать фото")} title={__t("Редактировать")}
                      className="absolute left-1 top-1 w-7 h-7 rounded-full glass-deep flex items-center justify-center text-white cursor-pointer">
                      <IconEdit size={13} />
                    </button>
                    <button type="button" onClick={() => setPendingImages((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={__t("Убрать фото")} title={__t("Убрать")}
                      className="absolute right-1 top-1 w-7 h-7 rounded-full glass-deep flex items-center justify-center text-white cursor-pointer">
                      <IconClose size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <input className="field mt-3" placeholder={pendingImages.length > 1 ? t("Подпись к альбому (необязательно)") : t("Подпись (необязательно)")} value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={200} />
            {pendingImages.length === 1 && (
              <div className="flex gap-2 mt-3">
                <GlassButton variant="soft" className="flex-1" onClick={() => setImageEditor({ src: pendingImages[0].b64, index: 0 })}>
                  <IconEdit size={16} /> {t("Редактировать")}
                </GlassButton>
              </div>
            )}
            <div className="flex gap-2 mt-3">
              <GlassButton variant="soft" className="flex-1" onClick={() => { setPendingImages([]); setCaption(""); }}>{t("Отмена")}</GlassButton>
              <GlassButton variant="primary" className="flex-1" onClick={() => void sendImages()} disabled={sendingFile}>
                {sendingFile ? <Spinner size={16} /> : <IconSend size={17} />} {pendingImages.length > 1 ? __t("Отправить альбом") : t("Отправить")}
              </GlassButton>
            </div>
          </ModalShell>
        )}
      </AnimatePresence>

      {/* полноценный редактор фото перед отправкой */}
      {imageEditor && pendingImages[imageEditor.index] && (
        <PhotoEditor src={imageEditor.src} fileName={pendingImages[imageEditor.index].name || "photo.jpg"} mode="message"
          onCancel={() => setImageEditor(null)}
          onApply={(res) => {
            const idx = imageEditor.index;
            setPendingImages((prev) => prev.map((it, i) => (i === idx ? { ...it, b64: res.dataUrl, name: res.name, mime: res.mime, width: res.width, height: res.height } : it)));
            setImageEditor(null);
          }} />
      )}
      {/* файл перед отправкой */}
      <AnimatePresence>
        {pendingFile && (
          <ModalShell onClose={() => setPendingFile(null)} width={400}>
            <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-4 flex items-center gap-2"><IconFileText size={19} /> {t("Отправить файл")}</div>
            <div className="glass-soft rounded-2xl p-4 flex items-center gap-3.5">
              <span className="w-12 h-12 rounded-xl flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc)" }}>
                <IconFileText size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold text-[14.5px] text-[var(--tx)] truncate">{pendingFile.name}</span>
                <span className="block text-[12.5px] text-[var(--tx-dim)] mt-0.5">
                  {pendingFile.size > 0 ? __t("{0} МБ · ", { 0: Math.round(pendingFile.size / 1024 / 1024 * 10) / 10 }) : ""}{pendingFile.mime || __t("файл")}
                </span>
              </span>
            </div>
            <div className="flex gap-2 mt-4">
              <GlassButton variant="soft" className="flex-1" onClick={() => setPendingFile(null)}>{__t("Отмена")}</GlassButton>
              <GlassButton variant="primary" className="flex-1" onClick={sendFile}><IconSend size={17} /> {__t("Отправить")}</GlassButton>
            </div>
          </ModalShell>
        )}
      </AnimatePresence>

      {/* видео перед отправкой */}
      <AnimatePresence>
        {pendingVideo && (
          <ModalShell onClose={() => setPendingVideo(null)} width={360}>
            <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-4 text-center">{`${__t("Видеосообщение ·")} `}{formatDuration(pendingVideo.dur)}</div>
            <PendingVideoPreview src={pendingVideo.src} />
            <div className="flex gap-2 mt-5">
              <GlassButton variant="soft" className="flex-1" onClick={() => setPendingVideo(null)}>{__t("Отмена")}</GlassButton>
              <GlassButton variant="soft" className="flex-1" onClick={() => { setPendingVideo(null); void startVideoRec(); }}>
                <IconVideo size={16} /> {__t("Перезаписать")}</GlassButton>
              <GlassButton variant="primary" className="flex-1" onClick={sendVideo}><IconSend size={16} /> {__t("Отправить")}</GlassButton>
            </div>
          </ModalShell>
        )}
      </AnimatePresence>

      {/* живое превью записи видео */}
      <AnimatePresence>
        {videoRecording && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="fixed inset-0 z-[65] flex items-center justify-center p-4" style={MODAL_BACKDROP}>
            <div className="text-center">
              <video ref={vidPreviewRef} autoPlay muted playsInline
                className="w-[260px] h-[260px] rounded-full object-cover mx-auto border-4"
                style={{ borderColor: "color-mix(in srgb, var(--acc) 60%, transparent)" }} />
              <div className="mt-4 flex items-center justify-center gap-2 text-[15px] font-bold text-white">
                <motion.span animate={{ opacity: [0.45, 1, 0.45] }} transition={{ repeat: Infinity, duration: 1.2 }} className="w-3 h-3 rounded-full bg-[var(--danger-solid)]" />
                {formatDuration(vidSec)} / 0:30
              </div>
              <div className="flex justify-center gap-3 mt-4">
                <GlassButton variant="soft" onClick={() => stopVideoRec(false)}><IconStop size={17} /> {__t("Отмена")}</GlassButton>
                <GlassButton variant="primary" onClick={() => stopVideoRec(true)}><IconCheck size={17} /> {__t("Готово")}</GlassButton>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* обработка видео */}
      <AnimatePresence>
        {videoProcessing && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="fixed inset-0 z-[66] flex items-center justify-center p-4" style={MODAL_BACKDROP}>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.36, ease: "easeOut" }} className="glass-panel rounded-[var(--radius-panel)] p-6 w-full max-w-[300px] text-center">
              <Spinner size={30} className="text-[var(--acc)] mx-auto" />
              <div className="font-display font-bold text-[15px] text-[var(--tx)] mt-3">{__t("Готовим видео…")}</div>
              <p className="text-[12.5px] text-[var(--tx-dim)] mt-1.5 leading-relaxed">{__t("Конвертируем в универсальный формат со звуком")}</p>
              {videoProgress > 0 && (
                <div className="mt-3 h-1.5 rounded-full overflow-hidden bg-[var(--g-hover)]">
                  <motion.div className="h-full w-full origin-left rounded-full" style={{ background: "var(--acc)" }} initial={{ scaleX: 0 }} animate={{ scaleX: Math.min(1, Math.max(0, videoProgress / 100)) }} transition={{ duration: 0.2, ease: "linear" }} />
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* видеофайл (просмотр во встроенной модалке) */}
      <AnimatePresence>
        {videoModal && (
          <ModalShell onClose={() => setVideoModal(null)} width={720}>
            <div className="flex items-center justify-between gap-3 mb-3 min-w-0">
              <div className="flex-1 min-w-0 font-display font-bold text-[15px] text-[var(--tx)] truncate">{videoModal.name}</div>
              <button onClick={() => setVideoModal(null)} aria-label={__t("Закрыть")}
                className="glass-soft rounded-xl p-2 text-[var(--tx-dim)] hover:text-[var(--acc)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
                <IconClose size={18} />
              </button>
            </div>
            <video src={videoModal.src} poster={videoModal.poster ?? undefined} controls autoPlay playsInline
              className="w-full max-h-[62dvh] object-contain rounded-2xl bg-black" />
            <div className="flex items-center justify-between gap-3 mt-3 min-w-0">
              <span className="text-[12px] text-[var(--tx-faint)] truncate">{t("Браузер не поддерживает этот кодек? Скачайте файл:")}</span>
              <button type="button" onClick={(e) => { e.stopPropagation(); void saveUrlToDevice(videoModal.src, videoModal.name); }}
                className="shrink-0 glass-soft rounded-xl px-3 py-1.5 text-[12.5px] font-bold text-[var(--acc)] cursor-pointer">{t("Скачать")}</button>
            </div>
          </ModalShell>
        )}
      </AnimatePresence>

      {/* ветка комментариев к посту (канал/группа) */}
      {!isThread && threadPost && (
        <ModalPortal>
          <div className="fixed inset-0 z-[76] flex items-end sm:items-center sm:justify-center p-0 sm:p-4" style={MODAL_BACKDROP} onClick={() => setThreadPost(null)}>
            <div className="w-full sm:max-w-[480px] h-[92dvh] sm:h-[82dvh] glass-panel rounded-t-[24px] sm:rounded-[24px] overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}>
              <ChatViewInner chatId={chatId} threadPostId={threadPost} onCloseThread={() => setThreadPost(null)} />
            </div>
          </div>
        </ModalPortal>
      )}

      {/* лайтбокс с зумом (колесо/ pinch / двойной тап) */}
      {lightbox && <PhotoLightbox src={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
}

/* ================= ВСПОМОГАТЕЛЬНЫЕ ================= */
function formatLastSeen(ts: number): string {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? __t("в {0}", { 0: formatTime(ts) }) : __t("{0} в {1}", { 0: formatDayLabel(ts), 1: formatTime(ts) });
}

function PendingVideoPreview({ src }: { src: string }) {
  const [muted, setMuted] = useState(true);
  const vref = useRef<HTMLVideoElement>(null);
  const urlRef = useRef<string | null>(null);
  if (!urlRef.current) {
    try {
      const i = src.indexOf(",");
      const meta = src.slice(0, i);
      const bin = atob(src.slice(i + 1));
      const arr = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
      const mime = /data:(.*?);/.exec(meta)?.[1] ?? "video/mp4";
      urlRef.current = URL.createObjectURL(new Blob([arr], { type: mime }));
    } catch { urlRef.current = src; }
  }
  /* blob-URL превью не должен течь после закрытия превью */
  useEffect(() => () => {
    if (urlRef.current && urlRef.current.startsWith("blob:")) URL.revokeObjectURL(urlRef.current);
  }, []);
  return (
    <div className="relative mx-auto w-[200px] h-[200px]">
      <video ref={vref} src={urlRef.current} autoPlay loop muted={muted} playsInline
        className="w-full h-full rounded-full object-cover border-2"
        style={{ borderColor: "color-mix(in srgb, var(--acc) 55%, transparent)" }} />
      <button onClick={() => { const v = vref.current; const next = !muted; if (v) v.muted = next; setMuted(next); if (!next && v) void v.play().catch(() => undefined); }}
        aria-label={muted ? __t("Включить звук") : __t("Выключить звук")}
        title={muted ? __t("Включить звук предпросмотра") : __t("Выключить звук")}
        className="absolute -bottom-1 -right-1 w-10 h-10 rounded-full flex items-center justify-center text-[var(--acc-ink)] cursor-pointer control-motion"
        style={{ background: "var(--acc)" }}>
        {muted ? <IconSmile size={0} className="hidden" /> : null}
        {muted ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
      </button>
    </div>
  );
}

/* ================= ГРУППА / КАНАЛ ================= */
/* Адрес ссылки: публичные каналы — /channel/<slug>, публичные группы — /group/<slug>,
   приватные — прежний инвайт /+<slug>. */
function groupLinkPath(meta: { type: string; privacy: string; inviteLink: string | null } | null | undefined, slug?: string | null): string {
  const s = slug ?? meta?.inviteLink ?? "";
  if (!s) return "";
  if (meta?.privacy === "public") return (meta.type === "channel" ? "/channel/" : "/group/") + s;
  return "/+" + s;
}
function GroupModal({ chatId, meId, type, onClose, onLeave, onStartLive }: { chatId: string; meId: string; type: "group" | "channel"; onClose: () => void; onLeave?: () => void; onStartLive?: () => void }) {
  const { tick, pushToast, openUserProfile } = useApp();
  const { t } = useI18n();
  const meta = useMemo(() => db.getChatMeta(chatId, meId), [chatId, meId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const [name, setName] = useState(meta?.title ?? "");
  const [desc, setDesc] = useState(meta?.description ?? "");
  const [editOpen, setEditOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [savingVideo, setSavingVideo] = useState(false);
  const photoRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const [ctab, setCtab] = useState<"info" | "subs" | "media" | "members" | "invite" | "stats">(type === "channel" ? "info" : "members");
  const [shareOpen, setShareOpen] = useState(false);
  const [storyOpen, setStoryOpen] = useState(false);
  const [chatStoryView, setChatStoryView] = useState(false);
  const [stats, setStats] = useState<net.ChatStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsReload, setStatsReload] = useState(0);
  const [tagEditId, setTagEditId] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState("");
  const [link, setLink] = useState(meta?.inviteLink ?? "");
  const [linkState, setLinkState] = useState<"idle" | "checking" | "free" | "busy" | "invalid">("idle");
  const [lightboxSrc, setLightboxSrc] = useState<{ src: string; kind: string; name: string | null } | null>(null);
  const [serverCandidates, setServerCandidates] = useState<Array<{ id: string; name: string; username: string; avatar: string | null; video_avatar?: string | null; status?: string }>>([]);
  const candidatesSeqRef = useRef(0);
  useEscapeClose(!!lightboxSrc, () => setLightboxSrc(null));
  useEffect(() => {
    const q = query.trim();
    if (!net.isServer() || q.length < 2) { setServerCandidates([]); return; }
    const seq = ++candidatesSeqRef.current;
    let alive = true;
    const t = window.setTimeout(() => {
      void net.apiSearchUsers(q).then((rows) => {
        if (!alive || seq !== candidatesSeqRef.current) return;
        try { db.cachePublicUsers(rows); } catch { /* noop */ }
        setServerCandidates(rows.map((r) => ({
          id: String(r.id || ""), name: String(r.name || ""), username: String(r.username || ""),
          avatar: (r.avatar as string | null) ?? null,
          video_avatar: (r.video_avatar as string | null) ?? null,
          status: String(r.status || ""),
        })).filter((p) => p.id));
      }).catch(() => { /* noop */ });
    }, 250);
    return () => { alive = false; window.clearTimeout(t); };
  }, [query]);
  const isOwner = meta?.myRole === "owner";
  const isManager = meta?.myRole === "owner" || meta?.myRole === "admin";
  const media = useMemo(() => db.chatMedia(chatId), [chatId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (ctab !== "stats" || !isManager || !net.isServer()) return;
    let alive = true;
    setStatsLoading(true);
    void net.apiChatStats(chatId)
      .then((s) => { if (alive) setStats(s); })
      .catch(() => { if (alive) pushToast("error", __t("Не удалось загрузить статистику")); })
      .finally(() => { if (alive) setStatsLoading(false); });
    return () => { alive = false; };
  }, [ctab, isManager, chatId, statsReload, pushToast]);
  const linkValid = /^[a-z0-9_]{4,24}$/.test(link);
  const checkLink = async (value: string) => {
    setLink(value);
    if (!/^[a-z0-9_]{4,24}$/.test(value)) { setLinkState(value ? "invalid" : "idle"); return; }
    if (value === meta?.inviteLink) { setLinkState("idle"); return; }
    setLinkState("checking");
    const free = db.isServer() ? (await net.apiCheckChannelLink(value)).free : db.isChannelLinkFreeLocal(value, chatId);
    setLinkState(free ? "free" : "busy");
  };
  const saveLink = () => {
    db.updateChatMeta(chatId, { inviteLink: link });
    const nextPath = groupLinkPath(meta, link);
    pushToast("success", __t("Ссылка обновлена"), nextPath);
    /* Новый публичный адрес /channel|group/<slug> сразу отражаем в адресной строке. */
    if (meta?.privacy === "public") {
      try { router.navigate(nextPath, true); } catch { /* noop */ }
    }
  };
  const publicOrigin = net.getApiBase() || window.location.origin;
  const copyLink = () => {
    const url = publicOrigin + groupLinkPath(meta);
    try { void navigator.clipboard.writeText(url); } catch { /* буфер недоступен */ }
    pushToast("success", __t("Ссылка скопирована"), url);
  };
  const shareLink = () => {
    const url = publicOrigin + groupLinkPath(meta);
    const title = meta?.title ?? "";
    const kindLabel = meta?.type === "channel" ? __t("канал") : __t("группу");
    /* нативный «Поделиться», если доступен (мобильные) — иначе модалка выбора чата */
    const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
    if (nav.share) {
      void nav.share({ title, text: __t("Присоединяйся: {0} «{1}» в MAXandra", { 0: kindLabel, 1: title }), url }).catch(() => setShareOpen(true));
    } else {
      setShareOpen(true);
    }
  };
  const sendLinkToChat = (targetChatId: string) => {
    const me = db.getUser(meId);
    if (!me) return;
    const url = publicOrigin + groupLinkPath(meta);
    const title = meta?.title ?? "";
    const kindLabel = meta?.type === "channel" ? __t("канал") : __t("группа");
    db.sendMessage({
      chatId: targetChatId, senderId: me.id, senderName: me.name, kind: "text",
      text: __t("👉 {0} «{1}» в MAXandra:\n{2}", { 0: kindLabel, 1: title, 2: url }),
    });
    setShareOpen(false);
    pushToast("success", __t("Ссылка отправлена"), __t("Приглашение появилось в выбранном чате"));
  };
  const regenLink = () => {
    const slug = db.genChannelSlug();
    db.updateChatMeta(chatId, { inviteLink: slug });
    setLink(slug);
    setLinkState("idle");
    pushToast("success", __t("Новая ссылка создана"), groupLinkPath(meta, slug));
  };
  if (!meta) return null;
  const memberIds = new Set(meta.members.map((m) => m.id));
  const candidatesMap = new Map<string, db.UserRow>();
  for (const u of db.searchUsers(query, meId)) if (!memberIds.has(u.id)) candidatesMap.set(u.id, u);
  for (const sp of serverCandidates) {
    if (!memberIds.has(sp.id) && !candidatesMap.has(sp.id)) {
      candidatesMap.set(sp.id, { ...sp, created_at: 0, last_seen: 0 } as unknown as db.UserRow);
    }
  }
  const candidates = [...candidatesMap.values()];
  const saveInfo = () => {
    db.updateChatMeta(chatId, { title: name, description: desc });
    pushToast("success", __t("Сохранено"), __t("Название и описание обновлены"));
    setEditOpen(false);
  };
  const mutedNow = db.isMuted(chatId, meId);
  const toggleMuteChat = () => {
    db.setMuted(meId, chatId, !mutedNow);
    pushToast("info", !mutedNow ? __t("Уведомления чата выключены") : __t("Уведомления чата включены"));
  };
  const mutedMap = new Map(db.listChatMutes(chatId).map((r) => [r.user_id, r.muted_until]));
  const bans = db.listChatBans(chatId);
  const canModerateTarget = (m: { id: string; role: string }) =>
    isManager && m.id !== meId && m.role !== "owner" && (m.role !== "admin" || isOwner);
  const memberBadge = (m: { role: string; tag?: string | null }) => {
    const custom = String(m.tag || "").trim();
    if (m.role === "owner") return __t("Владелец");
    if (custom) return custom;
    if (m.role === "admin") return __t("Админ");
    if (m.role === "moderator") return __t("Модератор");
    return "";
  };
  const saveMemberTag = (m: { id: string; name: string; tag?: string | null }) => {
    db.setMemberTag(chatId, m.id, tagDraft);
    setTagEditId(null);
    setTagDraft("");
    pushToast("info", __t("Тег обновлён"), db.getContactName(m.id) ?? m.name);
  };
  const changeMemberRole = (m: { id: string; name: string; role: string }, role: "admin" | "moderator" | "member") => {
    db.setMemberRole(chatId, m.id, role);
    pushToast("info", role === "admin" ? __t("Назначен админом") : role === "moderator" ? __t("Назначен модератором") : __t("Роль снята"), db.getContactName(m.id) ?? m.name);
    setStatsReload((v) => v + 1);
  };
  const renderMemberTag = (m: { id: string; name: string; username: string; role: string; tag?: string | null }) => {
    const badge = memberBadge(m);
    return (
      <>
        <span className="flex items-center gap-1.5 min-w-0">
          <button type="button" onClick={() => { if (m.id !== meId) openUserProfile(m.id); }}
            className="block font-bold text-[13.5px] text-[var(--tx)] truncate text-left hover:underline cursor-pointer">
            {db.displayName(m)}{m.id === meId && __t(" (вы)")}{mutedMap.has(m.id) ? __t(" · заглушён") : ""}
          </button>
          {badge && (
            <span data-member-tag={m.role} className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none text-[var(--acc)] border border-[color-mix(in_srgb,var(--acc)_45%,transparent)]">
              {badge}
            </span>
          )}
        </span>
        <span className="block text-[11.5px] text-[var(--tx-faint)] truncate">@{m.username}</span>
        {tagEditId === m.id && (
          <span className="flex items-center gap-1.5 mt-1.5" onClick={(e) => e.stopPropagation()}>
            <input className="field !py-1 !px-2 text-[12px] min-w-0 flex-1" placeholder={__t("Тег (до 24 символов)")} maxLength={24}
              autoFocus value={tagDraft} onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveMemberTag(m); } if (e.key === "Escape") { setTagEditId(null); setTagDraft(""); } }} />
            <button type="button" onClick={() => saveMemberTag(m)} aria-label={__t("Сохранить тег")} title={__t("Сохранить")}
              className="glass-soft rounded-lg p-1.5 text-[var(--acc)] cursor-pointer"><IconCheck size={15} /></button>
            <button type="button" onClick={() => { setTagEditId(null); setTagDraft(""); }} aria-label={__t("Отмена")} title={__t("Отмена")}
              className="glass-soft rounded-lg p-1.5 text-[var(--tx-dim)] cursor-pointer"><IconClose size={15} /></button>
          </span>
        )}
      </>
    );
  };
  const renderMemberControls = (m: { id: string; name: string; role: string; tag?: string | null }, kind: "group" | "channel") => (
    <div className="flex flex-wrap items-center gap-1 mt-1.5">
      {isOwner && m.id !== meId && m.role !== "owner" && (
        <select value={m.role === "owner" ? "member" : m.role} onChange={(e) => changeMemberRole(m, e.target.value as "admin" | "moderator" | "member")}
          aria-label={__t("Роль {0}", { 0: db.displayName(m) })} title={__t("Роль участника")}
          className="glass-soft rounded-lg px-1.5 py-1 text-[11px] font-bold text-[var(--tx-dim)] outline-none cursor-pointer">
          <option value="member">{kind === "channel" ? __t("Подписчик") : __t("Участник")}</option>
          <option value="moderator">{__t("Модератор")}</option>
          <option value="admin">{__t("Админ")}</option>
        </select>
      )}
      {isManager && m.role !== "owner" && m.id !== meId && (
        <button type="button" onClick={() => { setTagEditId(m.id); setTagDraft(String(m.tag || "")); }}
          aria-label={__t("Изменить тег {0}", { 0: db.displayName(m) })} title={__t("Изменить тег")}
          className="text-[11px] font-bold px-2 py-1 rounded-lg glass-soft text-[var(--tx-dim)] hover:text-[var(--acc)] cursor-pointer control-motion inline-flex items-center gap-1">
          <IconEdit size={12} /> {__t("тег")}</button>
      )}
      {canModerateTarget(m) && (
        <>
          <button onClick={() => toggleMuteMember(m)} data-mute-btn={m.id}
            title={mutedMap.has(m.id) ? __t("Снять мьют") : __t("Заглушить (не сможет писать)")}
            className={`text-[11px] font-bold px-2 py-1 rounded-lg cursor-pointer control-motion ${mutedMap.has(m.id) ? "text-[var(--warning)]" : "text-[var(--tx-faint)] hover:text-[var(--acc)]"}`}>
            {mutedMap.has(m.id) ? __t("размьют") : __t("мьют")}
          </button>
          <button onClick={() => banMember(m)} data-ban-btn={m.id}
            title={kind === "channel" ? __t("Заблокировать в канале") : __t("Заблокировать в чате")} aria-label={__t("Заблокировать")}
            className="text-[11px] font-bold px-1.5 py-1 rounded-lg text-[var(--tx-faint)] hover:text-[var(--danger)] cursor-pointer control-motion">{__t("бан")}</button>
          <button onClick={() => { db.removeMember(chatId, m.id); pushToast("info", kind === "channel" ? __t("Подписчик удалён") : __t("Участник удалён"), db.displayName(m)); setStatsReload((v) => v + 1); }}
            aria-label={__t("Удалить")} title={__t("Удалить")} className="text-[var(--tx-faint)] hover:text-[var(--danger)] cursor-pointer p-1"><IconTrash size={16} /></button>
        </>
      )}
    </div>
  );
  const toggleMuteMember = (m: { id: string; name: string }) => {
    if (mutedMap.has(m.id)) {
      db.unmuteChatMember(chatId, m.id);
      pushToast("info", __t("Мьют снят"), db.getContactName(m.id) ?? m.name);
    } else {
      db.muteChatMember(chatId, m.id, 0);
      pushToast("info", __t("Участник заглушён"), db.getContactName(m.id) ?? m.name);
    }
    setStatsReload((v) => v + 1);
  };
  const banMember = (m: { id: string; name: string }) => {
    db.banChatMember(chatId, m.id);
    pushToast("info", __t("Пользователь заблокирован в чате"), db.getContactName(m.id) ?? m.name);
    setStatsReload((v) => v + 1);
  };
  const pickPhoto = async (f: File | undefined) => {
    if (!f || !f.type.startsWith("image/")) { if (f) pushToast("error", __t("Это не изображение")); return; }
    setSavingPhoto(true);
    try {
      const { compressImage } = await import("../lib/utils");
      const b64 = await compressImage(f, 320, 0.8);
      db.updateChatMeta(chatId, { avatar: b64 });
      pushToast("success", __t("Фото обновлено"));
    } catch (e) { pushToast("error", __t("Не удалось обработать фото"), e instanceof Error ? e.message : undefined); }
    finally { setSavingPhoto(false); }
  };
  const pickVideo = async (f: File | undefined) => {
    if (!f) return;
    if (!/^video\/(mp4|webm)$/i.test(f.type)) { pushToast("error", __t("Нужен короткий видеофайл MP4 или WebM")); return; }
    if (f.size > 8 * 1024 * 1024) { pushToast("error", __t("Видеоаватар — до 8 МБ")); return; }
    setSavingVideo(true);
    try {
      const dataUrl = await fileToDataURL(f);
      const id = await net.uploadFile(f.name || "chat-video-avatar.mp4", f.type, dataUrl);
      db.updateChatMeta(chatId, { videoAvatar: id });
      pushToast("success", __t("Видеоаватар обновлён"));
    } catch (e) {
      pushToast("error", __t("Не удалось загрузить видеоаватар"), e instanceof Error ? e.message : undefined);
    } finally { setSavingVideo(false); }
  };
  const statsContent = (
    <motion.div key="stats" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.34 }}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[12px] font-bold text-[var(--tx-dim)]">{`${__t("Статистика")} `}{type === "channel" ? __t("канала") : __t("группы")}</span>
        <button type="button" onClick={() => setStatsReload((v) => v + 1)} className="text-[11.5px] font-bold text-[var(--acc)] cursor-pointer">{__t("Обновить")}</button>
      </div>
      {statsLoading && !stats ? (
        <div className="py-6 flex justify-center"><Spinner size={20} /></div>
      ) : stats ? (
        <div className="grid grid-cols-2 gap-2">
          {([
            [__t("Участники"), stats.members], [__t("+7 дней"), stats.joined7d], [__t("+30 дней"), stats.joined30d], [__t("Посты"), stats.posts],
            [__t("Комментарии"), stats.comments], [__t("Реакции"), stats.reactions], [__t("Истории"), stats.stories], [__t("Эфиры сейчас / всего"), `${stats.liveNow} / ${stats.livesTotal}`],
            [__t("Заглушены"), stats.muted], [__t("Заблокированы"), stats.banned],
          ] as const).map(([label, val]) => (
            <div key={label} className="glass-soft rounded-xl px-3 py-2">
              <div className="text-[11px] font-bold text-[var(--tx-faint)]">{label}</div>
              <div className="text-[16px] font-bold text-[var(--tx)]">{val}</div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[12.5px] text-[var(--tx-faint)] text-center py-6">{__t("Статистика недоступна")}</p>
      )}
    </motion.div>
  );
  return (
    <ModalShell onClose={onClose} width={460}>
      {/* Верхняя панель как в Telegram: заголовок, редактирование, закрытие */}
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="font-display font-bold text-[16px] text-[var(--tx)] flex items-center gap-2">
          {type === "channel" ? <IconMegaphone size={18} /> : <IconUsers size={18} />}
          {type === "channel" ? __t("Информация о канале") : __t("Информация о группе")}
        </div>
        <div className="flex items-center gap-1.5">
          {isManager && (
            <button type="button" onClick={() => setEditOpen((v) => !v)} aria-label={editOpen ? __t("Закрыть редактирование") : __t("Редактировать")} title={__t("Редактировать")}
              className={`rounded-full p-2 control-motion cursor-pointer ${editOpen ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "glass-soft text-[var(--tx)] hover:border-[var(--g-border-hi)]"}`}>
              <IconEdit size={16} />
            </button>
          )}
          <button type="button" onClick={onClose} aria-label={__t("Закрыть")} title={__t("Закрыть")}
            className="glass-soft rounded-full p-2 text-[var(--tx)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
            <IconClose size={17} />
          </button>
        </div>
      </div>

      {/* Шапка: крупный аватар, название, счётчик участников */}
      <div className="flex flex-col items-center text-center pt-2">
        <button type="button" onClick={() => { if (isManager) (editOpen ? photoRef.current?.click() : setEditOpen(true)); }}
          className={`relative shrink-0 group ${isManager ? "cursor-pointer" : "cursor-default"}`} aria-label={isManager ? __t("Сменить фото") : undefined}>
          <Avatar name={meta.title || "?"} avatar={meta.avatar} video={meta.videoAvatar} size={92} />
          {isManager && (
            <span className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full flex items-center justify-center text-[var(--acc-ink)] border-2 border-[var(--bg-1)]" style={{ background: "var(--acc)" }}>
              {savingPhoto ? <Spinner size={15} /> : <IconCamera size={15} sw={2} />}
            </span>
          )}
        </button>
        <input ref={photoRef} type="file" accept="image/*" hidden onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ""; }} />
        <h3 className="font-display font-bold text-[20px] text-[var(--tx)] mt-3 leading-tight [overflow-wrap:anywhere]">{meta.title || __t("Без названия")}</h3>
        <div className="text-[12.5px] text-[var(--tx-faint)] mt-1">
          {type === "channel" ? __t("Канал") : __t("Группа")} · {meta.members.length} {plural(meta.members.length, __t("участник"), __t("участника"), __t("участников"))}
        </div>
        {meta.description && !editOpen && (
          <p className="text-[13px] text-[var(--tx-dim)] mt-2 max-w-[360px] leading-relaxed [overflow-wrap:anywhere]">{meta.description}</p>
        )}
      </div>

      {/* Экшен-плитки как в Telegram */}
      <div className="flex flex-wrap gap-2 mt-4">
        <button type="button" onClick={onClose}
          className="flex-1 min-w-[72px] glass-soft rounded-2xl px-2 py-3 flex flex-col items-center gap-1.5 text-[var(--tx)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
          <IconChats size={20} />
          <span className="text-[11px] font-bold">{__t("Чат")}</span>
        </button>
        <button type="button" onClick={toggleMuteChat}
          className={`flex-1 min-w-[72px] glass-soft rounded-2xl px-2 py-3 flex flex-col items-center gap-1.5 control-motion cursor-pointer hover:border-[var(--g-border-hi)] ${mutedNow ? "text-[var(--tx-faint)]" : "text-[var(--tx)]"}`}>
          {mutedNow ? <IconBellOff size={20} /> : <IconBell size={20} />}
          <span className="text-[11px] font-bold">{mutedNow ? __t("Звук выкл.") : __t("Звук")}</span>
        </button>
        {isManager && (
          <button type="button" onClick={() => setStoryOpen(true)} data-chat-story-btn
            className="flex-1 min-w-[72px] glass-soft rounded-2xl px-2 py-3 flex flex-col items-center gap-1.5 text-[var(--tx)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
            <IconCamera size={20} />
            <span className="text-[11px] font-bold">{__t("История")}</span>
          </button>
        )}
        {db.chatStories(chatId).length > 0 && (
          <button type="button" onClick={() => setChatStoryView(true)}
            className="flex-1 min-w-[72px] glass-soft rounded-2xl px-2 py-3 flex flex-col items-center gap-1.5 text-[var(--acc)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
            <IconChats size={20} />
            <span className="text-[11px] font-bold">{`${__t("Истории ·")} `}{db.chatStories(chatId).length}</span>
          </button>
        )}
        {isManager && onStartLive && net.isServer() && (
          <button type="button" onClick={onStartLive} data-live-start
            className="flex-1 min-w-[72px] glass-soft rounded-2xl px-2 py-3 flex flex-col items-center gap-1.5 text-[var(--tx)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
            <IconVideo size={20} />
            <span className="text-[11px] font-bold">{__t("Эфир")}</span>
          </button>
        )}
        {onLeave && (
          <button type="button" onClick={onLeave}
            className="flex-1 min-w-[72px] glass-soft rounded-2xl px-2 py-3 flex flex-col items-center gap-1.5 text-[var(--danger)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
            <IconLogout size={20} />
            <span className="text-[11px] font-bold">{type === "channel" ? __t("Отписаться") : __t("Покинуть")}</span>
          </button>
        )}
      </div>

      {/* Добавить участников (широкая кнопка как в Telegram) */}
      {type === "group" && isManager && (
        <button type="button" onClick={() => { setCtab("members"); setEditOpen(false); }}
          className="glass-soft w-full rounded-2xl px-4 py-3 mt-2 flex items-center gap-3 text-left hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
          <span className="glass-flat rounded-xl p-2 text-[var(--acc)] shrink-0"><IconUsers size={18} /></span>
          <span className="flex-1 text-[13.5px] font-bold text-[var(--tx)]">{__t("Добавить участников")}</span>
          <IconPlus size={18} />
        </button>
      )}

      {/* Сворачиваемая форма редактирования */}
      <AnimatePresence initial={false}>
        {editOpen && (
          <motion.div key="edit" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.34 }}
            className="glass-soft rounded-2xl p-3 mt-3">
            <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Название")}</label>
            <input className="field mb-3" value={name} onChange={(e) => setName(e.target.value)} maxLength={48} />
            <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Описание")}</label>
            <textarea className="field mb-3 resize-none" rows={2} placeholder={__t("О чём этот чат")} value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={200} />
            <input ref={videoRef} type="file" accept="video/mp4,video/webm" hidden aria-label={__t("Видеоаватар чата")}
              onChange={(e) => { void pickVideo(e.target.files?.[0]); e.target.value = ""; }} />
            <div className="flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 mb-3 bg-[var(--g-hover)]">
              <span className="text-[var(--acc)] shrink-0"><IconVideo size={17} /></span>
              <span className="min-w-[110px] flex-1 text-[12.5px] font-bold text-[var(--tx)]">
                {__t("Видеоаватар")}<span className="block text-[11px] font-medium text-[var(--tx-faint)]">{__t("MP4/WebM до 8 МБ · вместо фото")}</span>
              </span>
              <GlassButton variant="soft" size="sm" disabled={savingVideo} onClick={() => videoRef.current?.click()}>
                {savingVideo ? <Spinner size={14} /> : (meta.videoAvatar ? __t("Заменить") : __t("Загрузить"))}
              </GlassButton>
              {meta.videoAvatar && (
                <GlassButton variant="ghost" size="sm" onClick={() => { db.updateChatMeta(chatId, { videoAvatar: null }); pushToast("info", __t("Видеоаватар убран")); }}>{__t("Убрать")}</GlassButton>
              )}
            </div>
            <GlassButton variant="primary" size="md" className="w-full" onClick={saveInfo} disabled={name.trim().length < 2}>
              <IconCheck size={16} /> {__t("Сохранить название и описание")}</GlassButton>
          </motion.div>
        )}
      </AnimatePresence>

      {type === "group" ? (
        <>
          {/* Вкладки управления группой — пилюли как в Telegram */}
          <div className="glass-soft rounded-full p-1.5 flex gap-1.5 overflow-x-auto scroll-slim my-3">
            {([["members", __t("Участники · {0}", { 0: meta.members.length })], ["media", __t("Медиа · {0}", { 0: media.length })]] as const).map(([t, label]) => (
              <button key={t} onClick={() => setCtab(t)}
                className={`shrink-0 rounded-full px-3.5 py-2 text-[12px] font-bold control-motion cursor-pointer ${ctab === t ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                <span className="relative z-10">{label}</span>
              </button>
            ))}
            {isManager && (
              <>
                <button onClick={() => setCtab("invite")}
                  className={`shrink-0 rounded-full px-3.5 py-2 text-[12px] font-bold control-motion cursor-pointer ${ctab === "invite" ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                  <span className="relative z-10">{__t("Приглашение")}</span>
                </button>
                <button onClick={() => setCtab("stats")} data-group-stats-tab
                  className={`shrink-0 rounded-full px-3.5 py-2 text-[12px] font-bold control-motion cursor-pointer ${ctab === "stats" ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                  <span className="relative z-10">{__t("Статистика")}</span>
                </button>
              </>
            )}
          </div>

          <AnimatePresence initial={false}>
            {ctab === "members" && (
              <motion.div key="members" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
                <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{`${__t("Участники ·")} `}{meta.members.length}</label>
                <div className="space-y-1 mb-4 max-h-[220px] overflow-y-auto scroll-slim">
                  {meta.members.map((m) => (
                    <div key={m.id} className="rounded-xl px-3 py-2 glass-soft">
                      <div className="flex items-center gap-3">
                        <button type="button" onClick={() => { if (m.id !== meId) openUserProfile(m.id); }} aria-label={__t("Профиль {0}", { 0: db.displayName(m) })} className="shrink-0 cursor-pointer">
                          <Avatar name={m.name} avatar={m.avatar} video={m.video_avatar} size={36} />
                        </button>
                        <span className="flex-1 min-w-0">
                          {renderMemberTag(m)}
                        </span>
                      </div>
                      {renderMemberControls(m, "group")}
                    </div>
                  ))}
                </div>
                {isManager && bans.length > 0 && (
                  <div className="mb-4">
                    <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{`${__t("Заблокированные ·")} `}{bans.length}</label>
                    <div className="space-y-1 max-h-[140px] overflow-y-auto scroll-slim">
                      {bans.map((b) => {
                        const u = db.getUser(b.user_id);
                        const nm = u ? db.displayName(u) : b.user_id;
                        return (
                          <div key={b.user_id} className="flex items-center gap-2.5 rounded-xl px-3 py-2 glass-soft">
                            <Avatar name={nm} avatar={u?.avatar ?? null} size={30} />
                            <span className="flex-1 min-w-0 text-[13px] font-bold text-[var(--tx)] truncate">{nm}</span>
                            <button onClick={() => { db.unbanChatMember(chatId, b.user_id); pushToast("success", __t("Пользователь разблокирован"), nm); setStatsReload((v) => v + 1); }}
                              className="text-[11.5px] font-bold text-[var(--acc)] cursor-pointer">{__t("Разблокировать")}</button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {isManager && (
                  <>
                    <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Добавить")}</label>
                    <input className="field mb-2" placeholder={__t("Имя или логин")} value={query} onChange={(e) => setQuery(e.target.value)} />
                    <div className="space-y-1 max-h-[160px] overflow-y-auto scroll-slim">
                      {candidates.map((u) => {
                        const nm = db.getContactName(u.id) ?? u.name;
                        return (
                        <button key={u.id} onClick={() => { db.addMembers(chatId, [u.id]); pushToast("success", __t("Участник добавлен"), nm); }}
                          className="w-full flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-[var(--g-hover)] control-motion text-left cursor-pointer">
                          <Avatar name={nm} avatar={u.avatar} video={u.video_avatar} size={36} />
                          <span className="font-bold text-[13.5px] text-[var(--tx)] truncate flex-1 min-w-0">{nm}</span>
                          <span className="text-[11.5px] font-bold text-[var(--acc)]">{__t("добавить")}</span>
                        </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </motion.div>
            )}

            {ctab === "stats" && isManager && statsContent}

            {ctab === "media" && (
              <motion.div key="gmedia" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.34 }}>
                <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{`${__t("Медиа группы ·")} `}{media.length}</label>
                <MediaGrid items={media} onOpen={(p) => setLightboxSrc(p)}
                  emptyText={<>{__t("В группе пока нет фото, видео и файлов.")}<br />{__t("Отправьте первое вложение — оно появится здесь.")}</>} />
              </motion.div>
            )}

            {ctab === "invite" && (
              <motion.div key="invite" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.34 }}>
                <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">
                  {meta.privacy === "public" ? __t("Ссылка на группу") : __t("Ссылка-приглашение")}
                </label>
                {meta.privacy === "public" ? (
                  <>
                    <div className="flex gap-2 mb-1.5">
                      <div className="field flex items-center gap-1 !py-2.5">
                        <span className="text-[var(--tx-faint)] font-bold text-[13px] shrink-0">/group/</span>
                        <input className="bg-transparent outline-none w-full text-[14px] text-[var(--tx)]" value={link}
                          onChange={(e) => void checkLink(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} maxLength={24} placeholder={__t("моя_группа")} />
                      </div>
                      <GlassButton variant="soft" size="md" onClick={saveLink}
                        disabled={linkState === "busy" || linkState === "invalid" || linkState === "checking" || link === meta.inviteLink}>
                        <IconCheck size={16} />
                      </GlassButton>
                    </div>
                    <div className="text-[11.5px] font-semibold mb-3 min-h-[16px]">
                      {linkState === "checking" && <span className="text-[var(--tx-faint)]">{__t("Проверяем…")}</span>}
                      {linkState === "free" && <span className="text-[var(--success)]">{__t("Ссылка свободна ✓")}</span>}
                      {linkState === "busy" && <span className="text-[var(--danger)]">{__t("Ссылка уже занята")}</span>}
                      {linkState === "invalid" && <span className="text-[var(--danger)]">{__t("4–24 символа: латиница, цифры, «_»")}</span>}
                      {linkState === "idle" && link === meta.inviteLink && <span className="text-[var(--tx-faint)]">{__t("Так вас найдут: /group/")}{meta.inviteLink}</span>}
                    </div>
                  </>
                ) : meta.inviteLink ? (
                  <div className="flex items-center gap-2 mb-2">
                    <div className="field flex-1 !py-2.5 text-[14px] text-[var(--acc)] font-bold truncate select-all">/+{meta.inviteLink}</div>
                    <button onClick={regenLink} title={__t("Создать новую ссылку")} aria-label={__t("Новая ссылка")}
                      className="glass-soft rounded-xl p-2.5 text-[var(--tx-dim)] hover:text-[var(--acc)] control-motion cursor-pointer"><IconForward size={17} /></button>
                  </div>
                ) : (
                  <GlassButton variant="primary" size="md" className="w-full mb-2" onClick={regenLink}>
                    <IconForward size={16} /> {__t("Создать ссылку-приглашение")}</GlassButton>
                )}
                {meta.inviteLink && (
                  <div className="flex gap-2 mb-2">
                    <GlassButton variant="soft" size="md" className="flex-1" onClick={copyLink}>
                      <IconCopy size={16} /> {__t("Скопировать")}</GlassButton>
                    <GlassButton variant="primary" size="md" className="flex-1" onClick={shareLink}>
                      <IconForward size={16} /> {__t("Поделиться")}</GlassButton>
                  </div>
                )}
                <p className="text-[12px] text-[var(--tx-faint)] leading-relaxed">
                  {meta.privacy === "public"
                    ? __t("Публичная группа: видна в глобальном поиске, вступить можно по ссылке /group/… или из поиска. Ссылку можно изменить.")
                    : __t("Группа приватная: вступить можно только по этой ссылке. При открытии ссылки появится приглашение.")}
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      ) : (
        <>
          {/* Вкладки управления каналом */}
          <div className="glass-soft rounded-full p-1.5 flex gap-1.5 overflow-x-auto scroll-slim my-3">
            {([["info", __t("Инфо")], ["subs", __t("Подписчики · {0}", { 0: meta.members.length })], ["media", __t("Медиа · {0}", { 0: media.length })]] as const).map(([t, label]) => (
              <button key={t} onClick={() => setCtab(t)}
                className={`shrink-0 rounded-full px-3.5 py-2 text-[12px] font-bold control-motion cursor-pointer ${ctab === t ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                <span className="relative z-10">{label}</span>
              </button>
            ))}
            {isManager && (
              <button onClick={() => setCtab("stats")} data-channel-stats-tab
                className={`shrink-0 rounded-full px-3.5 py-2 text-[12px] font-bold control-motion cursor-pointer ${ctab === "stats" ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                <span className="relative z-10">{__t("Статистика")}</span>
              </button>
            )}
          </div>

          <AnimatePresence initial={false}>
            {ctab === "info" && (
              <motion.div key="info" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
                {/* Приватность */}
                <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Тип канала")}</label>
                {isManager ? (
                  <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-2 gap-1.5 mb-3">
                    {([["public", __t("Публичный")], ["private", __t("Частный")]] as const).map(([v, label]) => (
                      <button key={v} onClick={() => {
                        db.updateChatMeta(chatId, { privacy: v });
                        /* Меняем маршрут вместе с приватностью: публичный /channel/<slug>, частный /+<slug>. */
                        const next = router.chatInvitePath("channel", v, meta.inviteLink);
                        if (next) { try { router.navigate(next, true); } catch { /* noop */ } }
                        pushToast("info", v === "public" ? __t("Канал стал публичным") : __t("Канал стал частным"), v === "public" ? __t("Виден в каталоге каналов") : __t("Вход только по ссылке-приглашению"));
                      }}
                        className={`rounded-[var(--radius-control)] py-2 text-[12.5px] font-bold control-motion cursor-pointer ${meta.privacy === v ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                        <span className="relative z-10">{label}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="glass-soft rounded-2xl px-3.5 py-2.5 mb-3 text-[13px] font-bold text-[var(--tx)]">
                    {meta.privacy === "public" ? __t("Публичный канал") : __t("Частный канал")}
                  </div>
                )}
                {isManager && (
                  <p className="text-[12px] text-[var(--tx-faint)] leading-relaxed mb-4">
                    {meta.privacy === "public"
                      ? __t("Публичный канал виден в каталоге, на него можно подписаться без приглашения. Ссылку можно задать свою.")
                      : __t("Частный канал не виден в каталоге — подписаться можно только по ссылке-приглашению.")}
                  </p>
                )}

                {/* Ссылка */}
                <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">
                  {meta.privacy === "public" ? __t("Ссылка на канал") : __t("Ссылка-приглашение")}
                </label>
                {!isManager ? (
                  <div className="field !py-2.5 text-[14px] text-[var(--acc)] font-bold truncate select-all mb-3">
                    {publicOrigin + groupLinkPath(meta)}
                  </div>
                ) : meta.privacy === "public" ? (
                  <>
                    <div className="flex gap-2 mb-1.5">
                      <div className="field flex items-center gap-1 !py-2.5">
                        <span className="text-[var(--tx-faint)] font-bold text-[13px] shrink-0">/channel/</span>
                        <input className="bg-transparent outline-none w-full text-[14px] text-[var(--tx)]" value={link}
                          onChange={(e) => void checkLink(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} maxLength={24} placeholder={__t("мой_канал")} />
                      </div>
                      <GlassButton variant="soft" size="md" onClick={saveLink}
                        disabled={linkState === "busy" || linkState === "invalid" || linkState === "checking" || link === meta.inviteLink}>
                        <IconCheck size={16} />
                      </GlassButton>
                    </div>
                    <div className="text-[11.5px] font-semibold mb-3 min-h-[16px]">
                      {linkState === "checking" && <span className="text-[var(--tx-faint)]">{__t("Проверяем…")}</span>}
                      {linkState === "free" && <span className="text-[var(--success)]">{__t("Ссылка свободна ✓")}</span>}
                      {linkState === "busy" && <span className="text-[var(--danger)]">{__t("Ссылка уже занята")}</span>}
                      {linkState === "invalid" && <span className="text-[var(--danger)]">{__t("4–24 символа: латиница, цифры, «_»")}</span>}
                      {linkState === "idle" && link === meta.inviteLink && <span className="text-[var(--tx-faint)]">{__t("Так вас найдут: /channel/")}{meta.inviteLink}</span>}
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-2 mb-3">
                    <div className="field flex-1 !py-2.5 text-[14px] text-[var(--acc)] font-bold truncate select-all">/+{meta.inviteLink}</div>
                    <button onClick={regenLink} title={__t("Создать новую ссылку")} aria-label={__t("Новая ссылка")}
                      className="glass-soft rounded-xl p-2.5 text-[var(--tx-dim)] hover:text-[var(--acc)] control-motion cursor-pointer"><IconForward size={17} /></button>
                  </div>
                )}
                <div className="flex gap-2 mb-2">
                  <GlassButton variant="soft" size="md" className="flex-1" onClick={copyLink}>
                    <IconCopy size={16} /> {__t("Скопировать")}</GlassButton>
                  <GlassButton variant="primary" size="md" className="flex-1" onClick={shareLink}>
                    <IconForward size={16} /> {__t("Поделиться")}</GlassButton>
                </div>
                <p className="text-[12px] text-[var(--tx-faint)] leading-relaxed">
                  {__t("Отправьте ссылку людям — при открытии мессенджера по ней предложится подписаться.")}</p>
              </motion.div>
            )}

            {ctab === "subs" && (
              <motion.div key="subs" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.34 }}>
                <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{`${__t("Подписчики ·")} `}{meta.members.length}</label>
                <div className="space-y-1 mb-4 max-h-[240px] overflow-y-auto scroll-slim">
                  {meta.members.map((m) => (
                    <div key={m.id} className="rounded-xl px-3 py-2 glass-soft">
                      <div className="flex items-center gap-3">
                        <button type="button" onClick={() => { if (m.id !== meId) openUserProfile(m.id); }} aria-label={__t("Профиль {0}", { 0: db.displayName(m) })} className="shrink-0 cursor-pointer">
                          <Avatar name={db.displayName(m)} avatar={m.avatar} video={m.video_avatar} size={36} />
                        </button>
                        <span className="flex-1 min-w-0">
                          {renderMemberTag(m)}
                        </span>
                      </div>
                      {renderMemberControls(m, "channel")}
                    </div>
                  ))}
                </div>
                {isManager && bans.length > 0 && (
                  <div className="mb-4">
                    <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{`${__t("Заблокированные ·")} `}{bans.length}</label>
                    <div className="space-y-1 max-h-[140px] overflow-y-auto scroll-slim">
                      {bans.map((b) => {
                        const u = db.getUser(b.user_id);
                        const nm = u ? db.displayName(u) : b.user_id;
                        return (
                          <div key={b.user_id} className="flex items-center gap-2.5 rounded-xl px-3 py-2 glass-soft">
                            <Avatar name={nm} avatar={u?.avatar ?? null} size={30} />
                            <span className="flex-1 min-w-0 text-[13px] font-bold text-[var(--tx)] truncate">{nm}</span>
                            <button onClick={() => { db.unbanChatMember(chatId, b.user_id); pushToast("success", __t("Пользователь разблокирован"), nm); setStatsReload((v) => v + 1); }}
                              className="text-[11.5px] font-bold text-[var(--acc)] cursor-pointer">{__t("Разблокировать")}</button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {isManager && (
                  <>
                    <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Добавить подписчика")}</label>
                    <input className="field mb-2" placeholder={__t("Имя или логин")} value={query} onChange={(e) => setQuery(e.target.value)} />
                    <div className="space-y-1 max-h-[140px] overflow-y-auto scroll-slim">
                      {candidates.map((u) => {
                        const nm = db.getContactName(u.id) ?? u.name;
                        return (
                        <button key={u.id} onClick={() => { db.addMembers(chatId, [u.id]); pushToast("success", __t("Подписчик добавлен"), nm); }}
                          className="w-full flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-[var(--g-hover)] control-motion text-left cursor-pointer">
                          <Avatar name={nm} avatar={u.avatar} video={u.video_avatar} size={36} />
                          <span className="font-bold text-[13.5px] text-[var(--tx)] truncate flex-1 min-w-0">{nm}</span>
                          <span className="text-[11.5px] font-bold text-[var(--acc)]">{__t("добавить")}</span>
                        </button>
                        );
                      })}
                      {query.trim() && candidates.length === 0 && (
                        <p className="text-[12px] text-[var(--tx-faint)] text-center py-3">{__t("Никого не нашли")}</p>
                      )}
                    </div>
                  </>
                )}
              </motion.div>
            )}

            {ctab === "stats" && isManager && statsContent}

            {ctab === "media" && (
              <motion.div key="media" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.34 }}>
                <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{`${__t("Медиа канала ·")} `}{media.length}</label>
                <MediaGrid items={media} onOpen={(p) => setLightboxSrc(p)}
                  emptyText={<>{__t("В канале пока нет фото, видео и файлов.")}<br />{__t("Опубликуйте первый пост с вложением — оно появится здесь.")}</>} />
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}

      {/* лайтбокс медиа поверх модалки */}
      {lightboxSrc && lightboxSrc.kind === "image" && (
        <PhotoLightbox src={lightboxSrc.src} alt={lightboxSrc.name ?? ""} onClose={() => setLightboxSrc(null)} />
      )}
      <AnimatePresence>
        {lightboxSrc && lightboxSrc.kind !== "image" && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="fixed inset-0 z-[80] flex items-center justify-center p-6 cursor-zoom-out"
            style={MODAL_BACKDROP} onClick={() => setLightboxSrc(null)}>
            {lightboxSrc.kind === "video" ? (
              <video src={lightboxSrc.src} controls autoPlay playsInline onClick={(e) => e.stopPropagation()} className="max-w-full max-h-[80dvh] rounded-2xl" />
            ) : (
              <div className="glass-panel rounded-[var(--radius-panel)] p-6 max-w-[min(420px,90vw)] text-center" onClick={(e) => e.stopPropagation()}>
                <div className="font-display font-bold text-[15px] text-[var(--tx)] truncate mb-1">{lightboxSrc.name || t("Файл")}</div>
                <div className="text-[12.5px] text-[var(--tx-dim)] mb-4">{t("Файл можно скачать")}</div>
                <button type="button" onClick={() => {
                  void saveFileToDevice({ url: lightboxSrc.src, fileName: lightboxSrc.name ?? "file" })
                    .then((r) => { if (!r.cancelled) pushToast("success", t("Скачивание началось"), r.name || lightboxSrc.name || "file"); })
                    .catch((e) => pushToast("error", t("Не удалось скачать файл"), e instanceof Error ? e.message : undefined));
                }}
                  className="glass-soft rounded-xl px-4 py-2 text-[13px] font-bold text-[var(--acc)] cursor-pointer">{t("Скачать")}</button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* «Поделиться» — выбор чата, куда отправить ссылку-приглашение */}
      <AnimatePresence>
        {shareOpen && <ShareChatPicker meId={meId} excludeChatId={chatId} onClose={() => setShareOpen(false)} onPick={sendLinkToChat} />}
      </AnimatePresence>
      {storyOpen && <StoryPublisher chatId={chatId} chatTitle={meta.title || (type === "channel" ? __t("Канал") : __t("Группа"))} onClose={() => setStoryOpen(false)} />}
      {chatStoryView && <StoryViewer userId={meId} chatId={chatId} onClose={() => setChatStoryView(false)} />}
    </ModalShell>
  );
}

/* ================= ПОДЕЛИТЬСЯ ССЫЛКОЙ — ВЫБОР ЧАТА ================= */
function ShareChatPicker({ meId, excludeChatId, onClose, onPick }: {
  meId: string; excludeChatId: string; onClose: () => void; onPick: (chatId: string) => void;
}) {
  const { tick } = useApp();
  const [q, setQ] = useState("");
  const chats = useMemo(() => db.listChats(meId).filter((c) => c.id !== excludeChatId), [meId, excludeChatId, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const ql = q.trim().toLowerCase();
  const filtered = ql
    ? chats.filter((c) => {
        const name = c.type === "direct" && !c.other ? __t("Избранное") : c.type === "direct" ? (c.other ? db.displayName(c.other) : "") : c.title;
        return name.toLowerCase().includes(ql);
      })
    : chats;
  return (
    <ModalShell onClose={onClose} width={400}>
      <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-4 flex items-center gap-2">
        <IconForward size={19} /> {__t("Поделиться в чате")}</div>
      <p className="text-[12.5px] text-[var(--tx-dim)] mb-3 leading-relaxed">
        {__t("Выберите чат — приглашение отправится туда сообщением. Получатель сможет перейти по ссылке, не покидая вкладку.")}</p>
      <input className="field mb-3" placeholder={__t("Поиск чата")} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="space-y-1 max-h-[280px] overflow-y-auto scroll-slim">
        {filtered.length === 0 && (
          <div className="text-center py-8 text-[13px] text-[var(--tx-faint)]">
            {chats.length === 0 ? __t("У вас пока нет чатов") : __t("Ничего не найдено")}
          </div>
        )}
        {filtered.map((c) => {
          const isSaved = c.type === "direct" && !c.other;
          const name = isSaved ? __t("Избранное") : c.type === "direct" ? (c.other ? db.displayName(c.other) : __t("Диалог")) : c.title;
          return (
            <button key={c.id} onClick={() => onPick(c.id)}
              className="w-full flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-[var(--g-hover)] control-motion text-left cursor-pointer">
              {isSaved ? (
                <span className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--acc-ink)] shrink-0" style={{ background: "var(--acc)" }}>
                  <IconCheck size={18} />
                </span>
              ) : (
                <Avatar name={name} avatar={c.type === "direct" ? c.other?.avatar : c.avatar} video={c.type === "direct" ? c.other?.video_avatar : c.videoAvatar} size={36} />
              )}
              <span className="flex-1 min-w-0">
                <span className="block font-bold text-[13.5px] text-[var(--tx)] truncate">{name}</span>
                <span className="block text-[11.5px] text-[var(--tx-faint)]">
                  {c.type === "channel" ? __t("канал") : c.type === "group" ? __t("группа") : __t("личный чат")}
                </span>
              </span>
              <span className="text-[11.5px] font-bold text-[var(--acc)]">{__t("отправить")}</span>
            </button>
          );
        })}
      </div>
    </ModalShell>
  );
}

/* ================= СЕТКА МЕДИА (группы / каналы / профили) ================= */
function MediaGrid({ items, onOpen, emptyText }: {
  items: db.MessageRow[]; onOpen: (payload: { src: string; kind: string; name: string | null }) => void; emptyText: React.ReactNode;
}) {
  if (items.length === 0) {
    return <p className="text-[12.5px] text-[var(--tx-faint)] text-center py-8 leading-relaxed">{emptyText}</p>;
  }
  return (
    <div className="grid grid-cols-3 gap-1.5 max-h-[300px] overflow-y-auto scroll-slim">
      {items.map((m) => (
        <button type="button" key={m.id}
          onClick={() => { void (async () => { const s = db.attachmentUrl(m) || (await db.getAttachmentUrl(m)) || ""; if (s) { globalPlayer.pause(); onOpen({ src: s, kind: m.kind, name: m.file_name }); } })(); }}
          className="relative aspect-square rounded-xl overflow-hidden border border-[var(--g-border)] cursor-pointer group">
          {m.kind === "video" ? (
            <>
              {(() => { const raw = db.parseExtra(m).poster; return typeof raw === "string" && /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(raw) ? <img src={raw} alt="" loading="lazy" className="w-full h-full object-cover" /> : <div className="w-full h-full bg-[var(--bg-1)]" />; })()}
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="w-8 h-8 rounded-full flex items-center justify-center text-white" style={{ background: "rgba(4,10,19,0.55)", border: "1px solid rgba(255,255,255,0.3)" }}>
                  <IconVideo size={15} />
                </span>
              </span>
            </>
          ) : m.kind === "file" ? (
            <span className="w-full h-full flex flex-col items-center justify-center gap-1 glass-soft text-[var(--acc)]">
              <IconDownload size={20} />
              <span className="text-[10px] font-bold text-[var(--tx-dim)] px-1 truncate max-w-full">{m.file_name}</span>
            </span>
          ) : (
            <img src={db.attachmentUrl(m) ?? ""} alt={m.text || __t("Фото")} loading="lazy" className="w-full h-full object-cover" />
          )}
        </button>
      ))}
    </div>
  );
}

/* ================= ОПРОС ================= */
function PollModal({ onClose, onSend, allowAnonymous = false }: {
  onClose: () => void;
  allowAnonymous?: boolean;
  onSend: (q: string, options: string[], pollOpts: { multiple: boolean; anonymous: boolean; allowAddOptions: boolean }) => void;
}) {
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState<string[]>(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [allowAddOptions, setAllowAddOptions] = useState(true);
  const filledOpts = opts.map((o) => o.trim()).filter(Boolean);
  const valid = q.trim().length >= 2 && filledOpts.length >= 2 && new Set(filledOpts.map((o) => o.toLowerCase())).size === filledOpts.length;
  const toggleRow = (active: boolean, onClick: () => void, label: string, hint: string, dataAttr: string) => (
    <button type="button" role="checkbox" aria-checked={active} data-poll-option={dataAttr}
      onClick={onClick}
      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 glass-soft hover:border-[var(--g-border-hi)] control-motion text-left cursor-pointer">
      <span className={`w-[18px] h-[18px] rounded-md flex items-center justify-center shrink-0 ${active ? "text-[var(--acc-ink)]" : "glass-flat text-transparent"}`}
        style={active ? { background: "var(--acc)" } : undefined}><IconCheck size={12} /></span>
      <span className="min-w-0">
        <span className="block text-[12.5px] font-bold text-[var(--tx)]">{label}</span>
        <span className="block text-[11px] text-[var(--tx-faint)]">{hint}</span>
      </span>
    </button>
  );
  return (
    <ModalShell onClose={onClose} width={420}>
      <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-4 flex items-center gap-2"><IconPoll size={19} /> {__t("Новый опрос")}</div>
      <input className="field mb-3" placeholder={__t("Вопрос")} value={q} onChange={(e) => setQ(e.target.value)} maxLength={120} autoFocus />
      {opts.map((o, i) => (
        <div key={i} className="flex gap-2 mb-2">
          <input className="field" placeholder={__t("Вариант {0}", { 0: i + 1 })} value={o} maxLength={60}
            onChange={(e) => setOpts((arr) => arr.map((x, j) => (j === i ? e.target.value : x)))} />
          {opts.length > 2 && (
            <button onClick={() => setOpts((arr) => arr.filter((_, j) => j !== i))} aria-label={__t("Убрать")}
              className="text-[var(--tx-faint)] hover:text-[var(--danger)] px-1 cursor-pointer"><IconClose size={17} /></button>
          )}
        </div>
      ))}
      {opts.length < 20 && (
        <button onClick={() => setOpts((arr) => [...arr, ""])} className="text-[13px] font-bold text-[var(--acc)] cursor-pointer mb-3">
          {__t("+ Добавить вариант")}</button>
      )}
      <div className="space-y-1.5 mb-4">
        {toggleRow(multiple, () => setMultiple((v) => !v), __t("Несколько вариантов"), __t("Можно выбрать несколько ответов"), "multiple")}
        {allowAnonymous && toggleRow(anonymous, () => setAnonymous((v) => !v), __t("Анонимный опрос"), __t("Другие не увидят, кто как голосовал"), "anonymous")}
        {toggleRow(allowAddOptions, () => setAllowAddOptions((v) => !v), __t("Разрешить добавлять варианты"), __t("Участники смогут дополнить опрос своими ответами"), "allow-add")}
      </div>
      <GlassButton variant="primary" size="lg" className="w-full mt-2" disabled={!valid}
        onClick={() => onSend(q.trim(), opts.map((o) => o.trim()).filter(Boolean), { multiple, anonymous, allowAddOptions })}>
        <IconPoll size={17} /> {__t("Создать опрос")}</GlassButton>
    </ModalShell>
  );
}

/* ================= ОТЛОЖИТЬ ================= */
function ScheduleModal({ text, onClose, onSchedule }: { text: string; onClose: () => void; onSchedule: (ts: number) => void }) {
  /* datetime-local ожидает локальное время; toISOString давал UTC и сдвигал время. */
  const toLocalInput = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const [custom, setCustom] = useState(() => {
    const d = new Date(Date.now() + 3600000);
    d.setMinutes(0, 0, 0);
    return toLocalInput(d);
  });
  const presets = [
    { label: __t("Через час"), ts: Date.now() + 3600000 },
    { label: __t("Вечером в 20:00"), ts: (() => { const d = new Date(); d.setHours(20, 0, 0, 0); if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1); return d.getTime(); })() },
    { label: __t("Завтра в 9:00"), ts: (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); })() },
  ];
  return (
    <ModalShell onClose={onClose} width={380}>
      <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-1">{__t("Отложить сообщение")}</div>
      <p className="text-[13px] text-[var(--tx-dim)] mb-4 truncate">«{text}»</p>
      <div className="space-y-1.5 mb-4">
        {presets.map((p) => (
          <button key={p.label} onClick={() => onSchedule(p.ts)}
            className="w-full glass-soft rounded-xl px-4 py-3 text-left font-bold text-[14px] text-[var(--tx)] hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
            {p.label}
          </button>
        ))}
      </div>
      <label className="block text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Своё время")}</label>
      <input type="datetime-local" className="field mb-4" value={custom} onChange={(e) => setCustom(e.target.value)} />
      <GlassButton variant="primary" size="lg" className="w-full" disabled={!custom || new Date(custom).getTime() <= Date.now()}
        onClick={() => onSchedule(new Date(custom).getTime())}>
        {__t("Запланировать")}</GlassButton>
    </ModalShell>
  );
}

/* ================= ПОДРОБНЕЕ О СООБЩЕНИИ ================= */
function InfoModal({ m, meId, members, onClose }: { m: db.MessageRow; meId: string; members: Map<string, db.UserRow>; onClose: () => void }) {
  const reads = useMemo(() => db.readDetails(m.id, meId), [m]); // eslint-disable-line react-hooks/exhaustive-deps
  const reactions = useMemo(() => db.reactionsForChat(m.chat_id).filter((r) => r.message_id === m.id), [m]); // eslint-disable-line react-hooks/exhaustive-deps
  const kindLabel = m.kind === "text" ? __t("Текст") : m.kind === "image" ? __t("Фотография") : m.kind === "file" ? __t("Файл") : m.kind === "voice" ? __t("Голосовое") : m.kind === "video" ? __t("Видеосообщение") : m.kind === "poll" ? __t("Опрос") : m.kind === "sticker" ? __t("Стикер") : m.kind === "audio" ? __t("Аудио") : __t("Сообщение");
  return (
    <ModalShell onClose={onClose} width={380}>
      <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-4 flex items-center gap-2"><IconInfo size={19} /> {__t("О сообщении")}</div>
      <div className="glass-soft rounded-2xl p-3.5 mb-3 text-[13.5px] text-[var(--tx)] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] max-h-[180px] overflow-y-auto scroll-slim">
        {m.text || `[${kindLabel}]`}
      </div>
      <div className="space-y-1.5 text-[13px] text-[var(--tx-dim)] mb-3">
        <div className="flex justify-between"><span>{__t("Тип")}</span><span className="font-bold text-[var(--tx)]">{kindLabel}</span></div>
        <div className="flex justify-between"><span>{__t("Отправлено")}</span><span className="font-bold text-[var(--tx)]">{formatDayLabel(m.created_at)}, {formatTime(m.created_at)}</span></div>
        {m.edited === 1 && <div className="flex justify-between"><span>{__t("Изменено")}</span><span className="font-bold text-[var(--acc)]">{__t("да")}</span></div>}
      </div>
      {m.sender_id === meId && (
        <>
          <div className="text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{`${__t("Прочли ·")} `}{reads.length}</div>
          {reads.length === 0 ? (
            <p className="text-[12.5px] text-[var(--tx-faint)] mb-3">{__t("Пока никто не прочитал")}</p>
          ) : (
            <div className="space-y-1 mb-3 max-h-[160px] overflow-y-auto scroll-slim">
              {reads.map((r) => (
                <div key={r.user_id} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5">
                  <Avatar name={db.getContactName(r.user_id) ?? r.name} avatar={r.avatar} size={30} />
                  <span className="flex-1 min-w-0 font-bold text-[13px] text-[var(--tx)] truncate">{db.getContactName(r.user_id) ?? r.name}</span>
                  <span className="text-[11px] text-[var(--tx-faint)]">{formatTime(r.read_at)}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {reactions.length > 0 && (
        <>
          <div className="text-[12px] font-bold text-[var(--tx-dim)] mb-1.5">{__t("Реакции")}</div>
          <div className="space-y-1">
            {reactions.map((r) => (
              <div key={r.user_id + r.emoji} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5">
                <Avatar name={(() => { const mm = members.get(r.user_id); return mm ? db.displayName(mm) : "?"; })()} avatar={members.get(r.user_id)?.avatar} size={30} />
                <span className="flex-1 min-w-0 font-bold text-[13px] text-[var(--tx)] truncate">{(() => { const mm = members.get(r.user_id); return mm ? db.displayName(mm) : "…"; })()}</span>
                <span className="text-[16px]">{r.emoji}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </ModalShell>
  );
}

/* Настройка «Автоскачивание медиа»: «mobile» (Всегда) — всегда; «never» (Никогда) —
   только по касанию; «wifi» — автоматически, кроме заведомо дорогих соединений
   (мобильная сеть/слабый 2G-3G/режим экономии трафика по данным браузера). */
function isMediaAutoLoadAllowed(mode: string | undefined): boolean {
  if (mode === "mobile") return true;
  if (mode === "never") return false;
  try {
    const conn = (navigator as unknown as { connection?: { saveData?: boolean; type?: string; effectiveType?: string } }).connection;
    if (!conn) return true;
    if (conn.saveData) return false;
    if (conn.type === "cellular") return false;
    if (conn.effectiveType && ["slow-2g", "2g", "3g"].includes(conn.effectiveType)) return false;
  } catch { /* нет данных о соединении — разрешаем */ }
  return true;
}

export default function ChatView({ chatId, threadPostId, onCloseThread }: { chatId: string; threadPostId?: string | null; onCloseThread?: () => void }) {
  const { user, tick, closeChat } = useApp();
  void tick;
  const pendingOtherId = db.pendingDirectOtherId(chatId);
  const existingForPending = pendingOtherId && user ? db.findDirectChatId(user.id, pendingOtherId) : null;
  const effectiveChatId = existingForPending ?? chatId;
  const stillPending = !!pendingOtherId && !existingForPending;
  const meta = user
    ? (db.getChatMeta(effectiveChatId, user.id) ?? (stillPending ? db.getPendingDirectMeta(chatId, user.id) : null))
    : null;
  const hadMetaRef = useRef(false);
  const [slowMissing, setSlowMissing] = useState(false);
  useEffect(() => {
    if (meta) { hadMetaRef.current = true; return; }
    /* Чат исчез (отклонённый chat.upsert / удалён админом) — уходим из пустого экрана. */
    if (user && hadMetaRef.current) closeChat();
  }, [user, meta, closeChat]);
  /* Прямое открытие чужого/удалённого чата: показываем внятную заглушку,
     а не пустой экран (снапшот может грузиться, поэтому даём ему время). */
  useEffect(() => {
    if (meta || !user) { setSlowMissing(false); return; }
    const t = window.setTimeout(() => { if (!db.getChatMeta(chatId, user.id)) setSlowMissing(true); }, 2500);
    return () => window.clearTimeout(t);
  }, [meta, user, chatId, tick]);
  /* Внешний гейт: не монтируем Inner, пока чата нет в снапшоте (иначе смена
     null→meta меняла число хуков и роняла ErrorBoundary). */
  if (!user) return null;
  if (!meta) {
    return (
      <div className="flex-1 flex items-center justify-center p-6">
        {slowMissing ? (
          <div className="glass rounded-3xl px-7 py-6 text-center max-w-[340px]">
            <div className="font-display font-bold text-[17px] text-[var(--tx)]">{__t("Чат недоступен")}</div>
            <p className="text-[13.5px] text-[var(--tx-dim)] mt-2 leading-relaxed">
              {__t("Чат не найден или у вас нет к нему доступа.")}</p>
            <GlassButton variant="primary" className="mt-4" onClick={closeChat}>{__t("К чатам")}</GlassButton>
          </div>
        ) : <Spinner size={28} />}
      </div>
    );
  }
  return (
    <ErrorBoundary name="ChatView" fallback={
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="glass-deep rounded-[var(--radius-panel)] p-8 max-w-[400px] text-center">
          <div className="font-display font-bold text-[20px] text-[var(--tx)]">{__t("Ошибка в чате")}</div>
          <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">
            {__t("Не удалось загрузить чат. Попробуйте открыть другой чат.")}</p>
          <GlassButton variant="primary" className="mt-5" onClick={() => window.location.reload()}>
            {__t("Перезагрузить")}</GlassButton>
        </div>
      </div>
    }>
      <ChatViewInner chatId={effectiveChatId} pendingChatId={stillPending ? chatId : null} metaOverride={stillPending ? meta : null} threadPostId={threadPostId ?? null} onCloseThread={onCloseThread} />
    </ErrorBoundary>
  );
}

/* Обои чата: пресеты или своё фото; значение хранится в чате и одинаково у всех участников. */
function ChatWallpaperModal({ chatId, current, onClose }: { chatId: string; current: string | null; onClose: () => void }) {
  const { pushToast } = useApp();
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const apply = (wallpaper: string | null, message: string) => {
    db.updateChatMeta(chatId, { wallpaper });
    pushToast("success", message);
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) { pushToast("error", __t("Это не изображение")); return; }
    if (f.size > 15 * 1024 * 1024) { pushToast("error", __t("Фото для обоев — до 15 МБ")); return; }
    setBusy(true);
    try {
      const { compressImage } = await import("../lib/utils");
      const b64 = await compressImage(f, 1400, 0.82);
      const id = await net.uploadFile("wallpaper.jpg", "image/jpeg", b64);
      apply(id, __t("Обои чата обновлены"));
    } catch (e) {
      pushToast("error", __t("Не удалось загрузить обои"), e instanceof Error ? e.message : undefined);
    } finally { setBusy(false); }
  };
  return (
    <ModalShell onClose={onClose} width={450}>
      <div className="font-display font-bold text-[17px] text-[var(--tx)]">{__t("Обои чата")}</div>
      <p className="text-[12.5px] text-[var(--tx-dim)] mt-1 mb-3 leading-relaxed">
        {__t("Обои видны всем участникам одинаково. Новогодние снежинки и гирлянда рисуются поверх обоев на фоне и не мешают сообщениям.")}</p>
      <div className="grid grid-cols-3 gap-2">
        {WALLPAPER_PRESETS.map((p) => {
          const value = "preset:" + p.id;
          const active = current === value;
          return (
            <button key={p.id} type="button" onClick={() => apply(value, __t("Обои чата обновлены"))}
              className={`relative rounded-xl overflow-hidden aspect-[4/3] border-2 cursor-pointer control-motion ${active ? "border-[var(--acc)]" : "border-[var(--g-border)] hover:border-[var(--g-border-hi)]"}`}
              style={{ backgroundImage: p.background }} aria-pressed={active} title={__t(p.name)}>
              <span className="absolute inset-x-0 bottom-0 px-2 py-1 text-[10.5px] font-bold text-white text-left bg-[rgba(2,6,12,0.55)] truncate">{__t(p.name)}</span>
              {active && <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full flex items-center justify-center text-[var(--acc-ink)]" style={{ background: "var(--acc)" }}><IconCheck size={12} /></span>}
            </button>
          );
        })}
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden aria-label={__t("Загрузить фото обоев")}
        onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
      <div className="flex flex-wrap gap-2 mt-4">
        <GlassButton variant="soft" size="md" className="flex-1" disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? <Spinner size={16} /> : <IconImage size={16} />} {__t("Загрузить фото")}</GlassButton>
        <GlassButton variant="ghost" size="md" onClick={() => apply(null, __t("Обои чата убраны"))}>{__t("Без обоев")}</GlassButton>
      </div>
    </ModalShell>
  );
}
