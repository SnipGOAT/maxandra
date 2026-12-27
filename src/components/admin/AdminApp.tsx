import { useApp } from "../../state/store";
import { useRoute, navigate } from "../../lib/router";
import { ADMIN_NAV, adminSectionForRoute } from "../../lib/adminNav";
import type { AdminSectionId } from "../../lib/adminNav";
import { GlassButton, IconShield, IconBack, ErrorBoundary } from "../ui";
import { AdminDashboard } from "./Dashboard";
import { AdminUsers } from "./UsersManagement";
import { AdminChats } from "./ChatsManagement";
import { AdminMessages } from "./MessagesManagement";
import { AdminSecurity } from "./SecurityDashboard";
import { AdminModeration } from "./ModerationPage";
import { AdminSupport } from "./SupportPage";
import { AdminAudit } from "./AuditLog";
import { AdminSettings } from "./SettingsPage";

import { translate as __t } from "../../lib/i18n";

function AdminAppInner() {
  const { user, isAdmin } = useApp();
  const route = useRoute();
  const section = adminSectionForRoute(route);

  const allowed = !!user && user.is_admin === 1 && isAdmin;
  if (!allowed) {
    return (
      <div className="h-full flex items-center justify-center p-6" data-testid="admin-forbidden">
        <div className="glass-deep rounded-[var(--radius-panel)] p-8 max-w-[380px] text-center">
          <div className="flex justify-center mb-3 text-[var(--danger)]">
            <IconShield size={44} />
          </div>
          <h1 className="font-display font-bold text-[20px] text-[var(--tx)]">{__t("Доступ запрещён")}</h1>
          <p className="text-[13.5px] text-[var(--tx-dim)] mt-2 leading-relaxed">
            {__t("Эта страница доступна только администраторам. Обратитесь к владельцу мессенджера, если вам нужны права.")}</p>
          <GlassButton variant="primary" className="mt-5" onClick={() => navigate("/", true)}>
            {__t("Вернуться в чаты")}</GlassButton>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex min-h-0" data-testid="admin-app">
      <aside className="hidden lg:flex w-[236px] shrink-0 flex-col glass-panel glass-panel--side min-h-0">
        <div className="px-4 pt-5 pb-3 flex items-center gap-2.5">
          <span className="text-[var(--acc)]">
            <IconShield size={22} />
          </span>
          <div className="min-w-0">
            <div className="font-display font-bold text-[15px] text-[var(--tx)] leading-tight">{__t("Админ-центр")}</div>
            <div className="text-[10.5px] text-[var(--tx-faint)] truncate">@{user.username}</div>
          </div>
        </div>
        <nav className="flex-1 overflow-y-auto scroll-slim px-2 pb-3 space-y-0.5">
          {ADMIN_NAV.map((item) => (
            <SidebarItem key={item.id} id={item.id} label={item.label} hint={item.hint} active={section === item.id} onClick={() => navigate(item.path)} />
          ))}
        </nav>
        <button
          onClick={() => navigate("/", true)}
          className="m-2 flex items-center gap-2 rounded-xl px-3 py-2 text-[12px] font-bold text-[var(--tx-dim)] hover:bg-[var(--g-hover)] cursor-pointer">
          <IconBack size={16} />
          {__t("Выйти из админки")}</button>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        <div className="lg:hidden overflow-x-auto scroll-slim border-b border-[var(--g-border)] px-2 py-2 flex gap-1.5 shrink-0">
          {ADMIN_NAV.map((item) => (
            <button
              key={item.id}
              onClick={() => navigate(item.path)}
              className={`shrink-0 rounded-[var(--radius-control)] px-3 py-1.5 text-[12px] font-bold control-motion cursor-pointer ${
                section === item.id ? "bg-[var(--acc)] text-[var(--acc-ink)]" : "text-[var(--tx-dim)] bg-[var(--g-hover)]"
              }`}>
              {__t(item.label)}
            </button>
          ))}
        </div>
        <main className="flex-1 min-h-0 overflow-y-auto scroll-slim p-4 sm:p-6">
          <SectionView section={section} />
        </main>
      </div>
    </div>
  );
}

function SidebarItem({
  id,
  label,
  hint,
  active,
  onClick,
}: {
  id: AdminSectionId;
  label: string;
  hint: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      data-nav={id}
      onClick={onClick}
      className={`w-full text-left rounded-xl px-3 py-2 control-motion cursor-pointer ${
        active ? "bg-[var(--g-hover)] text-[var(--tx)]" : "text-[var(--tx-dim)] hover:bg-[var(--g-hover)]"
      }`}>
      <div className="text-[13px] font-bold leading-tight">{__t(label)}</div>
      <div className="text-[10.5px] text-[var(--tx-faint)] leading-tight mt-0.5">{__t(hint)}</div>
    </button>
  );
}

function SectionView({ section }: { section: AdminSectionId }) {
  switch (section) {
    case "users":
      return <AdminUsers />;
    case "chats":
      return <AdminChats mode="all" />;
    case "channels":
      return <AdminChats mode="channel" />;
    case "groups":
      return <AdminChats mode="group" />;
    case "messages":
      return <AdminMessages />;
    case "security":
      return <AdminSecurity />;
    case "moderation":
      return <AdminModeration />;
    case "support":
      return <AdminSupport />;
    case "audit":
      return <AdminAudit />;
    case "settings":
      return <AdminSettings />;
    case "dashboard":
    default:
      return <AdminDashboard />;
  }
}

export function AdminApp() {
  return (
    <ErrorBoundary name="AdminPanel" fallback={
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="glass-deep rounded-[var(--radius-panel)] p-8 max-w-[400px] text-center">
          <div className="font-display font-bold text-[20px] text-[var(--tx)]">{__t("Ошибка в админ-панели")}</div>
          <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">
            {__t("Не удалось загрузить админ-панель. Попробуйте перезагрузить.")}</p>
          <GlassButton variant="primary" className="mt-5" onClick={() => window.location.reload()}>
            {__t("Перезагрузить")}</GlassButton>
        </div>
      </div>
    }>
      <AdminAppInner />
    </ErrorBoundary>
  );
}
