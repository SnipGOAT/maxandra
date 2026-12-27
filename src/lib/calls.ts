/**
 * Видеозвонки MAXandra — WebRTC без регистрации, аккаунтов и ключей.
 *
 * Архитектура:
 *  - WebRTC для прямого P2P-соединения (видео + аудио).
 *  - Сигнализация через существующий WebSocket сервера (call.offer/answer/ice).
 *  - Публичные ICE-серверы (без своего сервера и оплаты):
 *      TURN Metered Open Relay (публичный бесплатный релей, статические
 *      credentials) по TCP/UDP на 80/443/3478 — пробивает сети, где UDP и
 *      Google-СТАN заблокированы (актуально для РФ);
 *      несколько STUN для srflx-кандидатов (Cloudflare, sipnet, Google).
 *  - В локальном режиме (без сервера) — BroadcastChannel для сигнализации.
 *
 * ВАЖНО про публичные TURN: статические credentials (openrelayproject) —
 * best-effort и с лимитами. Если в сети пользователя релей недоступен,
 * звонки всё равно могут проходить через STUN (srflx) или в одной локальной
 * сети (host). Для стабильного продакшена рекомендуется бесплатный ключ
 * Cloudflare TURN или Metered (без оплаты, но с регистрацией) — тогда его
 * достаточно добавить первым в ICE_SERVERS.
 *
 * Диагностика: после сбора ICE в консоль печатаются типы кандидатов
 * (host/srflx/relay) — если relay отсутствует, значит TURN в этой сети
 * недоступен.
 */
import * as net from "./net";
import * as callNotifs from "./callNotifications";
import * as db from "./db";
import { startNativeScreenShare, stopNativeScreenShare, supportsNativeScreenShare } from "./screenCapture";
import { recordCallState } from "./callLog";
import { globalPlayer } from "./globalPlayer";
import { globalVideoPlayer } from "./globalVideoPlayer";

import { translate as __t } from "./i18n";

/** Публичные ICE-серверы — без ключей, без своего сервера, без оплаты. */
const ICE_SERVERS: RTCIceServer[] = [
  /* TURN Metered Open Relay: TCP 80/443 пробивают почти любой файрвол,
     UDP-варианты работают там, где UDP не резан. Один и тот же релей,
     разные транспорты — браузер сам выберет рабочий. */
  {
    urls: [
      "turn:openrelay.metered.ca:80?transport=tcp",
      "turn:openrelay.metered.ca:80",
      "turn:openrelay.metered.ca:443?transport=tcp",
      "turn:openrelay.metered.ca:443",
      "turn:openrelay.metered.ca:3478?transport=tcp",
      "turn:openrelay.metered.ca:3478",
    ],
    username: "openrelayproject",
    credential: "openrelayproject",
  },
  /* STUN для srflx-кандидатов: несколько провайдеров на случай блокировки
     одного из них (в РФ Google STUN часто недоступен). */
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.sipnet.net:3478" },
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

export type CallType = "video" | "audio";
export type CallState = "idle" | "outgoing" | "incoming" | "connected" | "ended";

export interface CallEvent {
  state: CallState;
  from?: string;
  to?: string;
  callId?: string;
  callType?: CallType;
  screenLocal?: boolean;
  screenRemote?: boolean;
}

type CallListener = (ev: CallEvent) => void;

let pc: RTCPeerConnection | null = null;
let localStream: MediaStream | null = null;
let remoteStream: MediaStream | null = null;
let currentState: CallState = "idle";
let currentCallId: string | null = null;
let currentPeerId: string | null = null;
let isCaller = false;
let listeners = new Set<CallListener>();
let callTimeout: number | null = null;
let idleTimer: number | null = null;
let bcChannel: BroadcastChannel | null = null;
let currentPeerName: string = ""; // имя собеседника
let pendingOffer: RTCSessionDescriptionInit | null = null; // сохранённый offer для входящего звонка
let currentCallType: CallType = "video"; // тип текущего звонка
let videoSender: RTCRtpSender | null = null;
let screenSender: RTCRtpSender | null = null;
let screenStream: MediaStream | null = null;
let cameraTrack: MediaStreamTrack | null = null;
let localScreenActive = false;
let remoteScreenActive = false;
/* Удалённые потоки раздельно: камера+звук и демонстрация экрана. */
let remoteScreenStream: MediaStream | null = null;
let remoteCameraStreamId = "";
let remoteScreenStreamId = "";
let remoteVideoOff = false;
const remoteTrackStreamIds = new Map<string, string>();
let negotiating = false;
let negotiationPending = false;
let ignoreNegotiationUntil = 0;
/* ICE-кандидаты, пришедшие до создания pc / установки remoteDescription.
   Без буфера они терялись (pc?.addIceCandidate молча игнорировался) —
   в сетях, где нужен именно relay-кандидат, звонок не соединялся. */
let pendingIce: RTCIceCandidateInit[] = [];
/* Perfect negotiation для 1:1 (демонстрация экрана с обеих сторон): при коллизии
   offer'ов вежливая сторона откатывает свой offer, невежливая игнорирует чужой. */
let polite = false;
let triggerNegotiation: (() => void) | null = null;
let acceptInFlight = false;
/* Последний собеседник звонка: cleanup() очищает currentPeerId раньше notify("idle"). */
let activeLogPeerId = "";

function flushPendingIce(): void {
  if (!pc || !pc.remoteDescription) return;
  const buffered = pendingIce;
  pendingIce = [];
  for (const cand of buffered) {
    void pc.addIceCandidate(new RTCIceCandidate(cand)).catch((e) => {
      console.error(`[call] Error adding buffered ICE candidate:`, e);
    });
  }
}

function notify(state: CallState, extra?: Partial<CallEvent>) {
  console.log(`[call] notify() state: ${state}`, extra);
  currentState = state;
  /* Журнал недавних звонков для экрана «Контакты». */
  const logPeerId = String(extra?.from ?? currentPeerId ?? "");
  if (logPeerId || activeLogPeerId) {
    if (logPeerId) activeLogPeerId = logPeerId;
    recordCallState(state, {
      callId: String(extra?.callId ?? currentCallId ?? ""),
      peerId: activeLogPeerId || logPeerId,
      peerName: currentPeerName,
      callType: extra?.callType ?? currentCallType,
    }, db.getCurrentUser());
  }
  const ev: CallEvent = { state, ...extra };
  listeners.forEach((fn) => {
    try {
      console.log(`[call] Calling listener for state: ${state}`);
      fn(ev);
    } catch (e) {
      console.error(`[call] Error in call listener:`, e);
    }
  });
}

/** Подписка на события звонка. */
export function onCallEvent(fn: CallListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Локальный поток (камера + микрофон). */
export function getLocalStream(): MediaStream | null { return localStream; }
/** Удалённый поток (видео + аудио собеседника). */
export function getRemoteStream(): MediaStream | null { return remoteStream; }
/** Текущее состояние звонка. */
export function getCallState(): CallState { return currentState; }
/** ID текущего звонка. */
export function getCurrentCallId(): string | null { return currentCallId; }
/** ID собеседника в текущем звонке. */
export function getCurrentPeerId(): string | null { return currentPeerId; }
/** Имя собеседника. */
export function getCurrentPeerName(): string { return currentPeerName; }
/** Тип текущего звонка (video/audio). */
export function getCallType(): CallType { return currentCallType; }
/** Идёт ли сейчас демонстрация экрана с этого устройства. */
export function isScreenSharing(): boolean { return localScreenActive; }
/** Показывает ли собеседник свой экран. */
export function isRemoteScreenSharing(): boolean { return remoteScreenActive; }
/** Локальный поток демонстрации экрана (для превью). */
export function getScreenStream(): MediaStream | null { return screenStream; }
/** Удалённый поток камеры (с аудио) — для плитки камеры собеседника. */
export function getRemoteCameraStream(): MediaStream | null { return remoteStream; }
/** Удалённый поток демонстрации экрана (отдельно от камеры). */
export function getRemoteScreenStream(): MediaStream | null { return remoteScreenStream; }
export function isRemoteVideoOff(): boolean { return remoteVideoOff; }

/** Инициализация модуля — подписка на входящие сигнальные сообщения. */
export function initCalls(): void {
  /* BroadcastChannel для локального режима */
  if (typeof BroadcastChannel !== "undefined") {
    bcChannel = new BroadcastChannel("maxandra-calls");
    bcChannel.onmessage = (ev: MessageEvent) => {
      const d = ev.data as Record<string, unknown> | null;
      if (d && d.t === "call") handleSignal(d);
    };
  }
  
  // Инициализация уведомлений
  callNotifs.initCallNotifications().catch(() => undefined);
  
  // Регистрируем обработчик сигналов из WebSocket СРАЗУ при инициализации
  ensureSignalHandler();
}

/** Отправка сигнального сообщения через WebSocket или BroadcastChannel. */
function sendSignal(to: string, data: unknown, callId: string): void {
  console.log(`[call] Sending signal to ${to}, callId: ${callId}, type:`, typeof data === "object" && data ? (data as any).type : "unknown");
  
  // Сериализация SDP данных для отправки
  let serializedData: unknown = data;
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    console.log(`[call] sendSignal: obj.callType = ${obj.callType}, obj.sdp type = ${typeof obj.sdp}`);
    
    // RTCSessionDescription имеет type и sdp (строку)
    if (obj.type && typeof obj.sdp === "string" && obj.sdp.startsWith("v=0")) {
      // Это RTCSessionDescription в строковом формате (SDP-line)
      serializedData = {
        type: String(obj.type),
        sdp: obj.sdp,
        callType: obj.callType as string | undefined,
      };
      console.log(`[call] sendSignal: serialized SDP string with callType = ${(serializedData as Record<string, unknown>).callType}`);
    } else if (obj.type && obj.sdp && typeof obj.sdp === "object") {
      // Это RTCSessionDescription в формате объекта — сериализуем
      serializedData = {
        type: String(obj.type),
        sdp: JSON.stringify(obj.sdp),
        callType: obj.callType as string | undefined,
      };
      console.log(`[call] sendSignal: serialized SDP object with callType = ${(serializedData as Record<string, unknown>).callType}`);
    } else if (obj.type && obj.sdp) {
      // Уже сериализовано или другой формат
      serializedData = data;
    }
  }
  
  const msg = { t: "call", to, data: serializedData, callId };
  if (net.isServer()) {
    console.log(`[call] Using WebSocket for signal delivery`);
    net.rtCall(to, msg);
  } else {
    console.log(`[call] Using BroadcastChannel for signal delivery`);
    bcChannel?.postMessage(msg);
  }
}

/** Десериализация SDP данных при получении */
function deserializeSDPData(data: unknown): unknown {
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    
    // Формат 1: sdp — объект { type: "offer", sdp: "v=0..." }
    // (WebSocket автоматически десериализует JSON)
    if (obj.type && obj.sdp && typeof obj.sdp === "object") {
      // Это десериализованный RTCSessionDescription — возвращаем как есть
      return {
        type: String(obj.type),
        sdp: obj.sdp,
        callType: obj.callType as CallType | undefined,
      };
    }
    
    // Формат 2: sdp — строка JSON '{"type":"offer","sdp":"v=0..."}'
    if (obj.type && obj.sdp && typeof obj.sdp === "string" && obj.sdp.startsWith("{")) {
      try {
        const parsed = JSON.parse(obj.sdp);
        return {
          type: String(obj.type),
          sdp: parsed.sdp as string,
          callType: obj.callType as CallType | undefined,
        };
      } catch {
        return data;
      }
    }
    
    // Формат 3: sdp — SDP-строка "v=0\r\no=- ..."
    if (obj.type && obj.sdp && typeof obj.sdp === "string" && obj.sdp.startsWith("v=0")) {
      return {
        type: String(obj.type),
        sdp: obj.sdp as string,
        callType: obj.callType as CallType | undefined,
      };
    }
  }
  return data;
}

/** Загрузка имени пользователя по ID. */
async function loadPeerName(peerId: string): Promise<string> {
  try {
    const user = db.getUser(peerId);
    return user ? db.displayName(user) : __t("Абонент");
  } catch {
    return __t("Абонент");
  }
}

/* Раскладывает удалённую видеодорожку в поток камеры или экрана по streamId. */
function attachRemoteTrack(track: MediaStreamTrack, streamId: string): void {
  if (!track) return;
  if (streamId) remoteTrackStreamIds.set(track.id, streamId);
  const sid = streamId || remoteTrackStreamIds.get(track.id) || "";
  const isScreen = track.kind === "video" && !!remoteScreenStreamId && sid === remoteScreenStreamId;
  if (isScreen) {
    if (!remoteScreenStream) remoteScreenStream = new MediaStream();
    if (!remoteScreenStream.getTracks().some((t) => t.id === track.id)) remoteScreenStream.addTrack(track);
    if (remoteStream?.getTracks().some((t) => t.id === track.id)) { try { remoteStream.removeTrack(track); } catch { /* noop */ } }
  } else {
    if (!remoteStream) remoteStream = new MediaStream();
    if (!remoteStream.getTracks().some((t) => t.id === track.id)) remoteStream.addTrack(track);
    if (track.kind === "video" && remoteScreenStream?.getTracks().some((t) => t.id === track.id)) {
      try { remoteScreenStream.removeTrack(track); } catch { /* noop */ }
    }
  }
}
function reassignRemoteVideoTracks(): void {
  if (!remoteStream) return;
  for (const t of [...remoteStream.getVideoTracks()]) {
    const sid = remoteTrackStreamIds.get(t.id) || "";
    if (remoteScreenStreamId && sid === remoteScreenStreamId) attachRemoteTrack(t, sid);
  }
}

/** Обработка входящего сигнального сообщения. */
async function handleSignal(d: Record<string, unknown>): Promise<void> {
  console.log(`[call] Received signal:`, d);
  const from = String(d.from ?? "");
  let data = d.data as Record<string, unknown> | null;
  const callId = String(d.callId ?? "");
  if (!data || !from) {
    console.warn(`[call] Invalid signal: missing data or from`);
    return;
  }
  
  // Десериализация SDP данных
  data = deserializeSDPData(data) as Record<string, unknown>;
  console.log(`[call] Processing signal: type=${data.type}, from=${from}, callId=${callId}`);
  
  // Защита от обработки сигналов от текущего пользователя и заблокированных
  if (from === db.getCurrentUser()) {
    console.log(`[call] Ignoring signal from self: ${from}`);
    return;
  }
  if (db.isBlocked(String(db.getCurrentUser() || ""), from)) {
    console.log(`[call] Ignoring signal from blocked user: ${from}`);
    return;
  }

  if (data.type === "offer") {
    /* Повторное согласование (renegotiation) во время активного звонка —
       например, абонент на аудиозвонке включает демонстрацию экрана. */
    if (currentState === "connected" && callId === currentCallId && pc) {
      const renegSdp = typeof data.sdp === "object" ? (data.sdp as RTCSessionDescriptionInit).sdp : (data.sdp as string);
      if (data.cameraStreamId) remoteCameraStreamId = String(data.cameraStreamId);
      void (async () => {
        let rolledBack = false;
        try {
          if (pc!.signalingState === "have-local-offer") {
            /* Коллизия offer'ов: невежливая сторона ждёт, вежливая откатывает свой. */
            if (!polite) return;
            await pc!.setLocalDescription({ type: "rollback" });
            rolledBack = true;
          } else if (pc!.signalingState !== "stable") {
            return;
          }
          ignoreNegotiationUntil = Date.now() + 600;
          await pc!.setRemoteDescription(new RTCSessionDescription({ type: "offer", sdp: renegSdp }));
          flushPendingIce();
          const answer = await pc!.createAnswer();
          await pc!.setLocalDescription(answer);
          if (currentPeerId && currentCallId) {
            sendSignal(currentPeerId, { type: "answer", sdp: pc!.localDescription ?? answer, callType: currentCallType, cameraStreamId: localStream?.id }, currentCallId);
          }
          /* После отката локальные добавленные дорожки (свой screen share)
             нужно пересогласовать заново. */
          if (rolledBack) {
            ignoreNegotiationUntil = 0;
            triggerNegotiation?.();
          }
        } catch (e) {
          console.error(`[call] Renegotiation offer handling failed:`, e);
        }
      })();
      return;
    }
    /* Входящий звонок */
    if (currentState !== "idle") {
      /* Уже в звонке — отклоняем */
      sendSignal(from, { type: "reject", reason: "busy" }, callId);
      return;
    }
    currentPeerId = from;
    currentCallId = callId;
    pendingIce = [];
    isCaller = false;
    polite = String(db.getCurrentUser() || "") > String(from);
    currentCallType = (data.callType as CallType) || "video";
    if (data.cameraStreamId) remoteCameraStreamId = String(data.cameraStreamId);
    console.log(`[call] Call type from signal: ${data.callType}, set to: ${currentCallType}`);
    
    // Сохраняем offer для использования в acceptCall()
    // data.sdp может быть объектом { type, sdp } или строкой "v=0..."
    const sdpValue = (typeof data.sdp === "object") 
      ? (data.sdp as RTCSessionDescriptionInit).sdp 
      : (data.sdp as string);
    pendingOffer = { type: data.type as RTCSdpType, sdp: sdpValue };
    console.log(`[call] Saved incoming offer for call ${callId}, type=${currentCallType}, sdp starts with: ${String(sdpValue).substring(0, 10)}`);
    
    // Загрузить имя собеседника
    currentPeerName = await loadPeerName(from);
    
    notify("incoming", { from, callId, callType: currentCallType });
    
    // Показать уведомление
    await callNotifs.showCallNotification(currentPeerName, callId, from);
    
    /* авто-сброс через 45 секунд без ответа */
    if (callTimeout) window.clearTimeout(callTimeout);
    callTimeout = window.setTimeout(() => {
      if (currentState === "incoming") {
        sendSignal(from, { type: "reject", reason: "timeout" }, callId);
        notify("idle");
        cleanup();
      }
    }, 45000);
    return;
  }

  if (data.type === "answer") {
    if ((currentState !== "outgoing" && currentState !== "connected") || callId !== currentCallId) {
      console.log(`[call] Ignoring answer: state=${currentState}, callId=${callId}, currentCallId=${currentCallId}`);
      return;
    }
    console.log(`[call] Received answer, setting remote description`);
    /* Устаревший/лишний answer (например, от проигравшего glare offer'а) игнорируем. */
    if (!pc || pc.signalingState !== "have-local-offer") {
      console.log(`[call] Ignoring answer: signalingState=${pc?.signalingState}`);
      return;
    }
    // data — это { type: "answer", sdp: "...", callType: ... }
    void pc?.setRemoteDescription(new RTCSessionDescription({
      type: data.type as RTCSdpType,
      sdp: data.sdp as string,
    }))
      .then(() => {
        console.log(`[call] Remote description (answer) set successfully`);
        if (data.cameraStreamId) remoteCameraStreamId = String(data.cameraStreamId);
        flushPendingIce();
        reassignRemoteVideoTracks();
      })
      .catch((e) => {
        console.error(`[call] Error setting remote description (answer):`, e);
      });
    return;
  }

  if (data.type === "screen") {
    if (callId !== currentCallId) return;
    remoteScreenActive = Boolean(data.active);
    if (remoteScreenActive) {
      if (data.streamId) remoteScreenStreamId = String(data.streamId);
      reassignRemoteVideoTracks();
    } else {
      remoteScreenStreamId = "";
      if (remoteScreenStream) {
        for (const t of [...remoteScreenStream.getTracks()]) { try { remoteScreenStream.removeTrack(t); } catch { /* noop */ } }
      }
      remoteScreenStream = null;
    }
    if (currentState === "connected") notify("connected", { screenLocal: localScreenActive, screenRemote: remoteScreenActive });
    return;
  }
  if (data.type === "video") {
    if (callId !== currentCallId) return;
    remoteVideoOff = data.enabled === false;
    if (currentState === "connected") notify("connected", { screenLocal: localScreenActive, screenRemote: remoteScreenActive });
    return;
  }

  if (data.type === "ice") {
    if (callId !== currentCallId) {
      console.log(`[call] Ignoring ICE: callId=${callId}, currentCallId=${currentCallId}`);
      return;
    }
    console.log(`[call] Received ICE candidate`);
    const candidate = data.candidate as RTCIceCandidateInit;
    if (pc && pc.remoteDescription) {
      void pc.addIceCandidate(new RTCIceCandidate(candidate)).catch((e) => {
        console.error(`[call] Error adding ICE candidate:`, e);
      });
    } else {
      /* pc ещё нет (звонящему ответят позже) или remoteDescription не установлен —
         буферизуем и применим после setRemoteDescription/offer. */
      pendingIce.push(candidate);
    }
    return;
  }

  if (data.type === "reject" || data.type === "end") {
    if (callId !== currentCallId && data.type === "end") return;
    if (data.type === "reject" && callId !== currentCallId) return;
    notify("ended", { from });
    cleanup();
    return;
  }
}

/** Регистрация обработчика сигналов из WebSocket (вызывается из net.ts). */
let signalHandlerRegistered = false;
export function ensureSignalHandler(): void {
  if (signalHandlerRegistered) {
    console.log(`[call] Signal handler already registered`);
    return;
  }
  signalHandlerRegistered = true;
  console.log(`[call] Registering signal handler`);
  net.addCallHandler((msg: Record<string, unknown>) => {
    if (msg.t === "call") void handleSignal(msg);
  });
}

function createPeerConnection(): RTCPeerConnection {
  const config: RTCConfiguration = { iceServers: ICE_SERVERS };
  pc = new RTCPeerConnection(config);
  remoteStream = new MediaStream();
  let localNegotiating = false;
  let pendingNegotiation = false;

  const runNegotiation = async () => {
    if (!pc || currentState !== "connected" || !currentPeerId || !currentCallId) { localNegotiating = false; return; }
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (currentPeerId && currentCallId && currentState === "connected") {
        sendSignal(currentPeerId, { type: "offer", sdp: pc.localDescription ?? offer, callType: currentCallType, cameraStreamId: localStream?.id }, currentCallId);
      }
    } catch (e) {
      console.error("[call] Renegotiation offer failed:", e);
    } finally {
      localNegotiating = false;
      if (pendingNegotiation) {
        pendingNegotiation = false;
        if (pc && currentState === "connected") { localNegotiating = true; void runNegotiation(); }
      }
    }
  };
  const startNegotiation = () => {
    if (currentState !== "connected") return;
    if (Date.now() < ignoreNegotiationUntil) return;
    if (localNegotiating) { pendingNegotiation = true; return; }
    localNegotiating = true;
    void runNegotiation();
  };
  pc.onnegotiationneeded = startNegotiation;
  triggerNegotiation = startNegotiation;

  /* Диагностика ICE: типы собранных кандидатов (host/srflx/relay).
     Если relay не появился — публичный TURN в этой сети недоступен
     (полезно при отладке звонков в сетях с блокировками). */
  const iceTypes = new Set<string>();
  pc.onicegatheringstatechange = () => {
    console.log(`[call] ICE gathering: ${pc?.iceGatheringState}`);
  };

  pc.ontrack = (ev: RTCTrackEvent) => {
    console.log(`[call] Remote track received: ${ev.track.kind}`);
    /* Дорожки раскладываются по потокам: камера/звук — remoteStream,
       демонстрация экрана — remoteScreenStream (по streamId из msid). */
    const sid = ev.streams?.[0]?.id || "";
    attachRemoteTrack(ev.track, sid);
    console.log(`[call] Remote camera tracks: video=${remoteStream?.getVideoTracks().length ?? 0}, audio=${remoteStream?.getAudioTracks().length ?? 0}, screen=${remoteScreenStream?.getVideoTracks().length ?? 0}`);
    notify("connected", { screenLocal: localScreenActive, screenRemote: remoteScreenActive });
  };

  pc.onicecandidate = (ev: { candidate: RTCIceCandidate | null }) => {
    if (ev.candidate?.type) iceTypes.add(ev.candidate.type);
    if (!ev.candidate) {
      console.log(`[call] ICE candidates gathered: ${[...iceTypes].join(", ") || __t("нет")}`);
    }
    if (ev.candidate && currentPeerId && currentCallId) {
      console.log(`[call] ICE candidate ready, sending to ${currentPeerId}`);
      sendSignal(currentPeerId, { type: "ice", candidate: ev.candidate.toJSON() }, currentCallId);
    }
  };

  pc.onconnectionstatechange = () => {
    const st = pc?.connectionState;
    console.log(`[call] Connection state changed: ${st}`);
    if (st === "connected") {
      console.log(`[call] ✅ WebRTC connection established!`);
    }
    if (st === "failed" || st === "disconnected") {
      /* даём секунду на восстановление, потом завершаем */
      window.setTimeout(() => {
        if (pc && (pc.connectionState === "failed" || pc.connectionState === "disconnected")) {
          console.log(`[call] Connection failed/disconnected, ending call`);
          endCall();
        }
      }, 3000);
    }
  };

  return pc;
}

function cleanup(): void {
  if (callTimeout) { window.clearTimeout(callTimeout); callTimeout = null; }
  /* Уведомление «входящий звонок» не должно висеть после конца звонка. */
  if (currentCallId) void callNotifs.cancelCallNotification(currentCallId);
  localStream?.getTracks().forEach((t) => t.stop());
  localStream = null;
  screenStream?.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
  void stopNativeScreenShare();
  screenStream = null;
  videoSender = null;
  screenSender = null;
  cameraTrack = null;
  localScreenActive = false;
  remoteScreenActive = false;
  remoteScreenStream = null;
  remoteScreenStreamId = "";
  remoteCameraStreamId = "";
  remoteVideoOff = false;
  remoteTrackStreamIds.clear();
  negotiating = false;
  negotiationPending = false;
  ignoreNegotiationUntil = 0;
  remoteStream = null;
  pendingOffer = null;
  pendingIce = [];
  currentCallType = "video";
  pc?.close();
  pc = null;
  currentCallId = null;
  currentPeerId = null;
  currentPeerName = "";
  isCaller = false;
  polite = false;
  triggerNegotiation = null;
  if (currentState !== "ended") notify("idle");
  else {
    if (idleTimer) window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => { idleTimer = null; notify("idle"); }, 2500);
  }
  activeLogPeerId = "";
}

/** Закрыть экран «Звонок завершён» и сразу разрешить новый звонок. */
export function dismissEnded(): void {
  if (idleTimer) { window.clearTimeout(idleTimer); idleTimer = null; }
  if (currentState === "ended") notify("idle");
}

/** Инициировать исходящий звонок. */
export async function startCall(myId: string, peerId: string, callType: CallType = "video"): Promise<void> {
  console.log(`[call] Starting call: me=${myId}, peer=${peerId}, type=${callType}`);
  globalPlayer.pause();
  globalVideoPlayer.close();
  
  // Защита от двойного вызова
  if (currentState === "ended") dismissEnded();
  if (currentState !== "idle") {
    console.warn(`[call] Cannot start call: current state is ${currentState}`);
    return;
  }
  if (isCaller) {
    console.warn(`[call] Call already initiated by this user, skipping`);
    return;
  }
  
  ensureSignalHandler();
  currentPeerId = peerId;
  const startedCallId = myId + "-" + Date.now();
  currentCallId = startedCallId;
  isCaller = true;
  polite = String(myId) > String(peerId);
  currentCallType = callType;
  
  // Загрузить имя собеседника
  currentPeerName = await loadPeerName(peerId);
  console.log(`[call] Peer name: ${currentPeerName}`);
  
  notify("outgoing", { to: peerId, callId: currentCallId, callType });

  /* таймаут — если никто не ответил за 45 секунд, сбрасываем */
  callTimeout = window.setTimeout(() => {
    if (currentState === "outgoing") {
      sendSignal(peerId, { type: "end" }, currentCallId!);
      notify("ended");
      cleanup();
    }
  }, 45000);

  const mediaConstraints: MediaStreamConstraints = callType === "video"
    ? {
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: true,
      }
    : { audio: true };

  let acquired: MediaStream | null = null;
  try {
    acquired = await navigator.mediaDevices.getUserMedia(mediaConstraints);
  } catch {
    /* фолбэк — только аудио если видео недоступно */
    if (callType === "video") {
      try {
        acquired = await navigator.mediaDevices.getUserMedia({ audio: true });
        console.log(`[call] Video unavailable, falling back to audio-only`);
      } catch {
        notify("idle");
        cleanup();
        throw new Error(__t("Нет доступа к камере и микрофону"));
      }
    } else {
      notify("idle");
      cleanup();
      throw new Error(__t("Нет доступа к микрофону"));
    }
  }

  /* Пока висел системный запрос доступа к камере/микрофону, пользователь мог
     отменить звонок или сработал таймаут — не отправляем offer в пустоту. */
  if (getCallState() !== "outgoing" || currentCallId !== startedCallId) {
    acquired?.getTracks().forEach((t) => t.stop());
    return;
  }
  localStream = acquired!;

  /* Пуш о звонке — страховка для тех, у кого приложение в фоне: там WebSocket
     может быть недоступен и offer просто не дойдёт. Отправляем только после
     успешного доступа к микрофону/камере, иначе получатель звонил бы в пустоту. */
  let callBlockedReason: string | null = null;
  try {
    const token = net.getToken();
    if (token) {
      const res = await fetch((net.getApiBase() || window.location.origin) + "/api/call-notify", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(await net.csrfHeaders()) },
        body: JSON.stringify({ userId: peerId, callId: currentCallId }),
      });
      if (!res.ok && res.status >= 400 && res.status < 500) {
        let msg = "";
        try { msg = String(((await res.json()) as { error?: string }).error || ""); } catch { /* noop */ }
        callBlockedReason = res.status === 404 ? __t("Пользователь не найден") : res.status === 403 ? __t("Звонок недоступен: нет общего чата или дружбы") : (msg || __t("Звонок недоступен"));
      }
    }
  } catch { /* звонок важнее пуша */ }
  if (callBlockedReason) {
    cleanup();
    throw new Error(callBlockedReason);
  }

  const conn = createPeerConnection();
  localStream.getTracks().forEach((t) => conn.addTrack(t, localStream!));
  videoSender = conn.getSenders().find((s) => s.track?.kind === "video") ?? null;
  cameraTrack = localStream.getVideoTracks()[0] ?? null;

  const offer = await conn.createOffer({ offerToReceiveVideo: callType === "video", offerToReceiveAudio: true });
  await conn.setLocalDescription(offer);
  console.log(`[call] Created and set local offer`);
  sendSignal(peerId, { type: "offer", sdp: offer, callType }, currentCallId);
  console.log(`[call] Offer sent to ${peerId}`);
}

/** Инициировать исходящий аудиозвонок. */
export async function startAudioCall(myId: string, peerId: string): Promise<void> {
  return startCall(myId, peerId, "audio");
}

/** Принять входящий звонок (single-flight: двойной тап не запускает второй getUserMedia). */
export async function acceptCall(): Promise<void> {
  if (acceptInFlight) return;
  acceptInFlight = true;
  try { await acceptCallInner(); } finally { acceptInFlight = false; }
}
async function acceptCallInner(): Promise<void> {
  globalPlayer.pause();
  globalVideoPlayer.close();
  if (currentState !== "incoming" || !currentPeerId || !currentCallId) return;
  if (callTimeout) { window.clearTimeout(callTimeout); callTimeout = null; }
  void callNotifs.cancelCallNotification(currentCallId);

  // Проверяем, что есть offer
  if (!pendingOffer) {
    console.error(`[call] No pending offer for incoming call`);
    sendSignal(currentPeerId, { type: "reject", reason: "no_offer" }, currentCallId);
    notify("idle");
    cleanup();
    return;
  }
  const acceptedPeerId = currentPeerId;
  const acceptedCallId = currentCallId;
  polite = String(db.getCurrentUser() || "") > String(acceptedPeerId);

  const mediaConstraints: MediaStreamConstraints = currentCallType === "video"
    ? {
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
        audio: true,
      }
    : { audio: true };

  try {
    localStream = await navigator.mediaDevices.getUserMedia(mediaConstraints);
  } catch {
    /* фолбэк — только аудио если видео недоступно */
    if (currentCallType === "video") {
      try {
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        console.log(`[call] Video unavailable, falling back to audio-only`);
      } catch {
        sendSignal(currentPeerId, { type: "reject", reason: "media" }, currentCallId);
        notify("idle");
        cleanup();
        return;
      }
    } else {
      sendSignal(currentPeerId, { type: "reject", reason: "media" }, currentCallId);
      notify("idle");
      cleanup();
      return;
    }
  }

  /* Звонок могли отменить, пока ждали разрешения на камеру/микрофон. */
  if (getCallState() !== "incoming" || currentCallId !== acceptedCallId || currentPeerId !== acceptedPeerId) {
    localStream?.getTracks().forEach((t) => t.stop());
    localStream = null;
    return;
  }

  console.log(`[call] Creating peer connection and setting remote description`);
  const conn = createPeerConnection();
  localStream.getTracks().forEach((t) => conn.addTrack(t, localStream!));
  videoSender = conn.getSenders().find((s) => s.track?.kind === "video") ?? null;
  cameraTrack = localStream.getVideoTracks()[0] ?? null;

  // Устанавливаем удалённое описание (offer от звонящего)
  // pendingOffer уже десериализован в handleSignal как { type, sdp }
  console.log(`[call] pendingOffer type:`, typeof pendingOffer, pendingOffer);
  console.log(`[call] pendingOffer.sdp type:`, typeof pendingOffer?.sdp);
  console.log(`[call] pendingOffer.sdp starts with:`, String(pendingOffer?.sdp).substring(0, 10));
  
  try {
    await conn.setRemoteDescription(new RTCSessionDescription(pendingOffer!));
    console.log(`[call] Remote description (offer) set successfully`);
    flushPendingIce();
  } catch (e) {
    console.error(`[call] Error setting remote description:`, e);
    console.error(`[call] pendingOffer content:`, pendingOffer);
    sendSignal(currentPeerId, { type: "reject", reason: "sdp_error" }, currentCallId);
    notify("idle");
    cleanup();
    return;
  }

  // Создаём ответ (answer)
  console.log(`[call] Creating answer`);
  const answer = await conn.createAnswer();
  await conn.setLocalDescription(answer);
  console.log(`[call] Answer created and set locally`);
  
  sendSignal(currentPeerId, { type: "answer", sdp: answer, callType: currentCallType, cameraStreamId: localStream?.id }, currentCallId);
  console.log(`[call] Answer sent to ${currentPeerId}`);
  
  notify("connected", { screenLocal: localScreenActive, screenRemote: remoteScreenActive });
}

/** Включить демонстрацию экрана (вкладки/окна на ПК или всего экрана на телефоне). */
export async function startScreenShare(): Promise<void> {
  if (currentState !== "connected" || !pc || !currentPeerId || !currentCallId) {
    throw new Error(__t("Звонок не активен"));
  }
  if (localScreenActive || screenStream) return;
  const md = navigator.mediaDevices as MediaDevices & { getDisplayMedia?: (constraints?: DisplayMediaStreamOptions) => Promise<MediaStream> };
  let stream: MediaStream;
  if (typeof md?.getDisplayMedia === "function") {
    stream = await md.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
  } else if (supportsNativeScreenShare()) {
    /* Android WebView без getDisplayMedia: нативный MediaProjection → canvas.captureStream. */
    const native = await startNativeScreenShare();
    if (!native) throw new Error(__t("Демонстрация экрана не поддерживается на этом устройстве"));
    stream = native;
  } else {
    throw new Error(__t("Демонстрация экрана не поддерживается на этом устройстве"));
  }
  const track = stream.getVideoTracks()[0];
  if (!track || getCallState() !== "connected" || !pc || !currentCallId) {
    stream.getTracks().forEach((t) => t.stop());
    if (!track) throw new Error(__t("Не удалось захватить экран"));
    throw new Error(__t("Звонок не активен"));
  }
  screenStream = stream;
  track.addEventListener("ended", () => { stopScreenShare(); });
  /* Камеру НЕ подменяем: экран идёт отдельной видеодорожкой в собственном потоке,
     поэтому собеседник одновременно видит и камеру, и демонстрацию.
     addTrack запускает пересогласование (onnegotiationneeded → offer/answer). */
  screenSender = pc.addTrack(track, stream);
  localScreenActive = true;
  sendSignal(currentPeerId, { type: "screen", active: true, streamId: stream.id }, currentCallId);
  notify("connected", { screenLocal: true, screenRemote: remoteScreenActive });
}

/** Остановить демонстрацию экрана и вернуть камеру (если это видеозвонок). */
export function stopScreenShare(): void {
  if (!localScreenActive && !screenStream) return;
  try { screenStream?.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
  void stopNativeScreenShare();
  screenStream = null;
  localScreenActive = false;
  if (screenSender && pc) {
    try { pc.removeTrack(screenSender); } catch { /* noop */ }
    screenSender = null;
  }
  if (currentPeerId && currentCallId && currentState === "connected") {
    sendSignal(currentPeerId, { type: "screen", active: false }, currentCallId);
    notify("connected", { screenLocal: false, screenRemote: remoteScreenActive });
  }
}

/** Отклонить входящий звонок. */
export function rejectCall(): void {
  if (currentState !== "incoming" || !currentPeerId || !currentCallId) return;
  sendSignal(currentPeerId, { type: "reject", reason: "declined" }, currentCallId);
  notify("idle");
  cleanup();
}

/** Завершить активный звонок (исходящий или подключённый). */
export function endCall(): void {
  if (!currentPeerId || !currentCallId) { cleanup(); return; }
  sendSignal(currentPeerId, { type: "end" }, currentCallId);
  notify("ended");
  cleanup();
}

/** Принудительно завершить любой активный/входящий звонок (выход, смена аккаунта). */
export function cancelActiveCall(): void {
  if (currentState === "incoming") { rejectCall(); return; }
  if (currentState === "outgoing" || currentState === "connected") { endCall(); return; }
  cleanup();
}

/** Включить/выключить микрофон. */
export function toggleMute(): boolean {
  console.log(`[call] toggleMute() called, localStream:`, !!localStream);
  if (!localStream) return false;
  const track = localStream.getAudioTracks()[0];
  console.log(`[call] Audio track:`, !!track);
  if (!track) return false;
  track.enabled = !track.enabled;
  console.log(`[call] Microphone ${track.enabled ? 'enabled' : 'muted'}`);
  return !track.enabled; // true = замьючено
}

/** Включить/выключить видео. */
export function toggleVideo(): boolean {
  console.log(`[call] toggleVideo() called, localStream:`, !!localStream);
  if (!localStream) return false;
  const track = localStream.getVideoTracks()[0];
  console.log(`[call] Video track:`, !!track);
  if (!track) return false;
  track.enabled = !track.enabled;
  console.log(`[call] Video ${track.enabled ? 'enabled' : 'disabled'}`);
  if (currentPeerId && currentCallId && currentState === "connected") {
    sendSignal(currentPeerId, { type: "video", enabled: track.enabled }, currentCallId);
  }
  return !track.enabled; // true = выключено
}

/** Переключить камеру (только для мобильных — facingMode). */
export async function switchCamera(): Promise<void> {
  if (!localStream) return;
  const videoTrack = localStream.getVideoTracks()[0];
  if (!videoTrack) return;
  const sender = pc?.getSenders().find((s) => s.track === videoTrack);
  if (!sender) return;
  const newFacing = videoTrack.getSettings().facingMode === "user" ? "environment" : "user";
  const localAtStart = localStream;
  const callIdAtStart = currentCallId;
  let newTrack: MediaStreamTrack | undefined;
  try {
    const newStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: newFacing }, audio: false });
    newTrack = newStream.getVideoTracks()[0];
    if (!newTrack) return;
    if (currentCallId !== callIdAtStart || localStream !== localAtStart) { newTrack.stop(); return; }
    await sender.replaceTrack(newTrack);
    cameraTrack = newTrack;
    videoTrack.stop();
    localStream.removeTrack(videoTrack);
    localStream.addTrack(newTrack);
  } catch { newTrack?.stop(); }
}
