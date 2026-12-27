import { useState } from "react";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { GlassButton, IconClose, IconWarning } from "./ui";

import { translate as __t } from "../lib/i18n";

export type ReportTargetType = "user" | "chat" | "message";

const REASONS: Array<{ id: string; label: string }> = [
  { id: "spam", label: "Спам и массовые рассылки" },
  { id: "scam", label: "Мошенничество или фишинг" },
  { id: "abuse", label: "Оскорбления и травля" },
  { id: "impersonation", label: "Выдают себя за другого" },
  { id: "illegal", label: "Незаконный контент" },
  { id: "other", label: "Другое" },
];

/** Модалка жалобы: сообщение, пользователь или чат/канал. */
export function ReportModal({
  open,
  targetType,
  targetId,
  targetLabel,
  chatId,
  messageId,
  onClose,
}: {
  open: boolean;
  targetType: ReportTargetType;
  targetId: string;
  targetLabel?: string;
  chatId?: string;
  messageId?: string;
  onClose: () => void;
}) {
  const { user, pushToast } = useApp();
  const [reason, setReason] = useState("spam");
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);

  if (!open) return null;

  const submit = async () => {
    if (!user) return;
    setSending(true);
    try {
      await net.apiReport({
        target_type: targetType,
        target_id: targetId,
        reason,
        details: details.trim(),
        chat_id: chatId,
        message_id: messageId,
      });
      pushToast("success", __t("Жалоба отправлена"), __t("Администраторы проверят её и примут меры"));
      setDetails("");
      onClose();
    } catch (err) {
      pushToast("error", __t("Не удалось отправить жалобу"), err instanceof Error ? err.message : undefined);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[rgba(0,0,0,0.55)]" onClick={onClose}>
      <div className="glass-panel rounded-[var(--radius-panel)] w-full max-w-[420px] p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-[var(--warning)]"><IconWarning size={20} /></span>
            <h2 className="font-display font-bold text-[17px] text-[var(--tx)]">{__t("Пожаловаться")}</h2>
          </div>
          <button onClick={onClose} aria-label={__t("Закрыть")} className="text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer">
            <IconClose size={19} />
          </button>
        </div>
        <p className="text-[12.5px] text-[var(--tx-dim)] mt-2">
          {targetLabel ? __t("Жалоба на {0}. ", { 0: targetLabel }) : ""}{__t("Расскажите, что не так — это поможет администраторам быстрее отреагировать.")}</p>

        <label className="block mt-4">
          <span className="block text-[11px] font-bold text-[var(--tx-dim)] mb-1">{__t("Причина")}</span>
          <select className="field" value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map((r) => (
              <option key={r.id} value={r.id}>{__t(r.label)}</option>
            ))}
          </select>
        </label>

        <label className="block mt-3">
          <span className="block text-[11px] font-bold text-[var(--tx-dim)] mb-1">{__t("Подробности (необязательно)")}</span>
          <textarea
            className="field min-h-[84px]"
            value={details}
            maxLength={1000}
            onChange={(e) => setDetails(e.target.value)}
            placeholder={__t("Что произошло? Ссылки, имена, время…")}
          />
        </label>

        <div className="flex gap-2 mt-4">
          <GlassButton variant="soft" size="md" className="flex-1" onClick={onClose}>{__t("Отмена")}</GlassButton>
          <GlassButton variant="primary" size="md" className="flex-1" disabled={sending} onClick={() => void submit()}>
            {sending ? __t("Отправляем…") : __t("Отправить жалобу")}
          </GlassButton>
        </div>
      </div>
    </div>
  );
}
