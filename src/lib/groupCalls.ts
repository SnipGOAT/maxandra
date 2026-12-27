/**
 * Групповые звонки MAXandra (mesh WebRTC, Discord-подобный экран).
 * Каждый участник держит соединение с каждым (до 8 человек комфортно).
 * Сигнализация идёт через существующий WebSocket (t:"call" с chatId) —
 * сервер проверяет членство отправителя и получателя в группе.
 */
import { useSyncExternalStore } from "react";
import * as net from "./net";
import * as db from "./db";
import { startNativeScreenShare, stopNativeScreenShare, supportsNativeScreenShare } from "./screenCapture";
import { globalPlayer } from "./globalPlayer";
import { globalVideoPlayer } from "./globalVideoPlayer";

import { translate as __t } from "./i18n";

export type GroupCallType = "audio" | "video";
export type GroupCallStatus = "idle" | "incoming" | "connected";

export interface GroupParticipant {
  userId: string;
  name: string;
  avatar: string | null;
  videoAvatar: string | null;
  stream: MediaStream | null;
  screenStream: MediaStream | null;
  muted: boolean;
  videoOff: boolean;
  screenSharing: boolean;
  connected: boolean;
}

export interface GroupCallSnapshot {
  status: GroupCallStatus;
  chatId: string | null;
  chatTitle: string;
  callId: string | null;
  callType: GroupCallType;
  incomingFrom: string | null;
  incomingName: string;
  incomingCallType: GroupCallType;
  participants: Record<string, GroupParticipant>;
  localStream: MediaStream | null;
  localScreenStream: MediaStream | null;
  muted: boolean;
  videoOff: boolean;
  screenSharing: boolean;
}

const ICE_SERVERS: RTCIceServer[] = [
  {
    urls: [
      "turn:openrelay.metered.ca:80",
      "turn:openrelay.metered.ca:443",
      "turn:openrelay.metered.ca:443?transport=tcp",
      "turn:openrelay.metered.ca:3478?transport=tcp",
      "turn:openrelay.metered.ca:3478",
    ],
    username: "openrelayproject",
    credential: "openrelayproject",
  },
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.sipnet.net:3478" },
  { urls: "stun:stun.l.google.com:19302" },
];

const INITIAL: GroupCallSnapshot = {
  status: "idle", chatId: null, chatTitle: "", callId: null, callType: "video",
  incomingFrom: null, incomingName: "", incomingCallType: "video",
  participants: {}, localStream: null, localScreenStream: null,
  muted: false, videoOff: false, screenSharing: false,
};

let snapshot: GroupCallSnapshot = INITIAL;
const listeners = new Set<() => void>();
let initialized = false;
let incomingTimer: number | null = null;
let mediaPending = false;

function emit(): void {
  const next: Record<string, GroupParticipant> = {};
  for (const [id, peer] of peers) {
    const info = db.getUser(id);
    const prev = snapshot.participants[id];
    next[id] = {
      userId: id,
      name: info ? db.displayName(info) : (prev?.name || __t("Участник")),
      avatar: info?.avatar ?? prev?.avatar ?? null,
      videoAvatar: info?.video_avatar ?? prev?.videoAvatar ?? null,
      stream: peer.stream,
      screenStream: peer.screenStream,
      muted: peer.muted,
      videoOff: peer.videoOff,
      screenSharing: peer.screenSharing || !!peer.screenStream,
      connected: peer.connected,
    };
  }
  snapshot = { ...snapshot, participants: next };
  for (const fn of [...listeners]) { try { fn(); } catch { /* noop */ } }
}
export function subscribeGroupCall(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function getGroupCallSnapshot(): GroupCallSnapshot { return snapshot; }
export function useGroupCall(): GroupCallSnapshot {
  return useSyncExternalStore(subscribeGroupCall, getGroupCallSnapshot, getGroupCallSnapshot);
}

function meId(): string { return db.getCurrentUser() || ""; }
function clearIncomingTimer(): void {
  if (incomingTimer) { window.clearTimeout(incomingTimer); incomingTimer = null; }
}

/* ======================= PEER MESH ======================= */
interface PeerState {
  pc: RTCPeerConnection;
  stream: MediaStream;
  screenStream: MediaStream | null;
  pendingIce: RTCIceCandidateInit[];
  trackStreamIds: Map<string, string>;
  screenStreamId: string;
  remoteCameraStreamId: string;
  polite: boolean;
  makingOffer: boolean;
  needNegotiate: boolean;
  negotiated: boolean;
  suppressUntil: number;
  connected: boolean;
  screenSharing: boolean;
  muted: boolean;
  videoOff: boolean;
}
const peers = new Map<string, PeerState>();

function sendTo(peerId: string, type: string, extra: Record<string, unknown> = {}): void {
  if (!net.isServer() || !snapshot.chatId || !snapshot.callId) return;
  net.rtCall(peerId, {
    chatId: snapshot.chatId,
    callId: snapshot.callId,
    data: { type, ...extra },
  });
}

function broadcastToPeers(type: string, extra: Record<string, unknown> = {}): void {
  for (const id of peers.keys()) sendTo(id, type, extra);
}

async function notifyGroupPush(chatId: string, callId: string): Promise<void> {
  try {
    const token = net.getToken();
    if (!token) return;
    await fetch((net.getApiBase() || window.location.origin) + "/api/call-notify", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(await net.csrfHeaders()) },
      body: JSON.stringify({ chatId, callId }),
    });
  } catch { /* пуш — необязательная страховка */ }
}

function attachPeerTrack(peer: PeerState, track: MediaStreamTrack, streamId: string): void {
  if (!track) return;
  if (streamId) peer.trackStreamIds.set(track.id, streamId);
  const sid = streamId || peer.trackStreamIds.get(track.id) || "";
  const isScreen = track.kind === "video" && !!peer.screenStreamId && sid === peer.screenStreamId;
  if (isScreen) {
    if (!peer.screenStream) peer.screenStream = new MediaStream();
    if (!peer.screenStream.getTracks().some((t) => t.id === track.id)) peer.screenStream.addTrack(track);
    if (peer.stream.getTracks().some((t) => t.id === track.id)) { try { peer.stream.removeTrack(track); } catch { /* noop */ } }
  } else if (!peer.stream.getTracks().some((t) => t.id === track.id)) {
    peer.stream.addTrack(track);
  }
  emit();
}

function reassignPeerTracks(peer: PeerState): void {
  if (!peer.screenStreamId) return;
  for (const t of [...peer.stream.getVideoTracks()]) {
    if ((peer.trackStreamIds.get(t.id) || "") === peer.screenStreamId) {
      try { peer.stream.removeTrack(t); } catch { /* noop */ }
      if (!peer.screenStream) peer.screenStream = new MediaStream();
      if (!peer.screenStream.getTracks().some((x) => x.id === t.id)) peer.screenStream.addTrack(t);
    }
  }
}

function flushPeerIce(peer: PeerState): void {
  if (!peer.pc.remoteDescription) return;
  for (const c of peer.pendingIce.splice(0)) {
    void peer.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => undefined);
  }
}

function removePeer(peerId: string): void {
  const peer = peers.get(peerId);
  if (!peer) return;
  peers.delete(peerId);
  try { peer.pc.onicecandidate = null; peer.pc.ontrack = null; peer.pc.onnegotiationneeded = null; peer.pc.onconnectionstatechange = null; peer.pc.close(); } catch { /* noop */ }
  emit();
}

async function makeOfferTo(peerId: string): Promise<void> {
  const peer = peers.get(peerId);
  if (!peer || snapshot.status !== "connected") return;
  if (peer.makingOffer) { peer.needNegotiate = true; return; }
  try {
    peer.makingOffer = true;
    const offer = await peer.pc.createOffer();
    if (peer.pc.signalingState !== "stable") return;
    await peer.pc.setLocalDescription(offer);
    sendTo(peerId, "gcall-offer", {
      sdp: peer.pc.localDescription?.sdp ?? offer.sdp,
      cameraStreamId: snapshot.localStream?.id ?? "",
      screenStreamId: snapshot.localScreenStream?.id ?? "",
    });
  } catch (e) {
    console.warn("[gcall] offer failed", e);
  } finally {
    peer.makingOffer = false;
    if (peer.needNegotiate && snapshot.status === "connected") {
      peer.needNegotiate = false;
      window.setTimeout(() => { if (peers.has(peerId) && peer.pc.signalingState === "stable" && snapshot.status === "connected") void makeOfferTo(peerId); }, 80);
    }
  }
}

function ensurePeer(peerId: string): PeerState | null {
  const existing = peers.get(peerId);
  if (existing) return existing;
  if (!snapshot.callId) return null;
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const peer: PeerState = {
    pc, stream: new MediaStream(), screenStream: null, pendingIce: [],
    trackStreamIds: new Map(), screenStreamId: "", remoteCameraStreamId: "",
    polite: meId() > peerId, makingOffer: false, needNegotiate: false,
    negotiated: false, suppressUntil: 0, connected: false, screenSharing: false, muted: false, videoOff: false,
  };
  peers.set(peerId, peer);
  if (snapshot.localStream) {
    for (const t of snapshot.localStream.getTracks()) { try { pc.addTrack(t, snapshot.localStream); } catch { /* noop */ } }
  }
  if (snapshot.localScreenStream) {
    for (const t of snapshot.localScreenStream.getVideoTracks()) { try { pc.addTrack(t, snapshot.localScreenStream); } catch { /* noop */ } }
  }
  pc.onicecandidate = (ev) => {
    if (ev.candidate) sendTo(peerId, "gcall-ice", { candidate: ev.candidate.toJSON() });
  };
  pc.ontrack = (ev) => {
    if (!ev.track) return;
    attachPeerTrack(peer, ev.track, ev.streams?.[0]?.id ?? "");
  };
  pc.onconnectionstatechange = () => {
    peer.connected = pc.connectionState === "connected";
    emit();
  };
  pc.onnegotiationneeded = () => {
    if (snapshot.status !== "connected" || !peer.negotiated || Date.now() < peer.suppressUntil) return;
    void makeOfferTo(peerId);
  };
  emit();
  return peer;
}

/* ======================= HANDLERS ======================= */
async function handlePeerOffer(from: string, data: Record<string, unknown>): Promise<void> {
  const sdp = String(data.sdp || "");
  if (!sdp) return;
  const peer = ensurePeer(from);
  if (!peer) return;
  if (data.cameraStreamId) peer.remoteCameraStreamId = String(data.cameraStreamId);
  if (data.screenStreamId) peer.screenStreamId = String(data.screenStreamId);
  const collision = peer.pc.signalingState !== "stable" || peer.makingOffer;
  if (collision && !peer.polite) { return; }
  try {
    if (collision) {
      try { await peer.pc.setLocalDescription({ type: "rollback" } as RTCSessionDescriptionInit); } catch { /* noop */ }
      peer.needNegotiate = true;
    }
    await peer.pc.setRemoteDescription(new RTCSessionDescription({ type: "offer", sdp }));
    peer.suppressUntil = Date.now() + 900;
    flushPeerIce(peer);
    const answer = await peer.pc.createAnswer();
    await peer.pc.setLocalDescription(answer);
    peer.negotiated = true;
    sendTo(from, "gcall-answer", {
      sdp: peer.pc.localDescription?.sdp ?? answer.sdp,
      cameraStreamId: snapshot.localStream?.id ?? "",
      screenStreamId: snapshot.localScreenStream?.id ?? "",
    });
    reassignPeerTracks(peer);
  } catch (e) {
    console.warn("[gcall] handle offer failed", e);
  }
}

async function handlePeerAnswer(from: string, data: Record<string, unknown>): Promise<void> {
  const peer = peers.get(from);
  if (!peer) return;
  try {
    await peer.pc.setRemoteDescription(new RTCSessionDescription({ type: "answer", sdp: String(data.sdp || "") }));
    peer.negotiated = true;
    peer.suppressUntil = Date.now() + 900;
    if (data.cameraStreamId) peer.remoteCameraStreamId = String(data.cameraStreamId);
    if (data.screenStreamId) peer.screenStreamId = String(data.screenStreamId);
    flushPeerIce(peer);
    reassignPeerTracks(peer);
  } catch (e) {
    console.warn("[gcall] handle answer failed", e);
  }
}

function handleSignal(msg: Record<string, unknown>): void {
  const outerChatId = String(msg.chatId || "");
  const callId = String(msg.callId || "");
  const from = String(msg.from || "");
  const data = (msg.data && typeof msg.data === "object" ? msg.data : {}) as Record<string, unknown>;
  const type = String(data.type || "");
  if (!type.startsWith("gcall-") || !from || from === meId()) return;
  if (db.isBlocked(meId(), from)) return;

  if (type === "gcall-invite") {
    if (snapshot.status !== "idle") return;
    const chatId = String(data.chatId || outerChatId);
    if (!chatId) return;
    const inviter = db.getUser(from);
    const meta = db.getChatMeta(chatId, meId());
    snapshot = {
      ...INITIAL,
      status: "incoming",
      chatId,
      chatTitle: meta?.title || __t("Группа"),
      callId: String(data.callId || callId),
      incomingFrom: from,
      incomingName: inviter ? db.displayName(inviter) : __t("Участник"),
      incomingCallType: (data.callType === "audio" ? "audio" : "video"),
    };
    emit();
    clearIncomingTimer();
    incomingTimer = window.setTimeout(() => {
      if (snapshot.status === "incoming") { snapshot = INITIAL; emit(); }
    }, 45000);
    return;
  }

  if (snapshot.status !== "connected" || !snapshot.callId) return;
  if (callId && callId !== snapshot.callId) return;
  if (outerChatId && outerChatId !== snapshot.chatId) return;

  switch (type) {
    case "gcall-join": {
      const peer = ensurePeer(from);
      if (!peer) return;
      peer.polite = meId() > from;
      void makeOfferTo(from);
      break;
    }
    case "gcall-offer":
      void handlePeerOffer(from, data);
      break;
    case "gcall-answer":
      void handlePeerAnswer(from, data);
      break;
    case "gcall-ice": {
      const peer = ensurePeer(from);
      if (!peer) return;
      const cand = data.candidate as RTCIceCandidateInit | undefined;
      if (!cand) return;
      if (peer.pc.remoteDescription) void peer.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
      else peer.pendingIce.push(cand);
      break;
    }
    case "gcall-screen": {
      const peer = ensurePeer(from);
      if (!peer) return;
      const active = !!data.active;
      peer.screenSharing = active;
      if (active) {
        if (data.streamId) peer.screenStreamId = String(data.streamId);
        reassignPeerTracks(peer);
      } else {
        peer.screenStreamId = "";
        peer.screenStream = null;
      }
      emit();
      break;
    }
    case "gcall-state": {
      const peer = peers.get(from);
      if (!peer) return;
      if (typeof data.muted === "boolean") peer.muted = data.muted;
      if (typeof data.videoOff === "boolean") peer.videoOff = data.videoOff;
      emit();
      break;
    }
    case "gcall-leave":
      removePeer(from);
      break;
    default:
      break;
  }
}

export function initGroupCalls(): void {
  if (initialized) return;
  initialized = true;
  net.addCallHandler((msg) => {
    if (msg && msg.t === "call") handleSignal(msg);
  });
}

/* ======================= MEDIA ======================= */
async function acquireMedia(callType: GroupCallType): Promise<MediaStream> {
  const constraints: MediaStreamConstraints = callType === "video"
    ? { video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: true }
    : { audio: true };
  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (e) {
    if (callType === "video") {
      try { return await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { /* fallthrough */ }
    }
    throw e instanceof Error ? e : new Error(__t("Нет доступа к камере и микрофону"));
  }
}

/* ======================= PUBLIC ACTIONS ======================= */
export async function startGroupCall(chatId: string, callType: GroupCallType): Promise<void> {
  initGroupCalls();
  globalPlayer.pause();
  globalVideoPlayer.close();
  if (mediaPending || snapshot.status !== "idle") throw new Error(__t("Уже идёт звонок"));
  if (!net.isServer()) throw new Error(__t("Групповые звонки доступны при подключении к серверу"));
  const me = meId();
  const meta = db.getChatMeta(chatId, me);
  if (!meta || meta.type !== "group") throw new Error(__t("Групповой звонок доступен только в группах"));
  mediaPending = true;
  let localStream: MediaStream;
  try {
    localStream = await acquireMedia(callType);
    if (snapshot.status !== "idle") {
      localStream.getTracks().forEach((t) => t.stop());
      throw new Error(__t("Уже идёт звонок"));
    }
  } finally {
    mediaPending = false;
  }
  const callId = `${me}-${Date.now()}`;
  snapshot = {
    ...INITIAL, status: "connected", chatId, chatTitle: meta.title || __t("Группа"),
    callId, callType, localStream, videoOff: !localStream.getVideoTracks().length,
  };
  emit();
  for (const m of meta.members) {
    if (m.id !== me) sendTo(m.id, "gcall-invite", { callType, chatId: chatId, callId });
  }
  void notifyGroupPush(chatId, callId);
}

export async function acceptGroupCall(): Promise<void> {
  initGroupCalls();
  globalPlayer.pause();
  globalVideoPlayer.close();
  if (mediaPending || snapshot.status !== "incoming" || !snapshot.chatId || !snapshot.callId) return;
  clearIncomingTimer();
  const { chatId, callId, incomingCallType, incomingFrom: from } = snapshot;
  mediaPending = true;
  let localStream: MediaStream;
  try {
    localStream = await acquireMedia(incomingCallType);
  } finally {
    mediaPending = false;
  }
  if (snapshot.status !== "incoming" || snapshot.callId !== callId) {
    localStream.getTracks().forEach((t) => t.stop());
    return;
  }
  snapshot = {
    ...snapshot, status: "connected", callType: incomingCallType, localStream,
    incomingFrom: null, videoOff: !localStream.getVideoTracks().length,
  };
  emit();
  const me = meId();
  const meta = db.getChatMeta(chatId, me);
  const memberIds = new Set<string>();
  if (from) memberIds.add(from);
  for (const m of meta?.members ?? []) if (m.id !== me) memberIds.add(m.id);
  const meInfo = db.getUser(me);
  for (const id of memberIds) sendTo(id, "gcall-join", { chatId, callId, name: meInfo ? db.displayName(meInfo) : "" });
}

export function declineGroupCall(): void {
  clearIncomingTimer();
  if (snapshot.status === "incoming") { snapshot = INITIAL; emit(); }
}

export function leaveGroupCall(): void {
  if (snapshot.status === "idle") return;
  clearIncomingTimer();
  if (snapshot.status === "connected") {
    broadcastToPeers("gcall-leave");
    if (snapshot.screenSharing) stopGroupScreenShare(true);
    for (const id of [...peers.keys()]) removePeer(id);
  }
  try { snapshot.localStream?.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
  try { snapshot.localScreenStream?.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
  void stopNativeScreenShare();
  snapshot = INITIAL;
  emit();
}

export function toggleGroupMute(): boolean {
  const stream = snapshot.localStream;
  if (!stream) return snapshot.muted;
  const track = stream.getAudioTracks()[0];
  if (!track) return snapshot.muted;
  track.enabled = !track.enabled;
  snapshot = { ...snapshot, muted: !track.enabled };
  broadcastToPeers("gcall-state", { muted: snapshot.muted, videoOff: snapshot.videoOff });
  emit();
  return snapshot.muted;
}

export function toggleGroupVideo(): boolean {
  const track = snapshot.localStream?.getVideoTracks()[0];
  if (!track) return snapshot.videoOff;
  track.enabled = !track.enabled;
  snapshot = { ...snapshot, videoOff: !track.enabled };
  broadcastToPeers("gcall-state", { muted: snapshot.muted, videoOff: snapshot.videoOff });
  emit();
  return snapshot.videoOff;
}

export async function startGroupScreenShare(): Promise<void> {
  if (snapshot.status !== "connected" || snapshot.screenSharing) return;
  const callIdAtStart = snapshot.callId;
  const chatIdAtStart = snapshot.chatId;
  const md = navigator.mediaDevices as MediaDevices & { getDisplayMedia?: (c?: DisplayMediaStreamOptions) => Promise<MediaStream> };
  let stream: MediaStream;
  if (typeof md?.getDisplayMedia === "function") {
    stream = await md.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
  } else if (supportsNativeScreenShare()) {
    const native = await startNativeScreenShare();
    if (!native) throw new Error(__t("Демонстрация экрана не поддерживается на этом устройстве"));
    stream = native;
  } else {
    throw new Error(__t("Демонстрация экрана не поддерживается на этом устройстве"));
  }
  /* Пока висел системный выбор экрана, звонок могли завершить или сменить. */
  if (snapshot.status !== "connected" || snapshot.callId !== callIdAtStart || snapshot.chatId !== chatIdAtStart || snapshot.screenSharing) {
    stream.getTracks().forEach((t) => t.stop());
    void stopNativeScreenShare();
    return;
  }
  const track = stream.getVideoTracks()[0];
  if (!track) { stream.getTracks().forEach((t) => t.stop()); throw new Error(__t("Не удалось захватить экран")); }
  track.addEventListener("ended", () => { stopGroupScreenShare(); });
  snapshot = { ...snapshot, localScreenStream: stream, screenSharing: true };
  emit();
  for (const [id, peer] of peers) {
    try { peer.pc.addTrack(track, stream); } catch { /* noop */ }
    sendTo(id, "gcall-screen", { active: true, streamId: stream.id });
    /* onnegotiationneeded запустит makeOfferTo; подстрахуемся, если событие не пришло */
    window.setTimeout(() => {
      if (snapshot.status === "connected" && peers.get(id) === peer && peer.pc.signalingState === "stable" && peer.negotiated) void makeOfferTo(id);
    }, 300);
  }
}

export function stopGroupScreenShare(silent = false): void {
  const stream = snapshot.localScreenStream;
  if (!stream && !snapshot.screenSharing) return;
  const trackIds = new Set((stream?.getVideoTracks() ?? []).map((t) => t.id));
  try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
  void stopNativeScreenShare();
  for (const [id, peer] of peers) {
    for (const sender of peer.pc.getSenders()) {
      if (sender.track && trackIds.has(sender.track.id)) {
        try { peer.pc.removeTrack(sender); } catch { /* noop */ }
      }
    }
    if (!silent) sendTo(id, "gcall-screen", { active: false });
  }
  snapshot = { ...snapshot, localScreenStream: null, screenSharing: false };
  emit();
}

export function reinviteGroupCall(): void {
  if (snapshot.status !== "connected" || !snapshot.chatId || !snapshot.callId) return;
  const me = meId();
  const meta = db.getChatMeta(snapshot.chatId, me);
  for (const m of meta?.members ?? []) {
    if (m.id === me || peers.has(m.id)) continue;
    sendTo(m.id, "gcall-invite", { callType: snapshot.callType, chatId: snapshot.chatId, callId: snapshot.callId });
  }
  void notifyGroupPush(snapshot.chatId, snapshot.callId);
}
