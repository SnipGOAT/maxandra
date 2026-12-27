import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  compareVersions, parseGitHubRelease, detectNativePlatform,
  getDeclinedUpdateVersion, setDeclinedUpdateVersion, clearDeclinedUpdateVersion, isUpdateCancelledError,
} from "../lib/appUpdate";

describe("compareVersions", () => {
  it("сравнивает обычные версии", () => {
    expect(compareVersions("2.0.1", "2.0.0")).toBe(1);
    expect(compareVersions("2.0.0", "2.0.1")).toBe(-1);
    expect(compareVersions("2.0.0", "2.0.0")).toBe(0);
    expect(compareVersions("v2.1.0", "2.0.9")).toBe(1);
    expect(compareVersions("3", "2.9.9")).toBe(1);
    expect(compareVersions("2.0.10", "2.0.9")).toBe(1);
  });

  it("релиз новее пререлиза той же версии", () => {
    expect(compareVersions("2.0.1", "2.0.1-beta.1")).toBe(1);
    expect(compareVersions("2.0.1-beta.1", "2.0.1")).toBe(-1);
    expect(compareVersions("2.0.1-beta.1", "2.0.1-beta.1")).toBe(0);
  });

  it("не падает на пустых/мусорных строках", () => {
    expect(compareVersions("", "1.0.0")).toBe(-1);
    expect(compareVersions("мусор", "мусор")).toBe(0);
  });
});

describe("parseGitHubRelease", () => {
  const fixture = {
    tag_name: "v2.0.1",
    body: "Что нового...",
    html_url: "https://github.com/SnipGOAT/maxandra/releases/tag/v2.0.1",
    assets: [
      { name: "maxandra-web-2.0.1.zip", browser_download_url: "https://example/web.zip" },
      { name: "maxandra-android-2.0.1.apk", browser_download_url: "https://example/android.apk" },
      { name: "MAXandra_2.0.1_x64-setup.exe", browser_download_url: "https://example/setup.exe" },
    ],
  };

  it("разбирает тег, changelog и APK-ассет", () => {
    const parsed = parseGitHubRelease(fixture);
    expect(parsed).not.toBeNull();
    expect(parsed!.version).toBe("2.0.1");
    expect(parsed!.notes).toContain("Что нового");
    expect(parsed!.apkUrl).toBe("https://example/android.apk");
    expect(parsed!.apkName).toBe("maxandra-android-2.0.1.apk");
  });

  it("без APK ассета отдаёт apkUrl undefined", () => {
    const parsed = parseGitHubRelease({ tag_name: "1.0.0", body: "", html_url: "", assets: [] });
    expect(parsed!.apkUrl).toBeUndefined();
  });

  it("возвращает null на мусоре", () => {
    expect(parseGitHubRelease(null)).toBeNull();
    expect(parseGitHubRelease("строка")).toBeNull();
    expect(parseGitHubRelease({})).toBeNull();
    expect(parseGitHubRelease({ tag_name: "" })).toBeNull();
  });
});

describe("detectNativePlatform (web)", () => {
  it("в браузерном окружении тестов нативная платформа не определяется", () => {
    expect(detectNativePlatform()).toBeNull();
  });
});

describe("update refusal and auto-download contracts", () => {
  it("persists declined update version and recognizes cancellation errors", () => {
    localStorage.clear();
    expect(getDeclinedUpdateVersion()).toBeNull();
    setDeclinedUpdateVersion("3.2.1");
    expect(getDeclinedUpdateVersion()).toBe("3.2.1");
    clearDeclinedUpdateVersion();
    expect(getDeclinedUpdateVersion()).toBeNull();
    expect(isUpdateCancelledError({ code: "DOWNLOAD_CANCELLED" })).toBe(true);
    expect(isUpdateCancelledError(new Error("x"))).toBe(false);
  });

  it("auto-starts update download with a decline warning banner and native cancel support", () => {
    const prompt = readFileSync("src/components/AppUpdatePrompt.tsx", "utf8");
    expect(prompt).toContain("autoStart");
    expect(prompt).toContain("Отказаться от скачивания");
    expect(prompt).toContain("data-update-declined-banner");
    expect(prompt).toContain("maxandra:update-open");
    expect(prompt).toContain("canInstallAndroidUpdate");
    const native = readFileSync("android/app/src/main/java/com/maxandra/app/UpdatePlugin.java", "utf8");
    expect(native).toContain("cancelDownload");
    expect(native).toContain("canInstall");
    expect(native).toContain("DOWNLOAD_CANCELLED");
  });
});
