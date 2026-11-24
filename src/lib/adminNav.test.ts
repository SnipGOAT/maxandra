import { describe, it, expect } from "vitest";
import { ADMIN_NAV, adminSectionForRoute } from "./adminNav";
import { parseRoute } from "./router";

describe("adminNav", () => {
  it("содержит все ключевые разделы управления мессенджером", () => {
    const ids = ADMIN_NAV.map((n) => n.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "dashboard",
        "users",
        "chats",
        "channels",
        "groups",
        "messages",
        "security",
        "moderation",
        "support",
        "audit",
        "settings",
      ])
    );
  });

  it("каждый пункт ведёт на защищённый /admin-маршрут", () => {
    for (const item of ADMIN_NAV) {
      expect(item.path.startsWith("/admin")).toBe(true);
    }
  });

  it("сопоставляет маршруты разделам", () => {
    const map: Array<[string, string]> = [
      ["/admin", "dashboard"],
      ["/admin/users", "users"],
      ["/admin/users/abc", "users"],
      ["/admin/chats", "chats"],
      ["/admin/chats/c1", "chats"],
      ["/admin/channels", "channels"],
      ["/admin/groups", "groups"],
      ["/admin/messages", "messages"],
      ["/admin/security", "security"],
      ["/admin/moderation", "moderation"],
      ["/admin/support", "support"],
      ["/admin/support/c1", "support"],
      ["/admin/audit", "audit"],
      ["/admin/settings", "settings"],
    ];
    for (const [path, section] of map) {
      expect(adminSectionForRoute(parseRoute(path))).toBe(section);
    }
  });
});
