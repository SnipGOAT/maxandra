import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useApp } from "../state/store";
import * as calls from "../lib/calls";
import * as db from "../lib/db";
import { Avatar, GlassButton, IconClose, IconMic, IconMicOff, IconPhone, IconVideo, IconVideoOff, IconUsers } from "./ui";

/** Видеозвонок: входящий, исходящий, активный. */
export function CallUI() {
  const { user } = useApp();
  const [state, setState] = useState<calls.CallState>("idle");
  const [peerName, setPeerName] = useState<string>("");
  const [muted, setMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [callType, setCallType] = useState<calls.CallType>("video");
  const localRef = useRef<HTMLVideoElement>(null);
  const remoteRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null); // ← для звука собеседника
  const endedTimeoutRef = useRef<number | null>(null);

  /* обновление состояния и имени собеседника */
  useEffect(() => {
    console.log('[CallUI] Subscribing to call events');
    const unsub = calls.onCallEvent((ev) => {
      console.log('[CallUI] Call state changed:', ev.state, ev);
      setState(ev.state);
      if (ev.callType) setCallType(ev.callType);
      // Загружаем имя собеседника
      const peerId = ev.from || calls.getCurrentPeerId();
      if (peerId) {
        const user = db.getUser(peerId);
        setPeerName(user?.name || "Абонент");
        console.log('[CallUI] Peer name set:', user?.name || "Абонент");
      }
      // Auto-close modal when call ends; новый звонок должен снимать этот таймер,
      // иначе он закроет уже следующий звонок через 3 с.
      if (endedTimeoutRef.current) {
        window.clearTimeout(endedTimeoutRef.current);
        endedTimeoutRef.current = null;
      }
      if (ev.state === "ended") {
        endedTimeoutRef.current = window.setTimeout(() => {
          setState("idle");
        }, 3000);
      }
    });
    return () => {
      if (endedTimeoutRef.current) window.clearTimeout(endedTimeoutRef.current);
      unsub();
    };
  }, []);

  // Escape key handler to close modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && state !== "idle") {
        if (state === "ended") {
          setState("idle");
        } else {
          calls.endCall();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [state]);

  /* загрузка потоков видео/аудио */
  const lsRef = useRef(calls.getLocalStream());
  const rsRef = useRef(calls.getRemoteStream());

  useEffect(() => {
    const checkStreams = () => {
      const newLs = calls.getLocalStream();
      const newRs = calls.getRemoteStream();
      
      // Локальное видео (PiP) — ТОЛЬКО для видеозвонков
      if (newLs !== lsRef.current && localRef.current) {
        lsRef.current = newLs;
        localRef.current.srcObject = newLs;
        localRef.current.muted = true;
        localRef.current.play().catch(() => undefined);
      }
      
      // Удалённое видео — ТОЛЬКО для видеозвонков
      if (newRs !== rsRef.current && remoteRef.current) {
        rsRef.current = newRs;
        remoteRef.current.srcObject = newRs;
        remoteRef.current.muted = false;
        remoteRef.current.play().catch(() => undefined);
      }
      
      // Удалённый АУДИО отдельным элементом — ТОЛЬКО для аудиозвонков.
      // В видеозвонках звук уже играет из <video>: второй элемент с тем же
      // потоком давал двойной звук/эхо.
      if (newRs && remoteAudioRef.current && calls.getCallType() === "audio") {
        remoteAudioRef.current.srcObject = newRs;
        remoteAudioRef.current.play().catch(() => undefined);
      }
    };
    
    checkStreams();
    
    const unsub = calls.onCallEvent((ev) => {
      setTimeout(checkStreams, 100);
    });
    
    return unsub;
  }, [state]);

  const isConnected = state === "connected";
  const isIncoming = state === "incoming";
  const isOutgoing = state === "outgoing";
  const isEnded = state === "ended";
  const isAudio = callType === "audio";

  if (state === "idle") return null;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[85] flex flex-col items-center justify-center bg-black"
      onClick={(e) => {
        // Click outside to close when ended
        if (isEnded && e.target === e.currentTarget) {
          setState("idle");
        }
      }}
    >
      {/* скрытый audio элемент для проигрывания звука собеседника */}
      <audio ref={remoteAudioRef} autoPlay playsInline />

      <div className="absolute inset-0 bg-[var(--bg-0)] z-0" />

      {/* фон — удалённый поток (ТОЛЬКО для видео) */}
      {!isAudio && isConnected && (
        <video
          ref={remoteRef}
          autoPlay
          playsInline
          className="absolute w-[90vw] h-[70dvh] sm:w-[70vw] sm:h-[60dvh] object-contain rounded-2xl z-0"
        />
      )}
      
      {/* локальное превью (PiP) — ТОЛЬКО для видео */}
      {!isAudio && isConnected && (
        <div className="absolute top-4 right-4 w-28 h-40 sm:w-36 sm:h-52 rounded-2xl overflow-hidden border-2 border-[var(--g-border)] z-10">
          <video
            ref={localRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover"
            style={{ transform: 'scaleX(-1)' }}
          />
        </div>
      )}

      {/* центр — информация о звонке */}
      <div className="relative z-10 flex flex-col items-center mb-8">
        <Avatar name={peerName} size={80} />
        <h2 className="font-display font-bold text-[22px] text-[var(--tx)] mt-4 max-w-[92vw] truncate px-2 text-center">
          {peerName}
        </h2>
        <p className="text-[14px] text-[var(--tx-dim)] mt-1">
          {isIncoming && (isAudio ? "Входящий аудиозвонок…" : "Входящий видеозвонок…")}
          {isOutgoing && "Вызов…"}
          {isConnected && (isAudio ? "Аудиосвязь" : "Подключено")}
          {isEnded && "Звонок завершён"}
        </p>
      </div>

      {/* кнопки управления — НИЖЕ видео */}
      <div className="relative z-10 flex items-center gap-4 mb-8">
        {isIncoming ? (
          <>
            <GlassButton
              variant="danger"
              size="lg"
              onClick={() => calls.rejectCall()}
              title="Отклонить звонок"
              aria-label="Отклонить звонок"
              className="w-16 h-16 rounded-full flex items-center justify-center"
            >
              <IconClose size={28} />
            </GlassButton>
            <GlassButton
              variant="primary"
              size="lg"
              onClick={() => calls.acceptCall()}
              title="Принять звонок"
              aria-label="Принять звонок"
              className="w-16 h-16 rounded-full flex items-center justify-center"
            >
              <IconPhone size={28} />
            </GlassButton>
          </>
        ) : isConnected ? (
          <>
            <GlassButton
              variant="soft"
              size="lg"
              onClick={() => {
                console.log('[CallUI] Toggle mute clicked');
                const m = calls.toggleMute();
                setMuted(m);
              }}
              title={muted ? "Включить микрофон" : "Выключить микрофон"}
              aria-label={muted ? "Включить микрофон" : "Выключить микрофон"}
              aria-pressed={muted}
              className={`w-14 h-14 rounded-full flex items-center justify-center ${muted ? "bg-[var(--g-hover)] text-[var(--danger)]" : ""}`}
            >
              {muted ? <IconMicOff size={24} /> : <IconMic size={24} />}
            </GlassButton>
            {/* Кнопка видео — ТОЛЬКО для видеозвонков */}
            {!isAudio && (
              <GlassButton
                variant="soft"
                size="lg"
                onClick={() => {
                  console.log('[CallUI] Toggle video clicked');
                  const v = calls.toggleVideo();
                  setVideoOff(v);
                }}
                title={videoOff ? "Включить камеру" : "Выключить камеру"}
                aria-label={videoOff ? "Включить камеру" : "Выключить камеру"}
                aria-pressed={videoOff}
                className={`w-14 h-14 rounded-full flex items-center justify-center ${videoOff ? "bg-[var(--g-hover)] text-[var(--danger)]" : ""}`}
              >
                {videoOff ? <IconVideoOff size={24} /> : <IconVideo size={24} />}
              </GlassButton>
            )}
            {/* Переключение фронтальной/тыльной камеры — только для видео */}
            {!isAudio && (
              <GlassButton
                variant="soft"
                size="lg"
                onClick={async () => {
                  try { await calls.switchCamera(); } catch { /* камера недоступна */ }
                }}
                title="Переключить камеру"
                aria-label="Переключить камеру"
                className="w-14 h-14 rounded-full flex items-center justify-center"
              >
                <svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
              </GlassButton>
            )}
            <GlassButton
              variant="danger"
              size="lg"
              onClick={() => calls.endCall()}
              className="w-16 h-16 rounded-full flex items-center justify-center"
              title="Завершить звонок"
              aria-label="Завершить звонок"
            >
              <IconClose size={28} />
            </GlassButton>
          </>
        ) : isOutgoing ? (
          /* Исходящий звонок (ещё не принят): кнопка отмены — раньше её не было,
             висели 45 секунд до таймаута. */
          <GlassButton
            variant="danger"
            size="lg"
            onClick={() => calls.endCall()}
            className="w-16 h-16 rounded-full flex items-center justify-center"
            title="Отменить звонок"
            aria-label="Отменить звонок"
          >
            <IconClose size={28} />
          </GlassButton>
        ) : isEnded ? (
          <GlassButton 
            variant="soft" 
            size="lg" 
            onClick={() => setState("idle")}
            className="px-8"
            autoFocus
            title="Завершить"
            aria-label="Закрыть модал"
          >
            Завершить
          </GlassButton>
        ) : null}
      </div>
    </motion.div>
  );
}