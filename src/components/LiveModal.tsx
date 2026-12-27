import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as net from "../lib/net";
import * as db from "../lib/db";
import { useApp } from "../state/store";
import { useI18n } from "../lib/i18n";
import { startNativeScreenShare, stopNativeScreenShare, supportsNativeScreenShare } from "../lib/screenCapture";
import { globalPlayer } from "../lib/globalPlayer";
import { globalVideoPlayer } from "../lib/globalVideoPlayer";
import { GlassButton, IconClose, IconMic, IconMicOff, IconMonitorUp, IconRefreshCw, IconSend, IconUsers, IconVideo, IconVideoOff, IconVolume, IconVolumeOff, Spinner, MODAL_BACKDROP, ModalPortal, useEscapeClose } from "./ui";

import { translate as __t } from "../lib/i18n";

/* Прямая трансляция в канале/группе: ведущий (владелец/админ) раздаёт видео
   и демонстрацию экрана каждому зрителю напрямую по WebRTC (P2P), сигналинг —
   через WS-ретранслятор сервера (канал чата), комментарии и реакции — REST + WS-события. */

interface FloatingReaction { key: number; emoji: string; name: string; x: number }
type HostPeerEntry = { pc: RTCPeerConnection; pendingIce: RTCIceCandidateInit[]; screenSender?: RTCRtpSender | null; chain: Promise<void> };

function LiveVideo({ stream, muted, mirrored, fit = "cover" }: { stream: MediaStream | null; muted?: boolean; mirrored?: boolean; fit?: "cover" | "contain" }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.srcObject = stream;
    if (stream) void v.play().catch(() => { /* автоплей может быть заблокирован до жеста */ });
  }, [stream]);
  return (
    <video ref={ref} autoPlay playsInline muted={muted}
      className={`w-full h-full ${fit === "contain" ? "object-contain" : "object-cover"} bg-black ${mirrored ? "-scale-x-100" : ""}`} />
  );
}

export default function LiveModal({ chatId, chatTitle, hostMode = false, live: initialLive = null, onClose }: {
  chatId: string; chatTitle: string; hostMode?: boolean; live?: net.LiveInfo | null; onClose: () => void;
}) {
  const { user, pushToast } = useApp();
  const { t } = useI18n();
  useEffect(() => { globalPlayer.pause(); globalVideoPlayer.close(); }, []);
  const [live, setLive] = useState<net.LiveInfo | null>(initialLive);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [starting, setStarting] = useState(false);
  const [title, setTitle] = useState(__t("Прямой эфир"));
  const [ended, setEnded] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [viewers, setViewers] = useState(0);
  const [comments, setComments] = useState<net.LiveComment[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [floaters, setFloaters] = useState<FloatingReaction[]>([]);
  const [connected, setConnected] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [viewerMuted, setViewerMuted] = useState(false);
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [screenBusy, setScreenBusy] = useState(false);

  const liveRef = useRef<net.LiveInfo | null>(live);
  liveRef.current = live;
  /* Секундный таймер эфира: считается от started_at, пока трансляция активна. */
  useEffect(() => {
    if (!live || live.status !== "live" || ended) return;
    setNowTick(Date.now());
    const iv = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, [live, ended]);
  const liveElapsedSec = live && !ended ? Math.max(0, Math.floor((nowTick - Number(live.started_at || nowTick)) / 1000)) : 0;
  const liveTimerText = (() => {
    const s = liveElapsedSec;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
  })();
  const mountedRef = useRef(true);
  const localRef = useRef<MediaStream | null>(null);
  localRef.current = localStream;
  const hostPcsRef = useRef<Map<string, HostPeerEntry>>(new Map());
  const viewerPcRef = useRef<RTCPeerConnection | null>(null);
  const viewerPendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const viewerIdRef = useRef<string | null>(null);
  const viewerCameraRef = useRef<MediaStream | null>(null);
  const viewerScreenRef = useRef<MediaStream | null>(null);
  const viewerScreenStreamIdRef = useRef<string>("");
  const screenRef = useRef<MediaStream | null>(null);
  screenRef.current = screenStream;
  const screenGenRef = useRef(0);
  const floatSeqRef = useRef(0);
  const commentEndRef = useRef<HTMLDivElement>(null);

  const addFloater = (emoji: string, name: string) => {
    const key = ++floatSeqRef.current;
    setFloaters((prev) => [...prev.slice(-24), { key, emoji, name, x: 10 + Math.random() * 70 }]);
    window.setTimeout(() => setFloaters((prev) => prev.filter((f) => f.key !== key)), 1900);
  };

  const cleanupMedia = () => {
    screenGenRef.current += 1;
    for (const { pc } of hostPcsRef.current.values()) { try { pc.close(); } catch { /* noop */ } }
    hostPcsRef.current.clear();
    if (viewerPcRef.current) { try { viewerPcRef.current.close(); } catch { /* noop */ } viewerPcRef.current = null; }
    const stream = localRef.current;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    const scr = screenRef.current;
    if (scr) scr.getTracks().forEach((t) => { try { t.onended = null; t.stop(); } catch { /* noop */ } });
    void stopNativeScreenShare();
    screenRef.current = null;
    setScreenStream(null);
    setScreenBusy(false);
    viewerCameraRef.current = null;
    viewerScreenRef.current = null;
    viewerScreenStreamIdRef.current = "";
    setRemoteScreenStream(null);
    setLocalStream(null);
    setRemoteStream(null);
  };
  const cleanupRef = useRef(cleanupMedia);
  cleanupRef.current = cleanupMedia;
  const endingRef = useRef(false);

  /* Загрузка текущего эфира и истории комментариев (зритель). */
  useEffect(() => {
    if (hostMode || initialLive) return;
    let alive = true;
    void net.apiGetLive(chatId).then((r) => {
      if (!alive) return;
      if (!r.live) { setEnded(true); return; }
      setLive(r.live);
      setComments(r.comments || []);
      setViewers(r.viewers || 0);
    }).catch(() => { if (alive) setEnded(true); });
    return () => { alive = false; };
  }, [chatId, hostMode, initialLive]);

  /* WebRTC-соединение зрителя с ведущим. */
  const connectViewer = async (info: net.LiveInfo) => {
    if (!user || viewerPcRef.current) return;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    viewerPcRef.current = pc;
    const remote = new MediaStream();
    viewerCameraRef.current = remote;
    viewerScreenRef.current = null;
    viewerScreenStreamIdRef.current = "";
    setRemoteStream(remote);
    setRemoteScreenStream(null);
    pc.ontrack = (ev) => {
      const sid = ev.streams[0]?.id || "";
      const screenSid = viewerScreenStreamIdRef.current;
      if (ev.track.kind === "video" && screenSid && sid === screenSid) {
        const scr = viewerScreenRef.current ?? new MediaStream();
        viewerScreenRef.current = scr;
        if (!scr.getTracks().some((t) => t.id === ev.track.id)) scr.addTrack(ev.track);
        setRemoteScreenStream(new MediaStream(scr.getTracks()));
        setConnected(true);
        return;
      }
      const cam = viewerCameraRef.current ?? remote;
      viewerCameraRef.current = cam;
      if (!cam.getTracks().some((t) => t.id === ev.track.id)) cam.addTrack(ev.track);
      setRemoteStream(new MediaStream(cam.getTracks()));
      setConnected(true);
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) net.rtLive({ chatId, liveId: info.id, kind: "signal", to: info.host_id, data: { candidate: ev.candidate.toJSON() } });
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === "connected") setConnected(true); };
    viewerPendingIceRef.current = [];
    await net.apiLiveJoin(info.id, false).then((r) => { if (mountedRef.current && viewerPcRef.current === pc) setViewers(r.viewers); }).catch(() => {});
    if (!mountedRef.current || viewerPcRef.current !== pc) {
      void net.apiLiveJoin(info.id, true).catch(() => undefined);
      return;
    }
    net.rtLive({ chatId, liveId: info.id, kind: "join", to: info.host_id });
  };

  /* Запуск эфира ведущим (жест пользователя: сначала медиа, потом старт). */
  const startHosting = async () => {
    if (!user || starting) return;
    setStarting(true);
    let stream: MediaStream | null = null;
    try {
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true }); } catch { /* пробуем аудио */ }
      if (!stream) {
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { /* нет доступа */ }
      }
      if (!stream) { pushToast("error", __t("Нет доступа к камере и микрофону"), __t("Разрешите доступ, чтобы начать эфир")); return; }
      if (!mountedRef.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      const res = await net.apiStartLive(chatId, title.trim().slice(0, 120) || __t("Прямой эфир"));
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        void net.apiEndLive(res.live.id).catch(() => undefined);
        return;
      }
      setLive(res.live);
      setLocalStream(stream);
    } catch (e) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (mountedRef.current) pushToast("error", __t("Не удалось начать эфир"), e instanceof Error ? e.message : undefined);
    } finally {
      if (mountedRef.current) setStarting(false);
    }
  };

  const endHosting = async (notify = true) => {
    const cur = liveRef.current;
    if (endingRef.current) { onClose(); return; }
    endingRef.current = true;
    if (cur && notify) { try { await net.apiEndLive(cur.id); } catch { /* уже завершён */ } }
    cleanupMedia();
    onClose();
  };

  useEscapeClose(true, () => {
    if (hostMode && liveRef.current) void endHosting(true);
    else onClose();
  });

  /* Пересогласование peer-соединения ведущего (например, при старте/остановке
     демонстрации экрана): оффер уходит зрителю, ответ приходит в signal-хендлере. */
  const renegotiateHostPeer = (info: net.LiveInfo, viewerId: string, entry: HostPeerEntry, screenStreamId: string) => {
    entry.chain = entry.chain.then(async () => {
      if (entry.pc.connectionState === "closed") return;
      try {
        const offer = await entry.pc.createOffer();
        await entry.pc.setLocalDescription(offer);
        net.rtLive({ chatId, liveId: info.id, kind: "signal", to: viewerId, data: { type: "offer", sdp: entry.pc.localDescription?.sdp, screenStreamId } });
      } catch { /* соединение могло закрыться */ }
    }).catch(() => undefined);
    return entry.chain;
  };

  /* Создание peer-соединения для нового зрителя (ведущий). */
  const connectHostPeer = async (info: net.LiveInfo, viewerId: string) => {
    const local = localRef.current;
    if (!local || hostPcsRef.current.has(viewerId)) return;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
    const entry: HostPeerEntry = { pc, pendingIce: [], screenSender: null, chain: Promise.resolve() };
    hostPcsRef.current.set(viewerId, entry);
    for (const track of local.getTracks()) pc.addTrack(track, local);
    const scr = screenRef.current;
    if (scr) {
      const screenTrack = scr.getVideoTracks()[0];
      if (screenTrack) entry.screenSender = pc.addTrack(screenTrack, scr);
    }
    pc.onicecandidate = (ev) => {
      if (ev.candidate) net.rtLive({ chatId, liveId: info.id, kind: "signal", to: viewerId, data: { candidate: ev.candidate.toJSON() } });
    };
    pc.onconnectionstatechange = () => {
      if (["failed", "disconnected", "closed"].includes(pc.connectionState)) {
        try { pc.close(); } catch { /* noop */ }
        hostPcsRef.current.delete(viewerId);
      }
    };
    await renegotiateHostPeer(info, viewerId, entry, scr?.id || "");
  };

  const stopScreenShare = async () => {
    screenGenRef.current += 1;
    const scr = screenRef.current;
    if (!scr) return;
    screenRef.current = null;
    setScreenStream(null);
    scr.getVideoTracks().forEach((t) => { try { t.onended = null; t.stop(); } catch { /* noop */ } });
    void stopNativeScreenShare();
    const info = liveRef.current;
    if (hostMode && info) {
      for (const [viewerId, entry] of hostPcsRef.current) {
        if (entry.screenSender) {
          try { entry.pc.removeTrack(entry.screenSender); } catch { /* noop */ }
          entry.screenSender = null;
        }
        void renegotiateHostPeer(info, viewerId, entry, "");
      }
    }
  };

  const startScreenShare = async () => {
    const info = liveRef.current;
    if (!info || !hostMode || screenRef.current || screenBusy) return;
    const gen = ++screenGenRef.current;
    setScreenBusy(true);
    try {
      let stream: MediaStream | null = null;
      const md = navigator.mediaDevices as MediaDevices & { getDisplayMedia?: (c?: DisplayMediaStreamOptions) => Promise<MediaStream> };
      if (typeof md?.getDisplayMedia === "function") {
        try { stream = await md.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false }); }
        catch (e) { if (supportsNativeScreenShare()) stream = await startNativeScreenShare(); else throw e; }
      } else {
        stream = await startNativeScreenShare();
      }
      if (!stream) throw new Error(__t("Демонстрация экрана недоступна на этом устройстве"));
      /* ???? ????? ????? ?????? ? ??????? ?????????, ?????????? ??????????? ??? ??? ??????? ??????. */
      if (!mountedRef.current || gen !== screenGenRef.current || liveRef.current?.id !== info.id || screenRef.current) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
        if (!screenRef.current) void stopNativeScreenShare();
        return;
      }
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error(__t("Не удалось захватить экран"));
      screenRef.current = stream;
      setScreenStream(stream);
      for (const [viewerId, entry] of hostPcsRef.current) {
        try {
          if (entry.screenSender) { try { entry.pc.removeTrack(entry.screenSender); } catch { /* noop */ } }
          entry.screenSender = entry.pc.addTrack(track, stream);
          void renegotiateHostPeer(info, viewerId, entry, stream.id);
        } catch { /* noop */ }
      }
      track.addEventListener("ended", () => { if (gen === screenGenRef.current) void stopScreenShare(); });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (!/отмен|cancel|permission denied|notallowed/i.test(msg)) {
        pushToast("error", __t("Не удалось показать экран"), msg || __t("Разрешите захват экрана"));
      }
    } finally {
      setScreenBusy(false);
    }
  };
  const connectHostPeerRef = useRef(connectHostPeer);
  connectHostPeerRef.current = connectHostPeer;
  const connectViewerRef = useRef(connectViewer);
  connectViewerRef.current = connectViewer;

  /* Сигналинг и live-события через WS. */
  useEffect(() => {
    const off = net.addLiveHandler((msg) => {
      const msgChat = String(msg.chatId || (msg.live as { chat_id?: string } | undefined)?.chat_id || "");
      if (msgChat !== chatId) return;
      const kind = String(msg.kind || "");
      const from = String(msg.from || "");
      const info = liveRef.current;
      const uid = user?.id || "";
      if (kind === "started") {
        const started = msg.live as net.LiveInfo;
        if (!hostMode) { setLive((prev) => prev || started); setEnded(false); }
        return;
      }
      if (kind === "ended") {
        if (!hostMode && (!info || String(msg.liveId) === info.id)) { setEnded(true); cleanupMedia(); }
        return;
      }
      if (kind === "viewers") {
        if (info && String(msg.liveId) === info.id) setViewers(Number(msg.count) || 0);
        return;
      }
      if (kind === "comment") {
        const c = msg.comment as net.LiveComment;
        if (c && (!info || c.live_id === info.id)) setComments((prev) => [...prev.slice(-199), c]);
        return;
      }
      if (kind === "react") {
        const reactor = from || String(msg.userId || "");
        if (info && String(msg.liveId) === info.id && from !== uid) addFloater(String(msg.emoji || "❤️"), (reactor && db.getContactName(reactor)) || String(msg.name || ""));
        return;
      }
      if (!info) return;
      if (String(msg.liveId || "") !== info.id) return;
      if (hostMode) {
        if (String(msg.to || "") !== uid) return;
        if (kind === "join") {
          void connectHostPeerRef.current(info, from).catch(() => { /* noop */ });
          return;
        }
        if (kind === "leave") {
          const entry = hostPcsRef.current.get(from);
          if (entry) { try { entry.pc.close(); } catch { /* noop */ } hostPcsRef.current.delete(from); }
          return;
        }
        if (kind === "signal") {
          const entry = hostPcsRef.current.get(from);
          if (!entry) return;
          const data = (msg.data || {}) as { sdp?: string; type?: string; candidate?: RTCIceCandidateInit };
          void (async () => {
            try {
              if (data.sdp && data.type === "answer") {
                await entry.pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
                for (const c of entry.pendingIce.splice(0)) await entry.pc.addIceCandidate(c).catch(() => undefined);
              } else if (data.candidate) {
                if (entry.pc.remoteDescription) await entry.pc.addIceCandidate(data.candidate).catch(() => undefined);
                else entry.pendingIce.push(data.candidate);
              }
            } catch { /* noop */ }
          })();
        }
        return;
      }
      /* Зритель: сигналы от ведущего. */
      if (from !== info.host_id) return;
      const pc = viewerPcRef.current;
      if (!pc) return;
      const data = (msg.data || {}) as { sdp?: string; type?: string; candidate?: RTCIceCandidateInit; screenStreamId?: string };
      void (async () => {
        try {
          if (data.sdp && data.type === "offer") {
            if (data.screenStreamId !== undefined) {
              const sid = String(data.screenStreamId || "");
              const prevSid = viewerScreenStreamIdRef.current;
              viewerScreenStreamIdRef.current = sid;
              if (!sid || sid !== prevSid) {
                viewerScreenRef.current?.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
                viewerScreenRef.current = null;
                setRemoteScreenStream(null);
              }
            }
            await pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            net.rtLive({ chatId, liveId: info.id, kind: "signal", to: info.host_id, data: { type: "answer", sdp: pc.localDescription?.sdp } });
            for (const c of viewerPendingIceRef.current.splice(0)) await pc.addIceCandidate(c).catch(() => undefined);
          } else if (data.candidate) {
            if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => undefined);
            else viewerPendingIceRef.current.push(data.candidate);
          }
        } catch { /* noop */ }
      })();
    });
    return off;
  }, [chatId, hostMode, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /* Подключение зрителя, когда эфир известен. */
  useEffect(() => {
    if (hostMode || !live || ended || !user) return;
    if (viewerIdRef.current === live.id) return;
    viewerIdRef.current = live.id;
    void connectViewerRef.current(live);
    return () => {
      const pc = viewerPcRef.current;
      viewerPcRef.current = null;
      if (pc) { try { pc.close(); } catch { /* noop */ } }
      const info = liveRef.current;
      if (info) {
        net.rtLive({ chatId, liveId: info.id, kind: "leave", to: info.host_id });
        void net.apiLiveJoin(info.id, true).catch(() => undefined);
      }
    };
  }, [live?.id, ended, hostMode, chatId, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (comments.length) commentEndRef.current?.scrollIntoView({ block: "end" });
  }, [comments.length]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      /* Если ведущий закрыл окно/сменил чат, не завершив эфир кнопкой, гасим эфир на сервере. */
      const info = liveRef.current;
      if (hostMode && info && !endingRef.current) {
        endingRef.current = true;
        void net.apiEndLive(info.id).catch(() => undefined);
      }
      cleanupRef.current();
    };
  }, []);

  const sendComment = async () => {
    const t = text.trim();
    const info = liveRef.current;
    if (!t || !info || sending) return;
    setSending(true);
    try {
      await net.apiLiveComment(info.id, t);
      setText("");
    } catch (e) {
      pushToast("error", __t("Не удалось отправить комментарий"), e instanceof Error ? e.message : undefined);
    } finally { setSending(false); }
  };
  const sendReaction = (emoji: string) => {
    const info = liveRef.current;
    if (!info) return;
    addFloater(emoji, user?.name || "");
    void net.apiLiveReact(info.id, emoji).catch(() => undefined);
  };
  const toggleMic = () => {
    const next = !micOn;
    localRef.current?.getAudioTracks().forEach((t) => { t.enabled = next; });
    setMicOn(next);
  };
  const toggleCam = () => {
    const next = !camOn;
    localRef.current?.getVideoTracks().forEach((t) => { t.enabled = next; });
    setCamOn(next);
  };
  const switchCamera = async () => {
    const stream = localRef.current;
    if (!stream) return;
    const nextFacing = facing === "user" ? "environment" : "user";
    try {
      const picked = await navigator.mediaDevices.getUserMedia({ video: { facingMode: nextFacing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      const newTrack = picked.getVideoTracks()[0];
      if (!newTrack) return;
      newTrack.enabled = camOn;
      const oldTrack = stream.getVideoTracks()[0];
      if (oldTrack) { stream.removeTrack(oldTrack); oldTrack.stop(); }
      stream.addTrack(newTrack);
      for (const { pc } of hostPcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
        if (sender) await sender.replaceTrack(newTrack).catch(() => undefined);
      }
      setLocalStream(new MediaStream(stream.getTracks()));
      setFacing(nextFacing);
      pushToast("info", nextFacing === "user" ? __t("Фронтальная камера") : __t("Задняя камера"));
    } catch {
      pushToast("error", __t("Не удалось переключить камеру"));
    }
  };

  if (hostMode && !live) {
    return (
      <ModalPortal>
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4" style={MODAL_BACKDROP} onClick={onClose}>
          <div className="glass-panel rounded-[var(--radius-panel)] w-full max-w-[400px] p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t("Начать прямой эфир")}>
            <div className="flex items-center justify-between mb-3">
              <div className="font-display font-bold text-[17px] text-[var(--tx)]">{t("Прямой эфир")}</div>
              <button type="button" onClick={onClose} aria-label={t("Закрыть")} className="p-1.5 rounded-lg text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer"><IconClose size={18} /></button>
            </div>
            <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mb-3">
              {t("Трансляция для участников «{chat}». Подписчики увидят эфир в чате, смогут комментировать и ставить реакции.", { chat: chatTitle })}
            </p>
            <input className="field mb-4" placeholder={t("Название эфира")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
            <GlassButton variant="primary" size="lg" className="w-full" disabled={starting} onClick={() => void startHosting()}>
              {starting ? <Spinner size={18} /> : t("Начать эфир")}
            </GlassButton>
          </div>
        </div>
      </ModalPortal>
    );
  }

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[85] bg-black flex flex-col sm:flex-row" role="dialog" aria-modal="true" aria-label={t("Прямой эфир")}>
        <div className="relative flex-1 min-h-0 bg-black overflow-hidden">
          {hostMode ? (
            localStream ? (
              <div className="relative w-full h-full">
                {screenStream ? (
                  <>
                    <LiveVideo stream={screenStream} muted fit="contain" />
                    <div className="absolute right-3 bottom-20 w-[110px] sm:w-[160px] aspect-video rounded-xl overflow-hidden border border-[rgba(255,255,255,0.28)] bg-black z-10">
                      {camOn ? <LiveVideo stream={localStream} muted mirrored /> : <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-white/70">{t("Камера выключена")}</div>}
                    </div>
                    <span className="absolute left-3 top-14 z-10 rounded-full px-2.5 py-1 text-[11px] font-bold text-white" style={{ background: "rgba(2,6,12,0.62)" }}>{t("Демонстрация экрана")}</span>
                  </>
                ) : (
                  <>
                    <LiveVideo stream={localStream} muted mirrored />
                    {!camOn && (
                      <div className="absolute inset-0 flex items-center justify-center text-[13px] font-semibold text-white/75" style={{ background: "rgba(2,6,12,0.72)" }}>
                        {t("Камера выключена")}
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : (
              <div className="w-full h-full flex items-center justify-center text-white/70 text-[13px]">{t("Камера недоступна — только звук")}</div>
            )
          ) : remoteStream || remoteScreenStream ? (
            <div className="relative w-full h-full">
              {remoteScreenStream && remoteScreenStream.getVideoTracks().length > 0 ? (
                <>
                  <LiveVideo stream={remoteScreenStream} muted fit="contain" />
                  {remoteStream && (
                    <div className="absolute right-3 bottom-20 w-[110px] sm:w-[160px] aspect-video rounded-xl overflow-hidden border border-[rgba(255,255,255,0.28)] bg-black z-10">
                      <LiveVideo stream={remoteStream} muted={viewerMuted} />
                    </div>
                  )}
                  <span className="absolute left-3 top-14 z-10 rounded-full px-2.5 py-1 text-[11px] font-bold text-white" data-live-viewer-screen style={{ background: "rgba(2,6,12,0.62)" }}>{t("Экран ведущего")}</span>
                </>
              ) : (
                remoteStream ? <LiveVideo stream={remoteStream} muted={viewerMuted} /> : null
              )}
            </div>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-white/80">
              {ended ? null : <Spinner size={28} />}
              <span className="text-[13.5px] font-semibold">{ended ? t("Эфир завершён") : live ? t("Подключение к эфиру…") : t("Загрузка…")}</span>
            </div>
          )}

          {/* Верхняя плашка */}
          <div className="absolute top-0 inset-x-0 p-3 flex items-center gap-2" style={{ background: "rgba(2,6,12,0.5)" }}>
            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold text-white" style={{ background: "rgba(220,38,38,0.92)" }}>
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" /> LIVE{live && !ended ? ` · ${liveTimerText}` : ""}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-bold text-white truncate">{live?.title || title || t("Прямой эфир")}</div>
              <div className="text-[11.5px] text-white/75 truncate">{hostMode ? chatTitle : (live ? (db.getContactName(live.host_id) ?? (live.host_name || chatTitle)) : chatTitle)}{(hostMode ? screenStream : remoteScreenStream) ? ` · ${t("Демонстрация экрана").toLowerCase()}` : ""}</div>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-bold text-white" style={{ background: "rgba(2,6,12,0.55)" }}>
              <IconUsers size={13} /> {viewers}
            </span>
            {hostMode ? (
              <button type="button" onClick={() => void endHosting(true)} data-live-end
                className="rounded-full px-3 py-1.5 text-[12px] font-bold text-white cursor-pointer" style={{ background: "var(--danger-solid)" }}>
                {t("Завершить")}
              </button>
            ) : (
              <button type="button" onClick={onClose} aria-label={t("Выйти из эфира")} title={t("Выйти из эфира")}
                className="rounded-full p-2 text-white cursor-pointer" style={{ background: "rgba(2,6,12,0.55)" }}>
                <IconClose size={17} />
              </button>
            )}
          </div>

          {/* Плавающие реакции */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <AnimatePresence>
              {floaters.map((f) => (
                <motion.span key={f.key} initial={{ opacity: 0, y: 0, scale: 0.6 }} animate={{ opacity: 1, y: -140, scale: 1.25 }} exit={{ opacity: 0 }}
                  transition={{ duration: 1.7, ease: "easeOut" }}
                  className="absolute bottom-24 text-[30px]" style={{ left: `${f.x}%` }}>
                  {f.emoji}
                </motion.span>
              ))}
            </AnimatePresence>
          </div>

          {/* Нижняя панель управления как в звонках */}
          <div className="absolute bottom-4 inset-x-0 z-10 flex justify-center items-center gap-2.5 px-3">
            {hostMode ? (
              <>
                <button type="button" onClick={toggleMic} data-live-mic aria-pressed={!micOn}
                  aria-label={micOn ? t("Выключить микрофон") : t("Включить микрофон")} title={micOn ? t("Выключить микрофон") : t("Включить микрофон")}
                  className="w-12 h-12 rounded-full flex items-center justify-center text-white cursor-pointer control-motion"
                  style={{ background: micOn ? "rgba(2,6,12,0.62)" : "rgba(220,38,38,0.82)" }}>
                  {micOn ? <IconMic size={20} /> : <IconMicOff size={20} />}
                </button>
                <button type="button" onClick={toggleCam} data-live-cam aria-pressed={!camOn}
                  aria-label={camOn ? t("Выключить камеру") : t("Включить камеру")} title={camOn ? t("Выключить камеру") : t("Включить камеру")}
                  className="w-12 h-12 rounded-full flex items-center justify-center text-white cursor-pointer control-motion"
                  style={{ background: camOn ? "rgba(2,6,12,0.62)" : "rgba(220,38,38,0.82)" }}>
                  {camOn ? <IconVideo size={20} /> : <IconVideoOff size={20} />}
                </button>
                <button type="button" onClick={() => void switchCamera()} data-live-switch
                  aria-label={t("Переключить камеру")} title={t("Переключить камеру")}
                  className="w-12 h-12 rounded-full flex items-center justify-center text-white cursor-pointer control-motion"
                  style={{ background: "rgba(2,6,12,0.62)" }}>
                  <IconRefreshCw size={19} />
                </button>
                <button type="button" onClick={() => { if (screenRef.current) void stopScreenShare(); else void startScreenShare(); }}
                  data-live-screen aria-pressed={!!screenStream} disabled={screenBusy}
                  aria-label={screenStream ? t("Остановить демонстрацию экрана") : t("Демонстрация экрана")}
                  title={screenStream ? t("Остановить демонстрацию экрана") : t("Демонстрация экрана")}
                  className="w-12 h-12 rounded-full flex items-center justify-center cursor-pointer control-motion disabled:opacity-50"
                  style={{ background: screenStream ? "var(--acc)" : "rgba(2,6,12,0.62)", color: screenStream ? "var(--acc-ink)" : "#fff" }}>
                  <IconMonitorUp size={20} />
                </button>
                <button type="button" onClick={() => void endHosting(true)} data-live-end-bottom
                  aria-label={t("Завершить эфир")} title={t("Завершить эфир")}
                  className="w-12 h-12 rounded-full flex items-center justify-center text-white cursor-pointer control-motion"
                  style={{ background: "var(--danger-solid)" }}>
                  <IconClose size={21} />
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setViewerMuted((v) => !v)} data-live-viewer-mute aria-pressed={viewerMuted}
                aria-label={viewerMuted ? t("Включить звук") : t("Выключить звук")} title={viewerMuted ? t("Включить звук") : t("Выключить звук")}
                className="w-12 h-12 rounded-full flex items-center justify-center text-white cursor-pointer control-motion"
                style={{ background: viewerMuted ? "rgba(220,38,38,0.82)" : "rgba(2,6,12,0.62)" }}>
                {viewerMuted ? <IconVolumeOff size={20} /> : <IconVolume size={20} />}
              </button>
            )}
          </div>
        </div>

        {/* Панель комментариев и реакций */}
        <div className="w-full sm:w-[320px] shrink-0 flex flex-col min-h-0 max-h-[42dvh] sm:max-h-none bg-[rgba(8,14,24,0.94)] border-t sm:border-t-0 sm:border-l border-white/10">
          <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-3 py-2 space-y-1.5">
            {comments.length === 0 && <p className="text-[12px] text-white/50 text-center py-4">{t("Комментариев пока нет — напишите первым")}</p>}
            {comments.map((c) => (
              <div key={c.id} className="text-[13px] leading-snug text-white/90 break-words">
                <span className="font-bold text-[var(--acc)] mr-1">{db.getContactName(c.user_id) ?? c.name ?? t("Участник")}</span>
                <span className="whitespace-pre-wrap">{c.text}</span>
              </div>
            ))}
            <div ref={commentEndRef} />
          </div>
          <div className="shrink-0 px-3 pt-2 pb-3 border-t border-white/10 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {["❤️", "🔥", "👍", "😮", "😂", "👏", "🎉", "😍", "🥰", "🤩", "😱", "💯"].map((e) => (
                <button key={e} type="button" onClick={() => sendReaction(e)} aria-label={__t("Реакция {0}", { 0: e })}
                  className="text-[19px] rounded-full px-1.5 py-0.5 hover:bg-white/10 control-motion cursor-pointer disabled:opacity-40" disabled={ended || !live}>
                  {e}
                </button>
              ))}
            </div>
            <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void sendComment(); }}>
              <input className="flex-1 min-w-0 rounded-full px-3.5 py-2 text-[13px] text-white placeholder:text-white/45 outline-none"
                style={{ background: "rgba(255,255,255,0.1)" }}
                placeholder={ended ? t("Эфир завершён") : t("Комментарий…")} value={text} disabled={ended || !live}
                onChange={(e) => setText(e.target.value)} maxLength={500} />
              <button type="submit" disabled={!text.trim() || sending || ended || !live} aria-label={t("Отправить комментарий")}
                className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--acc-ink)] disabled:opacity-40 cursor-pointer shrink-0"
                style={{ background: "var(--acc)" }}>
                {sending ? <Spinner size={15} /> : <IconSend size={16} />}
              </button>
            </form>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
