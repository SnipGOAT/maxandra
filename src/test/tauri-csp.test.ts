import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("Tauri desktop CSP", () => {
  it("allows the Tauri IPC bridge in connect-src so plugin invoke (updater/notifications) works", () => {
    const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")) as { app?: { security?: { csp?: string } } };
    const csp = conf.app?.security?.csp || "";
    expect(csp).toMatch(/connect-src[^;]*\bipc:/);
    expect(csp).toMatch(/connect-src[^;]*http:\/\/ipc\.localhost/);
  });

  it("uses native Tauri window state for background notifications and camelCase IPC ids", () => {
    const adapter = readFileSync("src/lib/tauri-adapter.ts", "utf8");
    const store = readFileSync("src/state/store.tsx", "utf8");
    expect(adapter).toContain("isTauriWindowInBackground");
    expect(adapter).toContain("isMinimized");
    expect(adapter).toContain("isFocused");
    expect(adapter).toContain("notificationId");
    expect(store).toContain("isTauriWindowInBackground");
    expect(store).toContain('import("../lib/tauri-adapter")');
  });
});
