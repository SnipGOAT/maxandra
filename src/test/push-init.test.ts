import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  initLocal: vi.fn(async () => undefined),
  initPush: vi.fn(async (userId?: string) => {
    await new Promise((r) => setTimeout(r, 15));
    return { platform: "android" as const, token: "fcm-" + (userId || "") };
  }),
  reset: vi.fn(),
  subscribe: vi.fn(async () => undefined),
  info: vi.fn(() => null),
  supported: vi.fn(() => true),
  callInit: vi.fn(async () => undefined),
  showCall: vi.fn(async () => undefined),
  cancelCall: vi.fn(async () => undefined),
  showLocal: vi.fn(async () => 1),
  cancelNotif: vi.fn(async () => undefined),
  sound: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("../lib/tauri-adapter", () => ({
  initPushNotifications: mocks.initPush,
  unsubscribeFromPush: mocks.subscribe,
  resetPushInitialization: mocks.reset,
  getPushSubscriptionInfo: mocks.info,
  isPushSupported: mocks.supported,
  initCallNotifications: mocks.callInit,
  showCallNotification: mocks.showCall,
  cancelCallNotification: mocks.cancelCall,
  initLocalNotifications: mocks.initLocal,
  showLocalNotification: mocks.showLocal,
  cancelNotification: mocks.cancelNotif,
  playNotificationSound: mocks.sound,
  navigateToChat: mocks.navigate,
}));

import { initPushNotifications, resetPushInitialization } from "../lib/push";

describe("push initialization coalescing", () => {
  beforeEach(() => {
    mocks.initLocal.mockClear();
    mocks.initPush.mockClear();
    resetPushInitialization();
  });

  it("runs one native init for concurrent calls of the same user", async () => {
    const [a, b] = await Promise.all([
      initPushNotifications("user-1"),
      initPushNotifications("user-1"),
      initPushNotifications("user-1"),
    ]);
    expect(mocks.initLocal).toHaveBeenCalledTimes(1);
    expect(mocks.initPush).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ platform: "android", token: "fcm-user-1" });
    expect(b).toEqual(a);
  });

  it("does not reuse an in-flight init of another account", async () => {
    const p1 = initPushNotifications("user-1");
    const p2 = initPushNotifications("user-2");
    const [a, b] = await Promise.all([p1, p2]);
    expect(mocks.initPush).toHaveBeenCalledTimes(2);
    expect(a?.token).toBe("fcm-user-1");
    expect(b?.token).toBe("fcm-user-2");
  });
});
