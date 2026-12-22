import { describe, it, expect, beforeAll } from "vitest";

let core: {
  DEFAULT_ADMIN_SETTINGS: Record<string, number>;
  sanitizeSettings: (patch: Record<string, unknown>) => Record<string, number | string>;
  classifySeverity: (type: string) => "low" | "medium" | "high" | "critical";
  detectSpam: (
    rows: Array<{ sender_id: string; chat_id: string; created_at: number; text?: string }>,
    settings: Record<string, number>,
    nowTs: number
  ) => Array<{ userId: string; chatId: string; count: number; type: string; severity: string }>;
  isPhishing: (text: string, domains: string[]) => boolean;
  isValidReportTarget: (targetType: string) => boolean;
  isValidSupportStatus: (status: string) => boolean;
};

beforeAll(async () => {
  // Dynamic import for CJS module in ESM environment
  const mod = await import("../../server/admin-core.cjs");
  // CJS modules loaded via ESM have exports on the default property or directly
  core = (mod.default || mod) as typeof core;
  if (!core || !core.DEFAULT_ADMIN_SETTINGS) {
    throw new Error("Failed to load admin-core.cjs: " + JSON.stringify(Object.keys(mod || {})));
  }
});

describe("admin-core: настройки", () => {
  it("содержит безопасные значения по умолчанию", () => {
    expect(core.DEFAULT_ADMIN_SETTINGS.spam_messages_per_minute).toBeGreaterThan(0);
    expect(core.DEFAULT_ADMIN_SETTINGS.spam_window_ms).toBeGreaterThan(0);
    expect(core.DEFAULT_ADMIN_SETTINGS.reports_for_autoban).toBeGreaterThan(0);
  });

  it("sanitizeSettings отбрасывает неизвестные и нечисловые значения", () => {
    const out = core.sanitizeSettings({ spam_messages_per_minute: 10, evil: "x", reports_for_autoban: "abc" });
    expect(out.spam_messages_per_minute).toBe(10);
    expect(out).not.toHaveProperty("evil");
    expect(out.reports_for_autoban).toBe(core.DEFAULT_ADMIN_SETTINGS.reports_for_autoban);
  });

  it("sanitizeSettings не даёт выставить опасные пороги ниже минимума", () => {
    const out = core.sanitizeSettings({ spam_messages_per_minute: 0 });
    expect(out.spam_messages_per_minute).toBeGreaterThanOrEqual(2);
  });

  it("обрезает слишком длинные фишинговые домены", () => {
    const out = core.sanitizeSettings({ phishing_domains: "a".repeat(500) + ",ok.tk" });
    const domains = String(out.phishing_domains).split(",");
    expect(domains[0].length).toBeLessThanOrEqual(120);
    expect(domains).toContain("ok.tk");
  });
});

describe("admin-core: классификация инцидентов", () => {
  it("критичными считаются взлом и фишинг", () => {
    expect(core.classifySeverity("account_takeover")).toBe("critical");
    expect(core.classifySeverity("phishing_link")).toBe("critical");
  });
  it("спам — высокий, аномалия входа — средний, прочее — низкий", () => {
    expect(core.classifySeverity("mass_messages")).toBe("high");
    expect(core.classifySeverity("login_anomaly")).toBe("medium");
    expect(core.classifySeverity("whatever")).toBe("low");
  });
});

describe("admin-core: обнаружение спама", () => {
  const nowTs = 1_700_000_000_000;

  it("находит пользователя, превысившего порог сообщений в окне", () => {
    const settings = { ...core.DEFAULT_ADMIN_SETTINGS, spam_messages_per_minute: 5, spam_window_ms: 60_000 };
    const rows = Array.from({ length: 7 }, () => ({
      sender_id: "u1",
      chat_id: "c1",
      created_at: nowTs - 1000,
    }));
    const events = core.detectSpam(rows, settings, nowTs);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ userId: "u1", chatId: "c1", count: 7, type: "mass_messages" });
  });

  it("игнорирует сообщения вне окна и нормальную активность", () => {
    const settings = { ...core.DEFAULT_ADMIN_SETTINGS, spam_messages_per_minute: 5, spam_window_ms: 60_000 };
    const rows = [
      ...Array.from({ length: 7 }, () => ({ sender_id: "old", chat_id: "c1", created_at: nowTs - 10 * 60_000 })),
      ...Array.from({ length: 3 }, () => ({ sender_id: "ok", chat_id: "c2", created_at: nowTs - 1000 })),
    ];
    expect(core.detectSpam(rows, settings, nowTs)).toHaveLength(0);
  });
});

describe("admin-core: фишинг и цели жалоб", () => {
  it("распознаёт подозрительные домены", () => {
    expect(core.isPhishing("зайди на http://free-money.tk/promo", ["free-money.tk"])).toBe(true);
    expect(core.isPhishing("обычный текст без ссылок", ["free-money.tk"])).toBe(false);
  });

  it("разрешает только известные типы целей жалоб", () => {
    expect(core.isValidReportTarget("user")).toBe(true);
    expect(core.isValidReportTarget("chat")).toBe(true);
    expect(core.isValidReportTarget("message")).toBe(true);
    expect(core.isValidReportTarget("planet")).toBe(false);
  });

  it("разрешает только известные статусы обращений", () => {
    expect(core.isValidSupportStatus("new")).toBe(true);
    expect(core.isValidSupportStatus("in_progress")).toBe(true);
    expect(core.isValidSupportStatus("resolved")).toBe(true);
    expect(core.isValidSupportStatus("hacked")).toBe(false);
  });
});