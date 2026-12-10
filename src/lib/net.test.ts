import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../state/store", () => ({
  useApp: () => ({ isAdmin: true }),
}));

describe("net: админские API-помощники", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("adminGet добавляет префикс /api/admin и токен", async () => {
    const net = await import("./net");
    net.setToken("tok");
    await net.adminGet("/users?page=2");
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/users?page=2");
    expect((opts as RequestInit).headers).toMatchObject({ Authorization: "Bearer tok" });
  });

  it("adminPost отправляет JSON-тело", async () => {
    const net = await import("./net");
    net.setToken("tok");
    await net.adminPost("/users/u1/ban", { reason: "spam" });
    /* не-GET запросы сначала получают CSRF-токен — ищем именно админ-вызов */
    const [url, opts] = fetchMock.mock.calls.find((c) => String(c[0]).includes("/api/admin/"))!;
    expect(url).toBe("/api/admin/users/u1/ban");
    expect((opts as RequestInit).body).toBe(JSON.stringify({ reason: "spam" }));
  });

  it("adminDelete поддерживает DELETE-запросы", async () => {
    const net = await import("./net");
    net.setToken("tok");
    await net.adminDelete("/messages/m1");
    const [url, opts] = fetchMock.mock.calls.find((c) => String(c[0]).includes("/api/admin/"))!;
    expect(url).toBe("/api/admin/messages/m1");
    expect((opts as RequestInit).method).toBe("DELETE");
  });

  it("403 превращается в понятную ошибку доступа", async () => {
    const net = await import("./net");
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({ error: "forbidden: admin only" }),
    });
    await expect(net.adminGet("/users")).rejects.toThrow(/доступ/i);
  });
});
