import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useApp } from "../state/store";
import * as calls from "../lib/calls";
import * as db from "../lib/db";
import { Avatar, GlassButton, IconClose, IconMic, IconMicOff, IconPhone, IconVideo, IconVideoOff, ModalPortal } from "./ui";

function fmtTime(sec: number) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Полноэкранный экран звонка: видеосвязь, аудиозвонок, входящий/исходящий/завершённый. */
export function CallUI() {
  const { user, pushToast } = useApp();
  const [state, setState] = useState<calls.CallState>("idle");
  const [peerName, setPeerName] = useState<string>("");
  const [muted, setMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [callType, setCallType] = useState<calls.CallType>("video");
  const [elapsed, setElapsed] = useState(0);
  const [screenLocal, setScreenLocal] = useState(false);
  const [screenRemote, setScreenRemote] = useState(false);
  const [screenBusy, setScreenBusy] = useState(false);
  const localRef = useRef<HTMLVideoElement>(null);
  const remoteRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const screenRef = useRef<HTMLVideoElement>(null);
  const screenMainRef = useRef<HTMLVideoElement>(null);
  const endedTimeoutRef = useRef<number | null>(null);
  const connectedAtRef = useRef<number | null>(null);
  const lsRef = useRef<MediaStream | null>(null);
  const rsRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    const unsub = calls.onCallEvent((ev) => {
      setState(ev.state);
      if (ev.callType) setCallType(ev.callType);
      setScreenLocal(ev.screenLocal ?? calls.isScreenSharing());
      setScreenRemote(ev.screenRemote ?? calls.isRemoteScreenSharing());
      const peerId = ev.from || calls.getCurrentPeerId();
      if (peerId) {
        const peer = db.getUser(peerId);
        setPeerName(peer?.name || calls.getCurrentPeerName() || "Абонент");
      }
      if (ev.state === "incoming" || ev.state === "outgoing") { setMuted(false); setVideoOff(false); setScreenLocal(false); setScreenRemote(false); setElapsed(0); connectedAtRef.current = null; }
      if (ev.state === "connected") {
        if (!connectedAtRef.current) connectedAtRef.current = Date.now();
      }
      if (endedTimeoutRef.current) { window.clearTimeout(endedTimeoutRef.current); endedTimeoutRef.current = null; }
      if (ev.state === "ended") {
        endedTimeoutRef.current = window.setTimeout(() => { calls.dismissEnded(); setState("idle"); }, 3500);
      }
    });
    return () => {
      if (endedTimeoutRef.current) window.clearTimeout(endedTimeoutRef.current);
      unsub();
    };
  }, []);

  const closeEnded = () => { calls.dismissEnded(); setState("idle"); };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && state !== "idle") {
        if (state === "ended") closeEnded();
        else calls.endCall();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [state]);

  /* Таймер длительности разговора */
  useEffect(() => {
    if (state !== "connected") return;
    const tick = () => {
      if (connectedAtRef.current) setElapsed(Math.max(0, Math.floor((Date.now() - connectedAtRef.current) / 1000)));
    };
    tick();
    const iv = window.setInterval(tick, 1000);
    return () => window.clearInterval(iv);
  }, [state]);

  /* Привязка потоков к video/audio элементам */
  useEffect(() => {
    const checkStreams = () => {
      const newLs = calls.getLocalStream();
      const newRs = calls.getRemoteStream();
      const newSc = calls.getScreenStream();
      lsRef.current = newLs;
      rsRef.current = newRs;
      if (localRef.current && localRef.current.srcObject !== newLs) {
        localRef.current.srcObject = newLs;
        localRef.current.muted = true;
        void localRef.current.play().catch(() => undefined);
      }
      for (const el of [screenRef.current, screenMainRef.current]) {
        if (!el) continue;
        if (el.srcObject !== newSc) {
          el.srcObject = newSc;
          el.muted = true;
          if (newSc) void el.play().catch(() => undefined);
        }
      }
      if (remoteRef.current && remoteRef.current.srcObject !== newRs) {
        remoteRef.current.srcObject = newRs;
        remoteRef.current.muted = false;
        if (newRs) void remoteRef.current.play().catch(() => undefined);
      }
      if (remoteAudioRef.current) {
        /* Аудиоэлемент нужен только для аудиозвонка без видео с экрана:
           в видеозвонке (и при показе экрана) звук идёт через remoteRef. */
        const wantAudio = isAudio && !screenRemote ? newRs : null;
        if (remoteAudioRef.current.srcObject !== wantAudio) {
          remoteAudioRef.current.srcObject = wantAudio;
          if (wantAudio) void remoteAudioRef.current.play().catch(() => undefined);
        }
      }
    };
    checkStreams();
    const unsub = calls.onCallEvent(() => {
      window.setTimeout(checkStreams, 80);
      window.setTimeout(checkStreams, 350);
    });
    return unsub;
  }, [state, callType, videoOff, screenLocal, screenRemote]);

  const isConnected = state === "connected";
  const isIncoming = state === "incoming";
  const isOutgoing = state === "outgoing";
  const isEnded = state === "ended";
  const isAudio = callType === "audio";
  const remoteShowsVideo = isConnected && (!isAudio || screenRemote);
  const localScreenMain = isConnected && isAudio && screenLocal && !screenRemote;
  const showVideoLayout = remoteShowsVideo || localScreenMain;

  if (state === "idle") return null;

  return (
    <ModalPortal>
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="call-screen fixed inset-0 z-[85] flex flex-col overflow-hidden"
      onClick={(e) => { if (isEnded && e.target === e.currentTarget) closeEnded(); }}
      role="dialog"
      aria-modal="true"
      aria-label="Звонок"
    >
      <audio ref={remoteAudioRef} autoPlay playsInline />
      <div className="call-backdrop absolute inset-0" aria-hidden="true" />

      {/* Удалённое видео — на весь экран под интерфейсом */}
      {remoteShowsVideo && (
        <video ref={remoteRef} autoPlay playsInline className="call-remote-video absolute inset-0 w-full h-full z-[1]" />
      )}
      {/* Локальный экран при демонстрации из аудиозвонка (у собеседника ещё нет видео) */}
      {localScreenMain && (
        <video ref={screenMainRef} autoPlay playsInline muted className="call-remote-video absolute inset-0 w-full h-full z-[1] object-contain bg-black" />
      )}

      {/* Верхняя панель */}
      <div className="relative z-10 flex items-center gap-3 px-4 pt-[calc(14px+env(safe-area-inset-top))] pb-3">
        <div className="call-pill rounded-2xl px-3 py-1.5 flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: isConnected ? "var(--success)" : isEnded ? "var(--tx-faint)" : "var(--acc)" }} />
          <span className="text-[12px] font-bold text-white/85 truncate">
            {isConnected
              ? (screenRemote ? "Экран собеседника" : screenLocal ? "Демонстрация экрана" : isAudio ? "Аудиозвонок" : "Видеозвонок")
              : isIncoming ? "Входящий звонок" : isOutgoing ? "Исходящий звонок" : "Звонок завершён"}
            {isConnected ? ` · ${fmtTime(elapsed)}` : ""}
          </span>
        </div>
        <div className="ml-auto call-pill rounded-2xl px-3 py-1.5 text-[11.5px] font-bold text-white/75">MAXandra</div>
      </div>

      {/* Центр: аватар для аудио/ожидания; для видео — нижняя карточка имени */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center px-6">
        {!showVideoLayout ? (
          <div className="flex flex-col items-center text-center">
            <div className={`call-avatar-wrap ${isOutgoing || isIncoming ? "is-ringing" : ""}`}>
              <span className="call-ring" aria-hidden="true" />
              <span className="call-ring call-ring--lg" aria-hidden="true" />
              <Avatar name={peerName || "А"} size={104} />
            </div>
            <div className="font-display font-bold text-[26px] text-white mt-6 max-w-[86vw] truncate">{peerName || "Собеседник"}</div>
            <div className="text-[14px] text-white/70 mt-1.5 font-semibold">
              {isIncoming ? (isAudio ? "Входящий аудиозвонок" : "Входящий видеозвонок") : isOutgoing ? "Вызов…" : isConnected ? "На связи" : "Звонок завершён"}
              {isConnected ? ` · ${fmtTime(elapsed)}` : ""}
            </div>
            {isConnected && isAudio && (
              <div className="mt-4 call-pill rounded-full px-4 py-1.5 text-[12px] text-white/70">Микрофон {muted ? "выключен" : "включён"}</div>
            )}
          </div>
        ) : (
          <div className="absolute left-4 bottom-4 z-10 max-w-[65%]">
            <div className="call-pill rounded-2xl px-3.5 py-2">
              <div className="font-bold text-[15px] text-white truncate">{peerName || "Собеседник"}</div>
              <div className="text-[12px] text-white/70">{fmtTime(elapsed)} · видео {videoOff ? "выключено" : "включено"}</div>
            </div>
          </div>
        )}

        {/* Локальное превью (PiP) */}
        {!isAudio && isConnected && (
          <div className="call-pip absolute right-3 bottom-3 z-20 w-[104px] h-[148px] sm:w-[138px] sm:h-[194px] rounded-[20px] overflow-hidden">
            {screenLocal ? (
              <video ref={screenRef} autoPlay playsInline muted className="w-full h-full object-contain bg-black" />
            ) : videoOff ? (
              <>
                <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-[rgba(8,16,26,0.9)]">
                  <Avatar name={user?.name ?? "Я"} size={42} />
                  <span className="text-[10.5px] font-bold text-white/65">Камера выкл.</span>
                </div>
                <video ref={localRef} autoPlay playsInline muted className="hidden" />
              </>
            ) : (
              <video ref={localRef} autoPlay playsInline muted className="w-full h-full object-cover" style={{ transform: "scaleX(-1)" }} />
            )}
          </div>
        )}
      </div>

      {/* Нижняя панель управления */}
      <div className="relative z-20 px-4 pb-[calc(18px+env(safe-area-inset-bottom))] pt-3">
        {isIncoming ? (
          <div className="call-dock mx-auto max-w-[360px] rounded-[28px] px-6 py-4 flex items-center justify-around gap-6">
            <div className="flex flex-col items-center gap-2">
              <GlassButton variant="danger" size="lg" onClick={() => calls.rejectCall()}
                title="Отклонить звонок" aria-label="Отклонить звонок"
                className="w-16 h-16 rounded-full flex items-center justify-center">
                <IconClose size={28} />
              </GlassButton>
              <span className="text-[11.5px] font-bold text-white/75">Отклонить</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <GlassButton variant="primary" size="lg" onClick={() => calls.acceptCall()}
                title="Принять звонок" aria-label="Принять звонок"
                className="w-16 h-16 rounded-full flex items-center justify-center">
                <IconPhone size={28} />
              </GlassButton>
              <span className="text-[11.5px] font-bold text-white/75">Принять</span>
            </div>
          </div>
        ) : isConnected ? (
          <div className="call-dock mx-auto max-w-[440px] rounded-[28px] px-3 py-3.5 flex items-start justify-around gap-1">
            <div className="flex flex-col items-center gap-1.5 min-w-[64px]">
              <GlassButton variant="soft" size="lg"
                onClick={() => { const m = calls.toggleMute(); setMuted(m); }}
                title={muted ? "Включить микрофон" : "Выключить микрофон"}
                aria-label={muted ? "Включить микрофон" : "Выключить микрофон"}
                aria-pressed={muted}
                className={`w-14 h-14 rounded-full flex items-center justify-center ${muted ? "bg-[var(--g-hover)] text-[var(--danger)]" : ""}`}>
                {muted ? <IconMicOff size={23} /> : <IconMic size={23} />}
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{muted ? "Вкл. звук" : "Микрофон"}</span>
            </div>
            {!isAudio && (
              <div className="flex flex-col items-center gap-1.5 min-w-[64px]">
                <GlassButton variant="soft" size="lg"
                  onClick={() => { const v = calls.toggleVideo(); setVideoOff(v); }}
                  title={videoOff ? "Включить камеру" : "Выключить камеру"}
                  aria-label={videoOff ? "Включить камеру" : "Выключить камеру"}
                  aria-pressed={videoOff}
                  className={`w-14 h-14 rounded-full flex items-center justify-center ${videoOff ? "bg-[var(--g-hover)] text-[var(--danger)]" : ""}`}>
                  {videoOff ? <IconVideoOff size={23} /> : <IconVideo size={23} />}
                </GlassButton>
                <span className="text-[10.5px] font-bold text-white/70">{videoOff ? "Вкл. камеру" : "Камера"}</span>
              </div>
            )}
            {!isAudio && (
              <div className="flex flex-col items-center gap-1.5 min-w-[64px]">
                <GlassButton variant="soft" size="lg"
                  onClick={async () => { try { await calls.switchCamera(); } catch { /* камера недоступна */ } }}
                  disabled={screenLocal}
                  title="Переключить камеру" aria-label="Переключить камеру"
                  className="w-14 h-14 rounded-full flex items-center justify-center">
                  <svg width={23} height={23} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
                </GlassButton>
                <span className="text-[10.5px] font-bold text-white/70">Сменить</span>
              </div>
            )}
            <div className="flex flex-col items-center gap-1.5 min-w-[64px]">
              <GlassButton variant="soft" size="lg"
                onClick={async () => {
                  if (screenLocal) { calls.stopScreenShare(); return; }
                  setScreenBusy(true);
                  try { await calls.startScreenShare(); }
                  catch (e) { pushToast("error", "Не удалось показать экран", e instanceof Error ? e.message : undefined); }
                  finally { setScreenBusy(false); }
                }}
                disabled={screenBusy}
                title={screenLocal ? "Остановить демонстрацию экрана" : "Демонстрация экрана"}
                aria-label={screenLocal ? "Остановить демонстрацию экрана" : "Демонстрация экрана"}
                aria-pressed={screenLocal}
                className={`w-14 h-14 rounded-full flex items-center justify-center ${screenLocal ? "!bg-[var(--acc)] !text-[var(--acc-ink)]" : ""}`}>
                <svg width={23} height={23} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2.5" y="4" width="19" height="12.5" rx="2" /><path d="M8.5 20.5h7M12 16.5v4" />
                  {screenLocal ? <path d="M9 8.5l6 3.5-6 3.5z" fill="currentColor" stroke="none" /> : <path d="M12 13V8M9.8 10l2.2-2.2L14.2 10" />}
                </svg>
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{screenLocal ? "Стоп экран" : "Экран"}</span>
            </div>
            <div className="flex flex-col items-center gap-1.5 min-w-[64px]">
              <GlassButton variant="danger" size="lg" onClick={() => calls.endCall()}
                className="w-14 h-14 rounded-full flex items-center justify-center"
                title="Завершить звонок" aria-label="Завершить звонок">
                <IconClose size={24} />
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">Завершить</span>
            </div>
          </div>
        ) : isOutgoing ? (
          <div className="call-dock mx-auto max-w-[280px] rounded-[28px] px-6 py-4 flex flex-col items-center gap-2">
            <GlassButton variant="danger" size="lg" onClick={() => calls.endCall()}
              className="w-16 h-16 rounded-full flex items-center justify-center"
              title="Отменить звонок" aria-label="Отменить звонок">
              <IconClose size={28} />
            </GlassButton>
            <span className="text-[11.5px] font-bold text-white/75">Отменить вызов</span>
          </div>
        ) : isEnded ? (
          <div className="call-dock mx-auto max-w-[360px] rounded-[28px] px-6 py-4 flex flex-col items-center gap-2.5">
            <div className="text-[14px] font-bold text-white/85">Звонок завершён{elapsed > 0 ? ` · ${fmtTime(elapsed)}` : ""}</div>
            <GlassButton variant="soft" size="lg" onClick={closeEnded}
              className="px-8" autoFocus title="Закрыть" aria-label="Закрыть звонок">
              Закрыть
            </GlassButton>
          </div>
        ) : null}
      </div>
    </motion.div>
    </ModalPortal>
  );
}
