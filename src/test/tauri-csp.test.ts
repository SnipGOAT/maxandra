import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("Tauri desktop CSP", () => {
  it("allows the Tauri IPC bridge in connect-src so plugin invoke (updater/notifications) works", () => {
    const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")) as { app?: { security?: { csp?: string } } };
    const csp = conf.app?.security?.csp || "";
    expect(csp).toMatch(/connect-src[^;]*\bipc:/);
    expect(csp).toMatch(/connect-src[^;]*http:\/\/ipc\.localhost/);
    expect(csp).not.toContain("unsafe-inline' 'unsafe-eval';"); // sanity: CSP string intact
  });
});
