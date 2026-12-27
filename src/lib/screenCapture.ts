import { Capacitor, registerPlugin } from "@capacitor/core";
import { isCapacitorPlatform } from "./tauri-adapter";

import { translate as __t } from "./i18n";

interface FrameEvent { jpg: string; w: number; h: number }

interface NativeScreenCapture {
  isSupported(): Promise<{ supported: boolean }>;
  start(): Promise<{ started: boolean; cancelled?: boolean }>;
  stop(): Promise<void>;
  addListener(eventName: string, listenerFunc: (data: FrameEvent) => void): Promise<{ remove: () => Promise<void> }>;
}

const Native = registerPlugin<NativeScreenCapture>("ScreenCapture");

let active: { stream: MediaStream; stop: () => Promise<void> } | null = null;

/** На Android-приложении нет getDisplayMedia — экран захватывает нативный MediaProjection. */
export function supportsNativeScreenShare(): boolean {
  return isCapacitorPlatform() && Capacitor.getPlatform() === "android";
}

export async function startNativeScreenShare(): Promise<MediaStream | null> {
  if (!supportsNativeScreenShare()) return null;
  if (active) return active.stream;
  const canvas = document.createElement("canvas");
  canvas.width = 360;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(__t("Canvas недоступен"));
  const stream = canvas.captureStream(8);
  const track = stream.getVideoTracks()[0];
  let finished = false;
  let frameListener: { remove: () => Promise<void> } | null = null;
  let stopListener: { remove: () => Promise<void> } | null = null;

  const finish = (callNative: boolean) => {
    if (finished) return;
    finished = true;
    if (active?.stream === stream) active = null;
    void frameListener?.remove().catch(() => undefined);
    void stopListener?.remove().catch(() => undefined);
    try { track?.stop(); } catch { /* noop */ }
    if (callNative) void Native.stop().catch(() => undefined);
  };

  frameListener = await Native.addListener("frame", (ev) => {
    if (finished || !ev?.jpg) return;
    const img = new Image();
    img.onload = () => {
      if (finished) return;
      if (canvas.width !== ev.w || canvas.height !== ev.h) {
        canvas.width = ev.w;
        canvas.height = ev.h;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = `data:image/jpeg;base64,${ev.jpg}`;
  });
  stopListener = await Native.addListener("stopped", () => {
    if (finished) return;
    finish(false);
    try { track.dispatchEvent(new Event("ended")); } catch { /* noop */ }
  });

  let res: { started: boolean; cancelled?: boolean };
  try {
    res = await Native.start();
  } catch (e) {
    finish(true);
    throw e instanceof Error ? e : new Error(__t("Не удалось запустить захват экрана"));
  }
  if (!res?.started) {
    finish(true);
    throw new Error(res?.cancelled ? __t("Демонстрация экрана отменена") : __t("Не удалось запустить захват экрана"));
  }
  active = { stream, stop: async () => finish(true) };
  return stream;
}

export async function stopNativeScreenShare(): Promise<void> {
  const cur = active;
  if (cur) await cur.stop();
}
