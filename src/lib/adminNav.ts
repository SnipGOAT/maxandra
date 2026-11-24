import type { Route } from "./router";

export type AdminSectionId =
  | "dashboard"
  | "users"
  | "chats"
  | "channels"
  | "groups"
  | "messages"
  | "security"
  | "moderation"
  | "support"
  | "audit"
  | "settings";

export interface AdminNavItem {
  id: AdminSectionId;
  path: string;
  label: string;
  hint: string;
}

/** Единый список разделов админки. Порядок = порядок в боковом меню. */
export const ADMIN_NAV: AdminNavItem[] = [
  { id: "dashboard", path: "/admin", label: "Дашборд", hint: "Сводка и метрики" },
  { id: "users", path: "/admin/users", label: "Пользователи", hint: "Аккаунты, сессии, блокировки" },
  { id: "chats", path: "/admin/chats", label: "Чаты", hint: "Все диалоги и группы" },
  { id: "channels", path: "/admin/channels", label: "Каналы", hint: "Публичные каналы и спам" },
  { id: "groups", path: "/admin/groups", label: "Группы", hint: "Групповые чаты" },
  { id: "messages", path: "/admin/messages", label: "Сообщения", hint: "Поиск и удаление контента" },
  { id: "security", path: "/admin/security", label: "Безопасность", hint: "Взломы, фишинг, аномалии" },
  { id: "moderation", path: "/admin/moderation", label: "Жалобы", hint: "Репорты пользователей" },
  { id: "support", path: "/admin/support", label: "Поддержка", hint: "Обращения пользователей" },
  { id: "audit", path: "/admin/audit", label: "Аудит", hint: "Действия администраторов" },
  { id: "settings", path: "/admin/settings", label: "Настройки", hint: "Пороги и авто-действия" },
];

const ROUTE_TO_SECTION: Partial<Record<Route["name"], AdminSectionId>> = {
  adminDashboard: "dashboard",
  adminUsers: "users",
  adminUserDetail: "users",
  adminChats: "chats",
  adminChatDetail: "chats",
  adminChannels: "channels",
  adminGroups: "groups",
  adminMessages: "messages",
  adminSecurity: "security",
  adminModeration: "moderation",
  adminInvestigate: "moderation",
  adminSupport: "support",
  adminSupportTicket: "support",
  adminAudit: "audit",
  adminSettings: "settings",
  adminAutomation: "settings",
};

export function adminSectionForRoute(route: Route): AdminSectionId {
  return ROUTE_TO_SECTION[route.name] ?? "dashboard";
}
