import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("performance audit contracts", () => {
  it("decorations clear only dirty sprite rects and skip late frames while busy", () => {
    const src = readFileSync("src/components/NewYearDecorations.tsx", "utf8");
    expect(src).toContain("clearPrevRects");
    expect(src).toContain("prevRects = nextRects");
    expect(src).toContain("lateSkip");
    expect(src).not.toContain("ctx.clearRect(0, 0, width * dpr, height * dpr)");
    expect(src).not.toContain("desynchronized: true");
    expect(src).toContain("ny-canvas-static");
  });

  it("chat opens fast: small first window, deferred read mark, concurrent older-window loading", () => {
    const src = readFileSync("src/components/ChatView.tsx", "utf8");
    expect(src).toContain("FIRST_PAINT_LIMIT");
    expect(src).toContain("useState(FIRST_PAINT_LIMIT)");
    expect(src).toContain("window.setTimeout(mark, 80)");
    expect(src).toContain("startTransition(() => setLoadedCount");
    expect(src).toContain("growGuardRef");
    expect(src).not.toContain("setLoadedCount((c) => c + initialLimit);");
  });

  it("hidden legal documents are not mounted until opened", () => {
    const src = readFileSync("src/components/LegalDocuments.tsx", "utf8");
    expect(src).toContain("<AnimatePresence>");
    expect(src).toContain("{open && (");
    expect(src).not.toContain("pointerEvents: open ?");
  });

  it("settings sections below the fold mount after the first paint", () => {
    const src = readFileSync("src/components/SettingsScreen.tsx", "utf8");
    expect(src).toContain("function LazySection");
    expect(src).toContain("<LazySection title=");
    expect(src).toContain("setTimeout(() => setShown(true), delay)");
  });

  it("route transitions are non-blocking and shell tabs crossfade smoothly", () => {
    const store = readFileSync("src/state/store.tsx", "utf8");
    expect(store).toContain("startTransition(() => {");
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toContain("<AnimatePresence initial={false} custom={navDirRef.current");
    expect(app).toContain("duration: 0.44");
    expect(app).not.toContain("screen-enter-right h-full");
  });

  it("intro splash always runs on every load/reload with a minimum duration and compositor-friendly motion", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toContain("SPLASH_MIN_MS");
    expect(app).toContain("window.setTimeout(() => setSplashElapsed(true), SPLASH_MIN_MS)");
    expect(app).toContain("const showSplash = !booted || !splashElapsed");
    expect(app).toContain('<AnimatePresence mode="wait">');
    expect(app).toContain('className="splash-screen');
    expect(app).toContain('Подключаемся к серверу…');
    expect(app).toContain("exit={{ opacity: 0, scale: 0.985 }}");
    const css = readFileSync("src/index.css", "utf8");
    for (const cls of [".splash-card", ".splash-sheen", ".splash-logo-wrap", ".splash-halo", ".splash-progress-bar", ".splash-status"]) {
      expect(css, `${cls} missing`).toContain(cls);
    }
    expect(css).toContain("@keyframes splashCardIn");
    expect(css).toContain("@keyframes splashProgress");
    expect(css).not.toContain("splash-screen { perspective");
  });
});
