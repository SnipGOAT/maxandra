import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Spinner } from "../ui";
import * as net from "../../lib/net";

import { getLanguage, translate as __t } from "../../lib/i18n";

export function AdminAttachment({ fileRef, image, name }: { fileRef: string; image?: boolean; name?: string | null }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let alive = true;
    void net.fileUrl(fileRef).then((u) => { if (alive && u) setUrl(u); });
    return () => { alive = false; };
  }, [fileRef]);
  if (!url) return <span className="text-[11px] text-[var(--tx-faint)]">{__t("Загрузка вложения…")}</span>;
  if (image) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block mt-1">
        <img src={url} alt={name || __t("Вложение")} className="max-h-28 rounded-lg border border-[var(--g-border)]" loading="lazy" />
      </a>
    );
  }
  return <a href={url} target="_blank" rel="noreferrer" className="text-[11px] text-[var(--acc)] underline break-all">{`${__t("Вложение:")} `}{name || fileRef}</a>;
}

export function AdminPageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="font-display font-bold text-[26px] text-[var(--tx)] truncate">{title}</h1>
        {description && <p className="text-[13px] text-[var(--tx-dim)] mt-1 leading-relaxed">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function AdminCard({
  title,
  hint,
  actions,
  children,
  className = "",
}: {
  title?: string;
  hint?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`glass rounded-[var(--radius-panel)] p-4 sm:p-5 ${className}`}>
      {(title || actions) && (
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            {title && <h2 className="font-bold text-[15px] text-[var(--tx)]">{title}</h2>}
            {hint && <p className="text-[12px] text-[var(--tx-dim)] mt-0.5">{hint}</p>}
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";
const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--g-hover)] text-[var(--tx-dim)]",
  success: "bg-[color-mix(in_srgb,var(--success)_14%,transparent)] text-[var(--success)]",
  warning: "bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] text-[var(--warning)]",
  danger: "bg-[color-mix(in_srgb,var(--danger)_14%,transparent)] text-[var(--danger)]",
  info: "bg-[color-mix(in_srgb,var(--info)_14%,transparent)] text-[var(--info)]",
};

export function AdminBadge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

export function AdminButton({
  children,
  onClick,
  variant = "secondary",
  disabled,
  title,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  title?: string;
  type?: "button" | "submit";
}) {
  const cls =
    variant === "primary"
      ? "text-[var(--acc-ink)] bg-[var(--acc)] hover:opacity-90"
      : variant === "danger"
        ? "text-[var(--danger)] border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] hover:bg-[var(--g-hover)]"
        : variant === "ghost"
          ? "text-[var(--tx-dim)] hover:bg-[var(--g-hover)]"
          : "text-[var(--tx)] border border-[var(--g-border)] hover:border-[var(--g-border-hi)]";
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-[var(--radius-control)] px-3 py-1.5 text-[12px] font-bold control-motion cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${cls}`}>
      {children}
    </button>
  );
}

export function AdminTable({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto -mx-1">
      <table className="w-full min-w-[560px] border-collapse text-left">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} className="px-3 py-2 text-[10.5px] font-bold text-[var(--tx-faint)] border-b border-[var(--g-border)]">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function AdminEmpty({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="py-10 text-center">
      <p className="text-[13px] text-[var(--tx-dim)]">{text}</p>
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

export function AdminLoading({ text = __t("Загружаем данные…") }: { text?: string }) {
  return (
    <div className="py-10 flex items-center justify-center gap-2.5 text-[13px] text-[var(--tx-dim)]">
      <Spinner size={18} />
      {text}
    </div>
  );
}

export function AdminError({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="rounded-[var(--radius-card)] notice-error px-4 py-3 text-[12.5px] flex items-center justify-between gap-3">
      <span>{text}</span>
      {onRetry && (
        <AdminButton variant="ghost" onClick={onRetry}>
          {__t("Повторить")}</AdminButton>
      )}
    </div>
  );
}

export function adminDate(ts?: number | null): string {
  if (!ts) return "—";
  try {
    return new Date(ts).toLocaleString(getLanguage() === "en" ? "en-US" : "ru-RU", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
}

export function adminShortDate(ts?: number | null): string {
  if (!ts) return "—";
  try {
    return new Date(ts).toLocaleDateString(getLanguage() === "en" ? "en-US" : "ru-RU", { day: "2-digit", month: "2-digit" });
  } catch {
    return "—";
  }
}

export function adminNum(value?: number | null): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return Number(value).toLocaleString(getLanguage() === "en" ? "en-US" : "ru-RU");
}

export const SEVERITY_TONE: Record<string, BadgeTone> = {
  critical: "danger",
  high: "danger",
  medium: "warning",
  low: "neutral",
};

export const SEVERITY_LABEL: Record<string, string> = {
  critical: "критично",
  high: "высокий",
  medium: "средний",
  low: "низкий",
};

export const EVENT_TYPE_LABEL: Record<string, string> = {
  account_takeover: "Взлом аккаунта",
  phishing_link: "Фишинговая ссылка",
  brute_force: "Подбор пароля",
  mass_messages: "Массовый спам",
  mass_invites: "Массовые приглашения",
  scam_report: "Жалоба на мошенничество",
  spam_report: "Жалоба на спам",
  login_anomaly: "Аномальный вход",
  suspicious_chat: "Подозрительный чат",
};

export const REPORT_REASON_LABEL: Record<string, string> = {
  spam: "Спам",
  scam: "Мошенничество",
  abuse: "Оскорбления",
  illegal: "Незаконный контент",
  impersonation: "Выдают себя за другого",
  other: "Другое",
};
