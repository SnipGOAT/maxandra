import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useApp } from "../state/store";
import * as calls from "../lib/calls";
import * as db from "../lib/db";
import { startRingtone, stopRingtone } from "../lib/utils";
import { Avatar, GlassButton, IconClose, IconMic, IconMicOff, IconMonitorUp, IconPhone, IconRefreshCw, IconVideo, IconVideoOff, ModalPortal, useEscapeClose } from "./ui";

import { translate as __t } from "../lib/i18n";

function fmtTime(sec: number) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Полноэкранный экран звонка 1:1: видео, аудио, демонстрация экрана
    (камера и экран показываются одновременно и не перекрывают друг друга). */
export function CallUI() {
  const { user, pushToast } = useApp();
  const [state, setState] = useState<calls.CallState>("idle");
  const [peerName, setPeerName] = useState<string>("");
  const [muted, setMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [remoteVideoOff, setRemoteVideoOff] = useState(false);
  const [callType, setCallType] = useState<calls.CallType>("video");
  const [elapsed, setElapsed] = useState(0);
  const [screenLocal, setScreenLocal] = useState(false);
  const [screenRemote, setScreenRemote] = useState(false);
  const [screenBusy, setScreenBusy] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [streamsTick, setStreamsTick] = useState(0);
  const localRef = useRef<HTMLVideoElement>(null);
  const remoteRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const screenLocalRef = useRef<HTMLVideoElement>(null);
  const screenRemoteRef = useRef<HTMLVideoElement>(null);
  const screenMainRef = useRef<HTMLVideoElement>(null);
  const endedTimeoutRef = useRef<number | null>(null);
  const connectedAtRef = useRef<number | null>(null);

  useEffect(() => {
    const unsub = calls.onCallEvent((ev) => {
      setState(ev.state);
      if (ev.callType) setCallType(ev.callType);
      setScreenLocal(ev.screenLocal ?? calls.isScreenSharing());
      setScreenRemote(ev.screenRemote ?? calls.isRemoteScreenSharing());
      setRemoteVideoOff(calls.isRemoteVideoOff());
      setStreamsTick((v) => v + 1);
      const peerId = ev.from || calls.getCurrentPeerId();
      if (peerId) {
        const peer = db.getUser(peerId);
        setPeerName(peer?.name || calls.getCurrentPeerName() || __t("Абонент"));
      }
      if (ev.state === "incoming" || ev.state === "outgoing") {
        setMuted(false); setVideoOff(false); setRemoteVideoOff(false);
        setScreenLocal(false); setScreenRemote(false); setElapsed(0); connectedAtRef.current = null;
        if (ev.state === "incoming") setAccepting(false);
      }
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

  /* Тап по push «Входящий звонок» — принимаем именно этот вызов. */
  useEffect(() => {
    const onAction = (e: Event) => {
      const d = (e as CustomEvent<{ group?: boolean; callId?: string }>).detail || {};
      if (d.group || calls.getCallState() !== "incoming") return;
      if (d.callId && calls.getCurrentCallId() !== d.callId) return;
      setAccepting(true);
      void calls.acceptCall().catch(() => undefined).finally(() => setAccepting(false));
    };
    window.addEventListener("maxandra:call-action", onAction);
    return () => window.removeEventListener("maxandra:call-action", onAction);
  }, []);

  useEscapeClose(state !== "idle", () => {
    if (state === "ended") closeEnded();
    else calls.endCall();
  });

  /* Мелодия звонка, пока идёт входящий/исходящий вызов; замолкает при соединении/завершении. */
  useEffect(() => {
    if (state === "incoming" || state === "outgoing") startRingtone();
    else stopRingtone();
    return () => stopRingtone();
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

  /* Привязка потоков к элементам: звук — через <audio>, все <video> приглушены
     (иначе звук дублируется и появляется эхо). */
  useEffect(() => {
    const bind = (el: HTMLVideoElement | null, stream: MediaStream | null) => {
      if (!el) return;
      if (el.srcObject !== stream) {
        el.srcObject = stream;
        el.muted = true;
        if (stream) void el.play().catch(() => undefined);
      }
    };
    bind(localRef.current, calls.getLocalStream());
    bind(remoteRef.current, calls.getRemoteCameraStream());
    bind(screenLocalRef.current, calls.getScreenStream());
    bind(screenRemoteRef.current, calls.getRemoteScreenStream());
    bind(screenMainRef.current, calls.getScreenStream());
    const audio = remoteAudioRef.current;
    if (audio) {
      const rs = calls.getRemoteCameraStream() ?? calls.getRemoteStream();
      if (audio.srcObject !== rs) {
        audio.srcObject = rs;
        audio.muted = false;
        if (rs) void audio.play().catch(() => undefined);
      }
    }
  }, [state, callType, screenLocal, screenRemote, streamsTick, videoOff, remoteVideoOff]);

  const isConnected = state === "connected";
  const isIncoming = state === "incoming";
  const isOutgoing = state === "outgoing";
  const isEnded = state === "ended";
  const isAudio = callType === "audio";
  const hasScreen = screenRemote || screenLocal;
  const showCameraTiles = isConnected && !isAudio && hasScreen;
  const localCameraOn = !videoOff;
  const remoteCameraOn = !remoteVideoOff;

  if (state === "idle") return null;

  const statusText = isConnected
    ? (screenRemote ? __t("Экран собеседника") : screenLocal ? __t("Демонстрация экрана") : isAudio ? __t("Аудиозвонок") : __t("Видеозвонок"))
    : isIncoming ? __t("Входящий звонок") : isOutgoing ? __t("Исходящий звонок") : __t("Звонок завершён");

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
      aria-label={__t("Звонок")}
    >
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
      <div className="call-backdrop absolute inset-0" aria-hidden="true" />

      {/* Верхняя панель */}
      <div className="relative z-20 flex items-center gap-3 px-4 pt-[calc(14px+env(safe-area-inset-top))] pb-2 shrink-0">
        <div className="call-pill rounded-2xl px-3 py-1.5 flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: isConnected ? "var(--success)" : isEnded ? "var(--tx-faint)" : "var(--acc)" }} />
          <span className="text-[12px] font-bold text-white/85 truncate">
            {statusText}{isConnected ? ` · ${fmtTime(elapsed)}` : ""}
          </span>
        </div>
        <div className="ml-auto call-pill rounded-2xl px-3 py-1.5 text-[11.5px] font-bold text-white/75">MAXandra</div>
      </div>

      {/* Центр */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        {isConnected && hasScreen ? (
          <>
            {/* Основная сцена: демонстрация экрана */}
            <div className="relative flex-1 min-h-0 mx-3 rounded-2xl overflow-hidden bg-black border border-[rgba(255,255,255,0.12)]">
              {screenRemote ? (
                <video ref={screenRemoteRef} autoPlay playsInline muted className="absolute inset-0 w-full h-full object-contain" />
              ) : (
                <video ref={screenMainRef} autoPlay playsInline muted className="absolute inset-0 w-full h-full object-contain" />
              )}
              {screenRemote && screenLocal && (
                <div className="absolute right-3 bottom-3 w-[120px] sm:w-[160px] aspect-video rounded-xl overflow-hidden border border-[rgba(255,255,255,0.28)] bg-black z-10">
                  <video ref={screenLocalRef} autoPlay playsInline muted className="w-full h-full object-contain" />
                </div>
              )}
              <div className="absolute left-3 top-3 call-pill rounded-full px-3 py-1 text-[11px] font-bold text-white/85">
                {screenRemote ? __t("Экран собеседника") : __t("Ваш экран")}
              </div>
            </div>
            {/* Полоса камер под экраном: не перекрывает демонстрацию и кнопки */}
            {showCameraTiles && (
              <div className="shrink-0 flex items-center justify-center gap-2 px-3 pt-2.5">
                <div className="relative h-[92px] sm:h-[118px] aspect-video rounded-xl overflow-hidden bg-[#060c14] border border-[rgba(255,255,255,0.16)]">
                  {remoteCameraOn ? (
                    <video ref={remoteRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-1">
                      <Avatar name={peerName || __t("А")} size={40} />
                      <span className="text-[10px] font-bold text-white/65">{__t("Камера выкл.")}</span>
                    </div>
                  )}
                  <span className="absolute left-2 bottom-1.5 call-pill rounded-full px-2 py-0.5 text-[10px] font-bold text-white/90 truncate max-w-[85%]">{peerName || __t("Собеседник")}</span>
                </div>
                <div className="relative h-[92px] sm:h-[118px] aspect-video rounded-xl overflow-hidden bg-[#060c14] border border-[rgba(255,255,255,0.16)]">
                  {localCameraOn ? (
                    <video ref={localRef} autoPlay playsInline muted className="w-full h-full object-cover" style={{ transform: "scaleX(-1)" }} />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-1">
                      <Avatar name={user?.name ?? __t("Я")} size={40} />
                      <span className="text-[10px] font-bold text-white/65">{__t("Камера выкл.")}</span>
                    </div>
                  )}
                  <span className="absolute left-2 bottom-1.5 call-pill rounded-full px-2 py-0.5 text-[10px] font-bold text-white/90 truncate max-w-[85%]">{__t("Вы")}</span>
                </div>
              </div>
            )}
          </>
        ) : isConnected && !isAudio ? (
          <>
            {/* Обычный видеозвонок: удалённая камера на сцене, своя — в PiP */}
            <div className="relative flex-1 min-h-0 mx-3 rounded-2xl overflow-hidden bg-black border border-[rgba(255,255,255,0.12)]">
              {remoteCameraOn ? (
                <video ref={remoteRef} autoPlay playsInline muted className="absolute inset-0 w-full h-full object-cover" />
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                  <Avatar name={peerName || __t("А")} size={96} />
                  <span className="text-[13px] font-bold text-white/70">{__t("Камера собеседника выключена")}</span>
                </div>
              )}
              <div className="absolute left-4 bottom-4 z-10 max-w-[65%]">
                <div className="call-pill rounded-2xl px-3.5 py-2">
                  <div className="font-bold text-[15px] text-white truncate">{peerName || __t("Собеседник")}</div>
                  <div className="text-[12px] text-white/70">{fmtTime(elapsed)} {`${__t("· видео")} `}{videoOff ? __t("выключено") : __t("включено")}</div>
                </div>
              </div>
              <div className="call-pip absolute right-3 bottom-3 z-20 w-[104px] h-[148px] sm:w-[138px] sm:h-[194px] rounded-[20px] overflow-hidden">
                {localCameraOn ? (
                  <video ref={localRef} autoPlay playsInline muted className="w-full h-full object-cover" style={{ transform: "scaleX(-1)" }} />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-[rgba(8,16,26,0.9)]">
                    <Avatar name={user?.name ?? __t("Я")} size={42} />
                    <span className="text-[10.5px] font-bold text-white/65">{__t("Камера выкл.")}</span>
                  </div>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-6">
            <div className="flex flex-col items-center text-center">
              <div className={`call-avatar-wrap ${isOutgoing || isIncoming ? "is-ringing" : ""}`}>
                <span className="call-ring" aria-hidden="true" />
                <span className="call-ring call-ring--lg" aria-hidden="true" />
                <Avatar name={peerName || __t("А")} size={104} />
              </div>
              <div className="font-display font-bold text-[26px] text-white mt-6 max-w-[86vw] truncate">{peerName || __t("Собеседник")}</div>
              <div className="text-[14px] text-white/70 mt-1.5 font-semibold">
                {isIncoming ? (isAudio ? __t("Входящий аудиозвонок") : __t("Входящий видеозвонок")) : isOutgoing ? __t("Вызов…") : isConnected ? __t("На связи") : __t("Звонок завершён")}
                {isConnected ? ` · ${fmtTime(elapsed)}` : ""}
              </div>
              {isConnected && (
                <div className="mt-4 call-pill rounded-full px-4 py-1.5 text-[12px] text-white/70">{`${__t("Микрофон")} `}{muted ? __t("выключен") : __t("включён")}</div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Нижняя панель управления */}
      <div className="relative z-20 px-4 pb-[calc(18px+env(safe-area-inset-bottom))] pt-3 shrink-0">
        {isIncoming ? (
          <div className="call-dock mx-auto max-w-[360px] rounded-[28px] px-6 py-4 flex items-center justify-around gap-6">
            <div className="flex flex-col items-center gap-2">
              <GlassButton variant="danger" size="lg" onClick={() => calls.rejectCall()}
                title={__t("Отклонить звонок")} aria-label={__t("Отклонить звонок")}
                className="w-16 h-16 rounded-full flex items-center justify-center">
                <IconClose size={28} />
              </GlassButton>
              <span className="text-[11.5px] font-bold text-white/75">{__t("Отклонить")}</span>
            </div>
            <div className="flex flex-col items-center gap-2">
              <GlassButton variant="primary" size="lg" disabled={accepting}
                onClick={async () => { if (accepting) return; setAccepting(true); try { await calls.acceptCall(); } catch { /* ошибка media уже обработана в calls */ } finally { setAccepting(false); } }}
                title={__t("Принять звонок")} aria-label={__t("Принять звонок")}
                className="w-16 h-16 rounded-full flex items-center justify-center">
                <IconPhone size={28} />
              </GlassButton>
              <span className="text-[11.5px] font-bold text-white/75">{accepting ? __t("Принятие…") : __t("Принять")}</span>
            </div>
          </div>
        ) : isConnected ? (
          <div className="call-dock mx-auto max-w-[460px] rounded-[28px] px-3 py-3.5 flex items-start justify-around gap-1">
            <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
              <GlassButton variant="soft" size="lg"
                onClick={() => { const m = calls.toggleMute(); setMuted(m); }}
                title={muted ? __t("Включить микрофон") : __t("Выключить микрофон")}
                aria-label={muted ? __t("Включить микрофон") : __t("Выключить микрофон")}
                aria-pressed={muted}
                className={`w-14 h-14 rounded-full flex items-center justify-center ${muted ? "bg-[var(--g-hover)] text-[var(--danger)]" : ""}`}>
                {muted ? <IconMicOff size={23} /> : <IconMic size={23} />}
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{muted ? __t("Вкл. звук") : __t("Микрофон")}</span>
            </div>
            {!isAudio && (
              <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
                <GlassButton variant="soft" size="lg"
                  onClick={() => { const v = calls.toggleVideo(); setVideoOff(v); }}
                  title={videoOff ? __t("Включить камеру") : __t("Выключить камеру")}
                  aria-label={videoOff ? __t("Включить камеру") : __t("Выключить камеру")}
                  aria-pressed={videoOff}
                  className={`w-14 h-14 rounded-full flex items-center justify-center ${videoOff ? "bg-[var(--g-hover)] text-[var(--danger)]" : ""}`}>
                  {videoOff ? <IconVideoOff size={23} /> : <IconVideo size={23} />}
                </GlassButton>
                <span className="text-[10.5px] font-bold text-white/70">{videoOff ? __t("Вкл. камеру") : __t("Камера")}</span>
              </div>
            )}
            {!isAudio && (
              <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
                <GlassButton variant="soft" size="lg"
                  onClick={async () => { try { await calls.switchCamera(); } catch { /* камера недоступна */ } }}
                  disabled={screenLocal}
                  title={__t("Переключить камеру")} aria-label={__t("Переключить камеру")}
                  className="w-14 h-14 rounded-full flex items-center justify-center">
                  <IconRefreshCw size={23} sw={1.8} />
                </GlassButton>
                <span className="text-[10.5px] font-bold text-white/70">{__t("Сменить")}</span>
              </div>
            )}
            <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
              <GlassButton variant="soft" size="lg"
                onClick={async () => {
                  if (screenLocal) { calls.stopScreenShare(); return; }
                  setScreenBusy(true);
                  try { await calls.startScreenShare(); }
                  catch (e) { pushToast("error", __t("Не удалось показать экран"), e instanceof Error ? e.message : undefined); }
                  finally { setScreenBusy(false); }
                }}
                disabled={screenBusy}
                title={screenLocal ? __t("Остановить демонстрацию экрана") : __t("Демонстрация экрана")}
                aria-label={screenLocal ? __t("Остановить демонстрацию экрана") : __t("Демонстрация экрана")}
                aria-pressed={screenLocal}
                className={`w-14 h-14 rounded-full flex items-center justify-center ${screenLocal ? "!bg-[var(--acc)] !text-[var(--acc-ink)]" : ""}`}>
                <IconMonitorUp size={23} sw={1.8} />
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{screenLocal ? __t("Стоп экран") : __t("Экран")}</span>
            </div>
            <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
              <GlassButton variant="danger" size="lg" onClick={() => calls.endCall()}
                className="w-14 h-14 rounded-full flex items-center justify-center"
                title={__t("Завершить звонок")} aria-label={__t("Завершить звонок")}>
                <IconClose size={24} />
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{__t("Завершить")}</span>
            </div>
          </div>
        ) : isOutgoing ? (
          <div className="call-dock mx-auto max-w-[280px] rounded-[28px] px-6 py-4 flex flex-col items-center gap-2">
            <GlassButton variant="danger" size="lg" onClick={() => calls.endCall()}
              className="w-16 h-16 rounded-full flex items-center justify-center"
              title={__t("Отменить звонок")} aria-label={__t("Отменить звонок")}>
              <IconClose size={28} />
            </GlassButton>
            <span className="text-[11.5px] font-bold text-white/75">{__t("Отменить вызов")}</span>
          </div>
        ) : isEnded ? (
          <div className="call-dock mx-auto max-w-[360px] rounded-[28px] px-6 py-4 flex flex-col items-center gap-2.5">
            <div className="text-[14px] font-bold text-white/85">{__t("Звонок завершён")}{elapsed > 0 ? ` · ${fmtTime(elapsed)}` : ""}</div>
            <GlassButton variant="soft" size="lg" onClick={closeEnded}
              className="px-8" autoFocus title={__t("Закрыть")} aria-label={__t("Закрыть звонок")}>
              {__t("Закрыть")}</GlassButton>
          </div>
        ) : null}
      </div>
    </motion.div>
    </ModalPortal>
  );
}
