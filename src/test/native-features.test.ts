import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { comboMatches, DEFAULT_HOTKEYS, HOTKEY_ACTIONS } from "../lib/hotkeys";

const ev = (key: string, code: string, mods: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key, code, ...mods });

describe("native desktop and mobile reload/version/menu features", () => {
  it("registers Ctrl+R reload hotkey and exposes it in the hotkey list", () => {
    expect(HOTKEY_ACTIONS.some((a) => a.action === "reload")).toBe(true);
    expect(DEFAULT_HOTKEYS.reload).toBe("Ctrl+R");
    expect(comboMatches(ev("r", "KeyR", { ctrlKey: true }), DEFAULT_HOTKEYS.reload)).toBe(true);
  });

  it("installs pull-to-refresh only for touch devices and reloads on a downward pull", () => {
    const src = readFileSync("src/lib/reloadApp.ts", "utf8");
    expect(src).toContain("matchMedia(\"(pointer: coarse)\")");
    expect(src).toContain("touchSmall");
    expect(src).toContain("touchstart");
    expect(src).toContain("touchmove");
    expect(src).toContain("touchend");
    expect(src).toContain("maxPull >= 96");
    expect(src).toContain("reloadMessenger()");
    /* Свайп с шапки при пролистанной ленте не должен перезагружать приложение. */
    expect(src).toContain("largestVisibleScroller()");
    expect(src).toContain("scroller.scrollTop > 0");
    /* Нативный pull-to-refresh мобильного браузера отключён — свой жест остаётся. */
    expect(readFileSync("src/index.css", "utf8")).toContain("overscroll-behavior-y: contain");
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toContain("installPullToRefresh()");
    expect(app).toContain("comboMatches(e, hk.reload)");
    expect(app).toContain("maxandra:menu-reload");
  });

  it("builds the Tauri native menu with settings, reload, search, edit and help entries", () => {
    const menu = readFileSync("src/lib/nativeMenu.ts", "utf8");
    expect(menu).toContain("@tauri-apps/api/menu");
    expect(menu).toContain("setAsAppMenu");
    expect(menu).toContain("setAsWindowMenu");
    expect(menu).toContain("maxandra:menu-settings");
    expect(menu).toContain("maxandra:menu-reload");
    expect(menu).toContain("maxandra:menu-hotkeys");
    expect(menu).toContain("maxandra:menu-new-chat");
    expect(menu).toContain("CmdOrCtrl+R");
    const cap = JSON.parse(readFileSync("src-tauri/capabilities/default.json", "utf8")) as { permissions: string[] };
    expect(cap.permissions).toContain("core:menu:default");
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toContain("initNativeAppMenu()");
    expect(app).toContain("maxandra:menu-settings");
    expect(app).toContain("maxandra:menu-new-chat");
    expect(app).toContain("maxandra:menu-hotkeys");
  });

  it("shows the installed application version neatly in the profile only", () => {
    const ver = readFileSync("src/lib/appVersion.ts", "utf8");
    expect(ver).toContain("@tauri-apps/api/app");
    expect(ver).toContain("getVersion");
    expect(ver).toContain("@capacitor/app");
    expect(ver).toContain("useAppVersion");
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).not.toContain("MAXandra {appVersion}");
    const settings = readFileSync("src/components/SettingsScreen.tsx", "utf8");
    expect(settings).not.toContain("MAXandra {appVersion}");
    const profile = readFileSync("src/components/ProfileScreen.tsx", "utf8");
    expect(profile).toContain("data-app-version={appVersion}");
    expect(profile).toContain("v{appVersion}");
    expect(profile).not.toContain("MAXandra 1.0.0");
    expect(readFileSync("vite.config.js", "utf8")).toContain("__APP_VERSION__");
  });

  it("shows an unavailable placeholder instead of a blank screen for missing chats", () => {
    const view = readFileSync("src/components/ChatView.tsx", "utf8");
    expect(view).toContain("Чат недоступен");
    expect(view).toContain("Чат не найден или у вас нет к нему доступа.");
    expect(view).toContain("slowMissing");
  });

  it("keeps the chat feed pinned to the latest message while chunks settle", () => {
    const view = readFileSync("src/components/ChatView.tsx", "utf8");
    expect(view).toContain("stickBottomRef");
    expect(view).toContain("programmaticScrollRef");
    expect(view).toContain("new ResizeObserver");
    expect(view).toContain("el.scrollTop = el.scrollHeight");
    expect(view).toContain("cancelScrollNavigation");
  });

  it("keeps more than three story segments in one per-author ring and uses Lucide icons", () => {
    const stories = readFileSync("src/components/Stories.tsx", "utf8");
    expect(stories).toContain("const seg = 360 / n");
    expect(stories).toContain("export function storyRingBackground");
    expect(stories).toContain("export function groupStoriesByAuthor");
    expect(stories).toContain("db.visibleFeedStories");
    const stickers = readFileSync("src/lib/stickers.ts", "utf8");
    expect(stickers).toContain("/stickers/lottie/");
    const ui = readFileSync("src/components/ui.tsx", "utf8");
    expect(ui).toContain('from "lucide-react"');
    expect(ui).not.toContain("function base(");
  });

  it("uses the MAXandra tab title and shows live/call elapsed timers", () => {
    expect(readFileSync("index.html", "utf8")).toContain("<title>MAXandra</title>");
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toContain('document.title = unread > 0 ? `(${unread}) MAXandra` : "MAXandra";');
    const live = readFileSync("src/components/LiveModal.tsx", "utf8");
    expect(live).toContain("liveElapsedSec");
    expect(live).toContain("live.started_at");
    expect(live).toContain("LIVE");
    const nativeDownload = readFileSync("android/app/src/main/java/com/maxandra/app/FileDownloadPlugin.java", "utf8");
    expect(nativeDownload).toContain("ACTION_CREATE_DOCUMENT");
    expect(nativeDownload).toContain("MediaStore.Downloads");
    expect(readFileSync("android/app/src/main/java/com/maxandra/app/MainActivity.java", "utf8")).toContain("FileDownloadPlugin.class");
    expect(readFileSync("src/components/SettingsScreen.tsx", "utf8")).toContain("data-download-location");
  });

  it("syncs phonebook contacts on iOS via native ContactsPickerPlugin", () => {
    const swift = readFileSync("ios/App/App/ContactsPickerPlugin.swift", "utf8");
    expect(swift).toContain('@objc(ContactsPickerPlugin)');
    expect(swift).toContain('let jsName = "ContactsPicker"');
    expect(swift).toContain("CNContactStore");
    expect(swift).toContain('name: "pickContact"');
    expect(swift).toContain('name: "listContacts"');
    expect(readFileSync("ios/App/App/Info.plist", "utf8")).toContain("NSContactsUsageDescription");
    expect(readFileSync("ios/App/App.xcodeproj/project.pbxproj", "utf8")).toContain("ContactsPickerPlugin.swift in Sources");
    expect(readFileSync("scripts/patch-ios-spm.cjs", "utf8")).toContain('"ContactsPickerPlugin"');
  });

  it("handles cold-start notification taps on Android (FCM and local)", () => {
    const main = readFileSync("android/app/src/main/java/com/maxandra/app/MainActivity.java", "utf8");
    expect(main).toContain("captureLaunchNotification");
    expect(main).toContain("registerPlugin(LaunchNotificationPlugin.class)");
    expect(main).toContain("LocalNotficationObject");
    expect(main).toContain("google.message_id");
    const plugin = readFileSync("android/app/src/main/java/com/maxandra/app/LaunchNotificationPlugin.java", "utf8");
    expect(plugin).toContain('@CapacitorPlugin(name = "LaunchNotification")');
    expect(plugin).toContain("consumeLaunchNotification");
    const adapter = readFileSync("src/lib/tauri-adapter.ts", "utf8");
    expect(adapter).toContain('registerPlugin<{ consume: () => Promise<Record<string, string>> }>("LaunchNotification")');
    expect(adapter).toContain("handleNotificationActionData(data)");
  });

  it("expands the animated emoji palette with varied animations", () => {
    const chat = readFileSync("src/components/ChatView.tsx", "utf8");
    const block = chat.match(/const INPUT_EMOJIS = \[([\s\S]*?)\];/)?.[1] || "";
    const emojis = block.match(/"[^"]+"/g) || [];
    expect(emojis.length).toBeGreaterThanOrEqual(100);
    expect(chat).toContain("stickers.stickerAnimationClass(e)");
    const stickers = readFileSync("src/lib/stickers.ts", "utf8");
    expect(stickers).toContain("стабильно разнообразная анимация");
  });
});
