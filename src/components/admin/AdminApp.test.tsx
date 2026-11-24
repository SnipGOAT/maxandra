import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  state: {
    isAdmin: true,
    user: { id: "a1", name: "Admin", username: "admin", avatar: null, status: "", is_admin: 1 },
    pushToast: vi.fn(),
  },
}));

vi.mock("../../state/store", () => ({
  useApp: () => h.state,
}));

const netMock = vi.hoisted(() => ({
  adminGet: vi.fn(),
  adminPost: vi.fn(),
  adminDelete: vi.fn(),
}));

vi.mock("../../lib/net", () => netMock);

import { AdminApp } from "./AdminApp";

beforeEach(() => {
  vi.clearAllMocks();
  netMock.adminGet.mockResolvedValue({
    daily: [],
    totals: { total_users: 0, total_chats: 0, total_messages: 0, total_admins: 1, banned_users: 0, avg_dau: 0, avg_messages_per_day: 0 },
    retention: [],
    users: [],
    total: 0,
    chats: [],
    messages: [],
    events: [],
    reports: [],
    tickets: [],
    logs: [],
    settings: {},
  });
  window.history.replaceState({}, "", "/admin");
  h.state.isAdmin = true;
  h.state.user = { id: "a1", name: "Admin", username: "admin", avatar: null, status: "", is_admin: 1 };
});

describe("AdminApp: защита маршрутов", () => {
  it("обычный аккаунт видит ошибку доступа и не получает навигацию админа", async () => {
    h.state.isAdmin = false;
    h.state.user.is_admin = 0;
    window.history.replaceState({}, "", "/admin/users");
    render(<AdminApp />);

    expect(await screen.findByTestId("admin-forbidden")).toBeInTheDocument();
    expect(screen.getByText(/доступ запрещён/i)).toBeInTheDocument();
    expect(screen.queryByText("Пользователи")).not.toBeInTheDocument();
    expect(netMock.adminGet).not.toHaveBeenCalled();
  });

  it("гость без пользователя не видит админ-контент", async () => {
    h.state.isAdmin = false;
    (h.state as unknown as { user: null }).user = null;
    render(<AdminApp />);
    expect(await screen.findByTestId("admin-forbidden")).toBeInTheDocument();
  });
});

describe("AdminApp: навигация и разделы", () => {
  it("админ видит панель и все разделы меню", async () => {
    render(<AdminApp />);
    expect(await screen.findByText("Панель администратора")).toBeInTheDocument();
    for (const label of ["Дашборд", "Пользователи", "Чаты", "Каналы", "Группы", "Сообщения", "Безопасность", "Жалобы", "Поддержка", "Аудит", "Настройки"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });

  it("по адресу /admin/users открывается раздел пользователей с поиском", async () => {
    window.history.replaceState({}, "", "/admin/users");
    render(<AdminApp />);
    expect(await screen.findByRole("heading", { name: "Пользователи" })).toBeInTheDocument();
    expect(await screen.findByPlaceholderText(/поиск/i)).toBeInTheDocument();
    await waitFor(() => expect(netMock.adminGet).toHaveBeenCalledWith(expect.stringContaining("/users")));
  });

  it("по адресу /admin/chats открывается раздел чатов", async () => {
    window.history.replaceState({}, "", "/admin/chats");
    render(<AdminApp />);
    expect(await screen.findByRole("heading", { name: "Чаты" })).toBeInTheDocument();
  });

  it.each([
    ["/admin/users", "Пользователи"],
    ["/admin/chats", "Чаты"],
    ["/admin/channels", "Каналы"],
    ["/admin/groups", "Группы"],
    ["/admin/messages", "Сообщения"],
    ["/admin/security", "Безопасность"],
    ["/admin/moderation", "Жалобы"],
    ["/admin/support", "Поддержка"],
    ["/admin/audit", "Аудит действий"],
    ["/admin/settings", "Настройки"],
  ])("раздел %s рендерится без ошибок", async (path, heading) => {
    window.history.replaceState({}, "", path);
    render(<AdminApp />);
    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument();
  });
});
