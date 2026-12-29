import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import * as groupCalls from "../lib/groupCalls";
import * as db from "../lib/db";
import { startRingtone, stopRingtone } from "../lib/utils";
import { useApp } from "../state/store";
import { Avatar, GlassButton, IconClose, IconMic, IconMicOff, IconMonitorUp, IconPhone, IconUsers, IconVideo, IconVideoOff, ModalPortal, useEscapeClose } from "./ui";

import { translate as __t } from "../lib/i18n";

function fmtTime(sec: number) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function VideoView({ stream, mirror = false, className }: { stream: MediaStream | null; mirror?: boolean; className: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.muted = true;
    if (stream) void el.play().catch(() => undefined);
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted className={className} style={mirror ? { transform: "scaleX(-1)" } : undefined} />;
}

function RemoteAudio({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
      if (stream) void el.play().catch(() => undefined);
    }
  }, [stream]);
  return <audio ref={ref} autoPlay playsInline className="hidden" />;
}

interface TileData {
  id: string;
  name: string;
  avatar: string | null;
  videoAvatar: string | null;
  stream: MediaStream | null;
  videoOff: boolean;
  muted: boolean;
  screenSharing: boolean;
  local: boolean;
}

function Tile({ t, compact = false }: { t: TileData; compact?: boolean }) {
  const hasVideo = !!t.stream?.getVideoTracks().length && !t.videoOff;
  return (
    <div className={`relative rounded-2xl overflow-hidden bg-[#07111d] border border-[rgba(255,255,255,0.14)] flex items-center justify-center ${compact ? "h-[104px] sm:h-[124px] aspect-video shrink-0" : "w-full h-full min-h-[120px]"}`}>
      {hasVideo ? (
        <VideoView stream={t.stream} mirror={t.local} className="absolute inset-0 w-full h-full object-cover" />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 p-2">
          <Avatar name={t.name} avatar={t.avatar} video={t.videoAvatar} size={compact ? 44 : 84} />
          {!compact && <span className="text-[12.5px] font-bold text-white/70 text-center max-w-[90%] truncate">{t.name}</span>}
        </div>
      )}
      <div className="absolute left-2 bottom-2 right-2 flex items-center gap-1.5 pointer-events-none">
        <span className="call-pill rounded-full px-2.5 py-1 text-[10.5px] font-bold text-white/95 truncate max-w-[calc(100%-26px)]">
          {t.name}{t.local ? __t(" (вы)") : ""}
        </span>
        {t.muted && <span className="w-6 h-6 rounded-full flex items-center justify-center bg-[rgba(184,58,87,0.86)] text-white shrink-0"><IconMicOff size={12} /></span>}
        {t.screenSharing && <span className="w-6 h-6 rounded-full flex items-center justify-center bg-[rgba(56,209,185,0.85)] text-[#06241f] shrink-0"><IconVideo size={12} /></span>}
      </div>
    </div>
  );
}

/** Полноэкранный групповой звонок в стиле Discord: сетка участников, камера-плитки
    под демонстрацией экрана, список участников и док управления. */
export function GroupCallUI() {
  const call = groupCalls.useGroupCall();
  const { user, pushToast } = useApp();
  const [elapsed, setElapsed] = useState(0);
  const [showPeople, setShowPeople] = useState(false);
  const [busy, setBusy] = useState(false);
  const connectedAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (call.status === "connected") {
      if (!connectedAtRef.current) connectedAtRef.current = Date.now();
    } else {
      connectedAtRef.current = null;
      setElapsed(0);
    }
  }, [call.status]);

  useEffect(() => {
    if (call.status !== "connected") return;
    const iv = window.setInterval(() => {
      if (connectedAtRef.current) setElapsed(Math.max(0, Math.floor((Date.now() - connectedAtRef.current) / 1000)));
    }, 1000);
    return () => window.clearInterval(iv);
  }, [call.status]);

  useEscapeClose(call.status !== "idle", () => {
    if (call.status === "incoming") void groupCalls.declineGroupCall();
    else void groupCalls.leaveGroupCall();
  });

  useEffect(() => {
    if (call.status === "incoming") startRingtone();
    else stopRingtone();
    return () => stopRingtone();
  }, [call.status]);

  /* Тап по push группового звонка — принимаем приглашение. */
  useEffect(() => {
    const onAction = (e: Event) => {
      const d = (e as CustomEvent<{ group?: boolean; callId?: string; chatId?: string }>).detail || {};
      if (!d.group || call.status !== "incoming") return;
      if (d.callId && d.callId !== call.callId) return;
      if (d.chatId && d.chatId !== call.chatId) return;
      void groupCalls.acceptGroupCall().catch(() => undefined);
    };
    window.addEventListener("maxandra:call-action", onAction);
    return () => window.removeEventListener("maxandra:call-action", onAction);
  }, [call.status, call.callId, call.chatId]);

  if (call.status === "idle") return null;

  const accept = async () => {
    setBusy(true);
    try { await groupCalls.acceptGroupCall(); }
    catch (e) { pushToast("error", __t("Не удалось присоединиться к звонку"), e instanceof Error ? e.message : undefined); }
    finally { setBusy(false); }
  };
  const shareScreen = async () => {
    if (call.screenSharing) { groupCalls.stopGroupScreenShare(); return; }
    setBusy(true);
    try { await groupCalls.startGroupScreenShare(); }
    catch (e) { pushToast("error", __t("Не удалось показать экран"), e instanceof Error ? e.message : undefined); }
    finally { setBusy(false); }
  };
  const invite = () => {
    groupCalls.reinviteGroupCall();
    pushToast("success", __t("Приглашение отправлено"), __t("Участники группы получат уведомление о звонке"));
  };

  if (call.status === "incoming") {
    return (
      <ModalPortal>
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="call-screen fixed inset-0 z-[86] flex flex-col overflow-hidden"
          role="dialog" aria-modal="true" aria-label={__t("Входящий групповой звонок")}>
          <div className="call-backdrop absolute inset-0" aria-hidden="true" />
          <div className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center px-6 text-center">
            <div className="call-avatar-wrap is-ringing">
              <span className="call-ring" aria-hidden="true" />
              <span className="call-ring call-ring--lg" aria-hidden="true" />
              <Avatar name={call.incomingName || __t("Г")} size={104} />
            </div>
            <div className="mt-5 call-pill rounded-full px-4 py-1.5 text-[12px] font-bold text-white/80">{call.chatTitle}</div>
            <div className="font-display font-bold text-[26px] text-white mt-3 max-w-[86vw] truncate">{call.incomingName || __t("Участник")}</div>
            <div className="text-[14px] text-white/70 mt-1.5 font-semibold">
              {`${__t("Входящий групповой")} `}{call.incomingCallType === "video" ? __t("видеозвонок") : __t("аудиозвонок")}
            </div>
            <div className="call-dock mt-8 rounded-[28px] px-6 py-4 flex items-center justify-around gap-6 w-full max-w-[340px]">
              <div className="flex flex-col items-center gap-2">
                <GlassButton variant="danger" size="lg" onClick={() => groupCalls.declineGroupCall()}
                  title={__t("Отклонить звонок")} aria-label={__t("Отклонить звонок")} className="w-16 h-16 rounded-full flex items-center justify-center">
                  <IconClose size={28} />
                </GlassButton>
                <span className="text-[11.5px] font-bold text-white/75">{__t("Отклонить")}</span>
              </div>
              <div className="flex flex-col items-center gap-2">
                <GlassButton variant="primary" size="lg" onClick={() => void accept()} disabled={busy}
                  title={__t("Принять звонок")} aria-label={__t("Принять звонок")} className="w-16 h-16 rounded-full flex items-center justify-center">
                  <IconPhone size={28} />
                </GlassButton>
                <span className="text-[11.5px] font-bold text-white/75">{__t("Принять")}</span>
              </div>
            </div>
          </div>
        </motion.div>
      </ModalPortal>
    );
  }

  const remotes = Object.values(call.participants);
  const remoteScreenPeer = remotes.find((p) => p.screenSharing && p.screenStream) || null;
  const anyRemoteSharing = remotes.some((p) => p.screenSharing);
  const localScreen = call.screenSharing && !!call.localScreenStream;
  const hasScreenStage = !!remoteScreenPeer || anyRemoteSharing || localScreen;
  const localHasVideo = !!call.localStream?.getVideoTracks().length;
  const selfName = user ? (db.getContactName(user.id) ?? user.name) : __t("Вы");
  const selfTile: TileData = {
    id: user?.id || "me", name: selfName, avatar: user?.avatar ?? null, videoAvatar: user?.video_avatar ?? null,
    stream: call.localStream, videoOff: call.videoOff || !localHasVideo, muted: call.muted, screenSharing: call.screenSharing, local: true,
  };
  const remoteTiles: TileData[] = remotes.map((p) => ({
    id: p.userId, name: p.name, avatar: p.avatar, videoAvatar: p.videoAvatar, stream: p.stream,
    videoOff: p.videoOff || !p.stream?.getVideoTracks().length, muted: p.muted, screenSharing: p.screenSharing, local: false,
  }));
  const tiles: TileData[] = [selfTile, ...remoteTiles];
  const total = tiles.length;
  const gridCols = total <= 1 ? "grid-cols-1" : total <= 4 ? "grid-cols-2" : total <= 9 ? "grid-cols-2 md:grid-cols-3" : "grid-cols-3";
  const stageStream = remoteScreenPeer?.screenStream ?? (localScreen ? call.localScreenStream : null);
  const stageName = remoteScreenPeer ? remotes.find((p) => p.userId === remoteScreenPeer.userId)?.name : (user ? __t("{0} (вы)", { 0: selfName }) : __t("Вы"));

  return (
    <ModalPortal>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        className="call-screen fixed inset-0 z-[86] flex flex-col overflow-hidden"
        role="dialog" aria-modal="true" aria-label={__t("Групповой звонок")}>
        <div className="call-backdrop absolute inset-0" aria-hidden="true" />
        {remotes.map((p) => <RemoteAudio key={p.userId} stream={p.stream} />)}

        {/* Верхняя панель */}
        <div className="relative z-20 flex items-center gap-2 px-3 sm:px-4 pt-[calc(12px+env(safe-area-inset-top))] pb-2 shrink-0">
          <div className="call-pill rounded-2xl px-3 py-1.5 flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: "var(--success)" }} />
            <span className="text-[12px] font-bold text-white/90 truncate">
              {call.chatTitle || __t("Групповой звонок")} · {total} {total === 1 ? __t("участник") : total < 5 ? __t("участника") : __t("участников")} · {fmtTime(elapsed)}
            </span>
          </div>
          <button type="button" onClick={() => setShowPeople((v) => !v)} aria-label={__t("Участники")} title={__t("Участники")}
            className={`ml-auto lg:hidden call-pill rounded-xl p-2 text-white/85 cursor-pointer ${showPeople ? "!bg-[var(--acc)] !text-[var(--acc-ink)]" : ""}`}>
            <IconUsers size={18} />
          </button>
          <div className="hidden lg:block call-pill rounded-2xl px-3 py-1.5 text-[11.5px] font-bold text-white/75">{__t("MAXandra · Групповой звонок")}</div>
        </div>

        {/* Основная область + список участников */}
        <div className="relative z-10 flex-1 min-h-0 flex gap-2 px-3 sm:px-4">
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {hasScreenStage ? (
              <>
                {/* Сцена демонстрации экрана */}
                <div className="relative flex-1 min-h-0 rounded-2xl overflow-hidden bg-black border border-[rgba(255,255,255,0.14)]">
                  {stageStream ? (
                    <VideoView stream={stageStream} className="absolute inset-0 w-full h-full object-contain" />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-[13px] font-bold text-white/70">{__t("Демонстрация экрана…")}</div>
                  )}
                  <div className="absolute left-3 top-3 call-pill rounded-full px-3 py-1 text-[11px] font-bold text-white/90">
                    {remoteScreenPeer ? __t("Экран · {0}", { 0: stageName || __t("участник") }) : __t("Ваш экран")}
                  </div>
                </div>
                {/* Полоса камер: все участники видны и не перекрывают экран */}
                <div className="shrink-0 flex gap-2 overflow-x-auto scroll-slim pt-2.5">
                  {tiles.map((t) => <Tile key={t.id} t={t} compact />)}
                </div>
              </>
            ) : (
              <div className={`flex-1 min-h-0 overflow-y-auto scroll-slim grid ${gridCols} gap-2 content-stretch auto-rows-fr`}>
                {tiles.map((t) => <Tile key={t.id} t={t} />)}
              </div>
            )}
            {remotes.length === 0 && (
              <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 bottom-3 call-pill rounded-full px-4 py-1.5 text-[12px] font-bold text-white/80">
                {__t("Ожидаем участников… Пригласите их кнопкой ниже")}</div>
            )}
          </div>

          {/* Список участников (Discord-панель справа на десктопе, шторка на мобильном) */}
          <aside className={`${showPeople ? "flex" : "hidden"} lg:flex flex-col w-[220px] shrink-0 rounded-2xl call-dock overflow-hidden max-lg:absolute max-lg:right-3 max-lg:top-0 max-lg:bottom-0 max-lg:z-30 max-lg:w-[240px]`}>
            <div className="px-3.5 py-3 text-[12px] font-bold text-white/75 border-b border-[rgba(255,255,255,0.12)]">
              {`${__t("Участники ·")} `}{total}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto scroll-slim p-2 space-y-1">
              {tiles.map((t) => (
                <div key={t.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5 bg-[rgba(255,255,255,0.04)]">
                  <Avatar name={t.name} avatar={t.avatar} video={t.videoAvatar} size={30} />
                  <span className="min-w-0 flex-1 text-[12px] font-bold text-white/90 truncate">{t.name}{t.local ? __t(" (вы)") : ""}</span>
                  {t.muted && <span className="text-white/55 shrink-0"><IconMicOff size={13} /></span>}
                  {t.screenSharing && <span className="text-[var(--acc)] shrink-0"><IconVideo size={13} /></span>}
                </div>
              ))}
            </div>
          </aside>
        </div>

        {/* Док управления */}
        <div className="relative z-20 px-4 pb-[calc(16px+env(safe-area-inset-bottom))] pt-3 shrink-0">
          <div className="call-dock mx-auto w-fit max-w-full rounded-[28px] px-3 py-3 flex items-start justify-center gap-1 sm:gap-2 overflow-x-auto scroll-slim">
            <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
              <GlassButton variant="soft" size="lg" onClick={() => groupCalls.toggleGroupMute()}
                title={call.muted ? __t("Включить микрофон") : __t("Выключить микрофон")}
                aria-label={call.muted ? __t("Включить микрофон") : __t("Выключить микрофон")} aria-pressed={call.muted}
                className={`w-14 h-14 rounded-full flex items-center justify-center ${call.muted ? "bg-[var(--g-hover)] text-[var(--danger)]" : ""}`}>
                {call.muted ? <IconMicOff size={23} /> : <IconMic size={23} />}
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{call.muted ? __t("Вкл. звук") : __t("Микрофон")}</span>
            </div>
            <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
              <GlassButton variant="soft" size="lg" onClick={() => groupCalls.toggleGroupVideo()} disabled={!localHasVideo}
                title={call.videoOff ? __t("Включить камеру") : __t("Выключить камеру")}
                aria-label={call.videoOff ? __t("Включить камеру") : __t("Выключить камеру")} aria-pressed={call.videoOff || !localHasVideo}
                className={`w-14 h-14 rounded-full flex items-center justify-center ${call.videoOff || !localHasVideo ? "bg-[var(--g-hover)] text-[var(--danger)]" : ""}`}>
                {call.videoOff || !localHasVideo ? <IconVideoOff size={23} /> : <IconVideo size={23} />}
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{call.videoOff || !localHasVideo ? __t("Камера выкл.") : __t("Камера")}</span>
            </div>
            <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
              <GlassButton variant="soft" size="lg" onClick={() => void shareScreen()} disabled={busy}
                title={call.screenSharing ? __t("Остановить демонстрацию экрана") : __t("Демонстрация экрана")}
                aria-label={call.screenSharing ? __t("Остановить демонстрацию экрана") : __t("Демонстрация экрана")} aria-pressed={call.screenSharing}
                className={`w-14 h-14 rounded-full flex items-center justify-center ${call.screenSharing ? "!bg-[var(--acc)] !text-[var(--acc-ink)]" : ""}`}>
                <IconMonitorUp size={23} sw={1.8} />
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{call.screenSharing ? __t("Стоп экран") : __t("Экран")}</span>
            </div>
            <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
              <GlassButton variant="soft" size="lg" onClick={invite}
                title={__t("Пригласить участников")} aria-label={__t("Пригласить участников")}
                className="w-14 h-14 rounded-full flex items-center justify-center">
                <IconUsers size={23} />
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{__t("Позвать")}</span>
            </div>
            <div className="flex flex-col items-center gap-1.5 min-w-[58px]">
              <GlassButton variant="danger" size="lg" onClick={() => groupCalls.leaveGroupCall()}
                title={__t("Завершить звонок")} aria-label={__t("Завершить звонок")}
                className="w-14 h-14 rounded-full flex items-center justify-center">
                <IconClose size={24} />
              </GlassButton>
              <span className="text-[10.5px] font-bold text-white/70">{__t("Выйти")}</span>
            </div>
          </div>
        </div>
      </motion.div>
    </ModalPortal>
  );
}
