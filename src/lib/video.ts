/**
 * Видео-конвейер MAXandra.
 * Запись всегда идёт с микрофоном (видеосообщение без звука не записывается).
 * ПРИОРИТЕТ — нативная запись сразу в MP4 (H.264 + AAC): универсальный формат,
 * играющий со звуком везде — Chrome/Firefox/Safari, Android/iOS, браузер и приложение.
 * Если браузер пишет только WebM — конвертируем в MP4 через ffmpeg.wasm.
 * WebM НИКОГДА не попадает в чат: на выходе только валидный MP4 со звуком.
 */
import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";

const CDN_CORES = [
  "https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js",
  "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js",
];
const CDN_WASM = [
  "https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm",
  "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm",
];

let ffmpegPromise: Promise<FFmpeg | null> | null = null;

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T | null> {
  return Promise.race([
    p,
    new Promise<null>((resolve) => window.setTimeout(() => { console.warn(`[video] таймаут: ${label}`); resolve(null); }, ms)),
  ]);
}

function loadFFmpeg(): Promise<FFmpeg | null> {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      for (let i = 0; i < CDN_CORES.length; i++) {
        try {
          const ff = new FFmpeg();
          const ok = await withTimeout(
            ff.load({ coreURL: await toBlobURL(CDN_CORES[i], "text/javascript"), wasmURL: await toBlobURL(CDN_WASM[i], "application/wasm") }),
            25000, "загрузка ffmpeg"
          );
          if (ok) { console.info("[video] ffmpeg загружен"); return ff; }
        } catch (e) { console.warn("[video] CDN недоступен:", e); }
      }
      return null;
    })();
  }
  return ffmpegPromise;
}

export function pickRecorderFormat(): { mime: string; isMp4: boolean } {
  const list: Array<{ c: string; mp4: boolean }> = [
    { c: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", mp4: true },
    { c: "video/mp4;codecs=avc1,mp4a.40.2", mp4: true },
    { c: "video/mp4", mp4: true },
    { c: "video/webm;codecs=vp8,opus", mp4: false },
    { c: "video/webm", mp4: false },
  ];
  try {
    for (const it of list) if (MediaRecorder.isTypeSupported(it.c)) return { mime: it.c, isMp4: it.mp4 };
  } catch { /* формат по умолчанию */ }
  return { mime: "", isMp4: false };
}

/* ---------- постер (первый кадр) ---------- */
export function extractPoster(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    let done = false;
    const finish = (r: string | null) => { if (!done) { done = true; URL.revokeObjectURL(url); resolve(r); } };
    const t = window.setTimeout(() => finish(null), 8000);
    v.onerror = () => { window.clearTimeout(t); finish(null); };
    v.onloadeddata = () => { try { v.currentTime = Math.min(0.15, (v.duration || 0.3) / 2); } catch { window.clearTimeout(t); finish(null); } };
    v.onseeked = () => {
      window.clearTimeout(t);
      try {
        const c = document.createElement("canvas");
        const w = 320;
        const h = Math.max(1, Math.round((v.videoHeight / Math.max(1, v.videoWidth)) * w));
        c.width = w; c.height = h;
        c.getContext("2d")?.drawImage(v, 0, 0, w, h);
        finish(c.toDataURL("image/jpeg", 0.72));
      } catch { finish(null); }
    };
    v.src = url;
  });
}

/* ---------- проверка наличия звука ---------- */
async function detectAudioTrack(blob: Blob): Promise<boolean> {
  let buf: ArrayBuffer | null = null;
  try { buf = await blob.arrayBuffer(); } catch { return false; }
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC) {
      const ctx = new AC();
      try { await ctx.decodeAudioData(buf.slice(0)); return true; } catch { /* переходим к байт-скану */ }
      finally { void ctx.close().catch(() => undefined); }
    }
  } catch { /* переходим к байт-скану */ }
  // Байт-скан сигнатур аудио-кодеков в первых 512 КБ
  try {
    const slice = new Uint8Array(buf, 0, Math.min(buf.byteLength, 512 * 1024));
    let s = "";
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      s += c >= 32 && c < 127 ? String.fromCharCode(c) : "·";
    }
    return s.includes("mp4a") || s.includes("A_OPUS") || s.includes("A_VORBIS");
  } catch { return false; }
}

export async function validateVideo(blob: Blob): Promise<{ ok: boolean; duration: number; hasAudio: boolean }> {
  if (!blob || blob.size < 2000) return { ok: false, duration: 0, hasAudio: false };
  const url = URL.createObjectURL(blob);
  try {
    const meta = await new Promise<{ dur: number } | null>((resolve) => {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      const t = window.setTimeout(() => resolve(null), 6000);
      v.onloadedmetadata = () => { window.clearTimeout(t); resolve({ dur: isFinite(v.duration) ? v.duration : 0 }); };
      v.onerror = () => { window.clearTimeout(t); resolve(null); };
      v.src = url;
    });
    if (!meta || meta.dur <= 0) return { ok: false, duration: 0, hasAudio: false };
    const hasAudio = await detectAudioTrack(blob);
    return { ok: true, duration: meta.dur, hasAudio };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ---------- конвертация в MP4 (обе попытки — со звуком) ---------- */
export async function convertToMp4(blob: Blob, onProgress?: (p: number) => void): Promise<Blob | null> {
  const ff = await loadFFmpeg();
  if (!ff) return null;
  const inName = blob.type.includes("mp4") ? "in.mp4" : "in.webm";
  try {
    await withTimeout(ff.writeFile(inName, await fetchFile(blob)), 15000, "запись входного файла");
    const attempts: string[][] = [
      ["-i", inName, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-c:a", "aac", "-b:a", "96k", "-ac", "2", "out.mp4"],
      ["-i", inName, "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "out.mp4"],
    ];
    for (let i = 0; i < attempts.length; i++) {
      try {
        await ff.deleteFile("out.mp4").catch(() => undefined);
      } catch { /* игнорируем */ }
      const progress = (e: { progress?: number }) => onProgress?.(Math.round((e.progress ?? 0) * 100));
      try {
        ff.on("progress", progress);
        const ok = await withTimeout(ff.exec(attempts[i]), 70000, `конвертация (попытка ${i + 1})`);
        ff.off("progress", progress);
        if (ok === null) continue; // таймаут — пробуем следующий вариант
        const data = (await ff.readFile("out.mp4")) as Uint8Array | undefined;
        if (data && data.length > 1000) {
          console.info(`[video] конвертация ok: ${data.length} байт`);
          return new Blob([data.slice().buffer as ArrayBuffer], { type: "video/mp4" });
        }
      } catch (e) {
        console.warn(`[video] попытка ${i + 1} не удалась:`, e);
      }
    }
    return null;
  } catch (e) {
    console.warn("[video] конвертация прервана:", e);
    return null;
  }
}

/** Полная обработка записи: на выходе ВСЕГДА валидный MP4 со звуком, либо null. */
export async function processRecordedVideo(
  blob: Blob,
  dur: number,
  onProgress?: (p: number) => void
): Promise<{ blob: Blob; mime: string; duration: number; poster: string | null } | null> {
  const nativeMp4 = blob.type.includes("mp4");
  const check = await validateVideo(blob);
  if (!check.ok || !check.hasAudio) {
    console.warn("[video] исходная запись невалидна или без звука:", check);
    return null;
  }
  if (nativeMp4) {
    const poster = await extractPoster(blob);
    return { blob, mime: "video/mp4", duration: Math.round(check.duration) || dur, poster };
  }
  // WebM → MP4 со звуком
  const mp4 = await convertToMp4(blob, onProgress);
  if (mp4) {
    const mp4Check = await validateVideo(mp4);
    if (mp4Check.ok && mp4Check.hasAudio) {
      const poster = await extractPoster(mp4);
      return { blob: mp4, mime: "video/mp4", duration: Math.round(mp4Check.duration) || dur, poster };
    }
    console.warn("[video] MP4 после конвертации невалиден");
  }
  return null; // WebM не отправляем никогда
}
