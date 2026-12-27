import { describe, it, expect, vi, beforeEach } from "vitest";

/* Как в @capacitor/core на Android: proxy плагина имеет .then(), который бросает
   "not implemented". Если async-функция возвращает такой proxy, await упадёт. */
const calls: string[] = [];
const makeProxy = (name: string) =>
  new Proxy({}, {
    get(_target, prop) {
      const method = String(prop);
      if (method === "then") {
        return () => { throw new Error(`"${name}.then()" is not implemented on android`); };
      }
      if (method === "addListener") return async () => ({ remove: async () => {} });
      return async (arg?: { location?: string; fileName?: string }) => {
        calls.push(`${name}.${method}${arg?.location ? ":" + arg.location : ""}`);
        if (method === "saveFile") return { saved: true, location: arg?.location, name: arg?.fileName };
        if (method === "canInstall") return { granted: true };
        if (method === "installApk") return { opened: true };
        if (method === "downloadApk") return { path: "/cache/update.apk" };
        return {};
      };
    },
  });

vi.mock("@capacitor/core", () => ({
  registerPlugin: (name: string) => makeProxy(name),
}));
vi.mock("../lib/db", () => ({
  getCurrentUser: () => "u1",
  getSettings: () => ({ prefs: { downloadLocation: "downloads" } }),
}));

describe("native plugin calls with Capacitor thenable proxies", () => {
  beforeEach(() => {
    calls.length = 0;
    (window as unknown as { Capacitor?: unknown }).Capacitor = { getPlatform: () => "android" };
  });

  it("saves files on Android through FileDownload without awaiting the plugin proxy", async () => {
    const { saveFileToDevice } = await import("../lib/fileSave");
    const r = await saveFileToDevice({ url: "https://example.test/a.txt", fileName: "a.txt", mimeType: "text/plain" });
    expect(r.saved).toBe(true);
    expect(r.location).toBe("downloads");
    expect(calls).toContain("FileDownload.saveFile:downloads");
  });

  it("downloads/installs Android updates and checks install permission", async () => {
    const { downloadAppUpdate, installAppUpdate, canInstallAndroidUpdate } = await import("../lib/appUpdate");
    const info = {
      platform: "android" as const,
      currentVersion: "1.0.0",
      latestVersion: "2.0.0",
      notes: "",
      downloadUrl: "https://example.test/app.apk",
      releaseUrl: "https://example.test/release",
    };
    await downloadAppUpdate(info);
    expect(calls).toContain("AppUpdate.downloadApk");
    const ok = await installAppUpdate(info);
    expect(ok).toBe(true);
    expect(calls).toContain("AppUpdate.installApk");
    expect(await canInstallAndroidUpdate()).toBe(true);
    expect(calls).toContain("AppUpdate.canInstall");
  });
});
