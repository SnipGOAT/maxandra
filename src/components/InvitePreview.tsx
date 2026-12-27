import { motion } from "framer-motion";
import { useApp } from "../state/store";
import { plural } from "../lib/utils";
import { Avatar, IconClose, IconMegaphone, IconUsers, MODAL_BACKDROP, Spinner } from "./ui";

import { translate as __t } from "../lib/i18n";

/**
 * Превью канала/группы перед вступлением.
 * Появляется при переходе по ссылке-приглашению, если пользователь ещё не участник:
 * показывает аватар, название, тип и число участников/подписчиков + кнопку «Вступить».
 */
export default function InvitePreviewModal() {
  const { invitePreview, joiningInvite, acceptInvite, closeInvitePreview } = useApp();
  if (!invitePreview) return null;

  const isChannel = invitePreview.type === "channel";
  const countLabel = isChannel
    ? `${invitePreview.members} ${plural(invitePreview.members, __t("подписчик"), __t("подписчика"), __t("подписчиков"))}`
    : `${invitePreview.members} ${plural(invitePreview.members, __t("участник"), __t("участника"), __t("участников"))}`;

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.32, ease: "easeOut" }}
      className="fixed inset-0 z-[75] flex items-center justify-center p-4"
      style={MODAL_BACKDROP}
      onClick={closeInvitePreview}
    >
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, pointerEvents: "none" }}
        transition={{ duration: 0.36, ease: "easeOut" }}
        onClick={(e) => e.stopPropagation()}
        className="glass-panel rounded-[var(--radius-panel)] w-full max-w-[380px] overflow-hidden"
      >
        <div className="relative h-[86px] overflow-hidden bg-[var(--acc)]">
          <button
            onClick={closeInvitePreview}
            aria-label={__t("Закрыть")}
            className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center text-[var(--acc-ink)] bg-black/15 cursor-pointer control-motion hover:opacity-90"
          >
            <IconClose size={16} />
          </button>
        </div>

        {/* аватар, «парящий» над шапкой */}
        <div className="px-6 -mt-11">
          <motion.div
            initial={{ scale: 0.7, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 300, damping: 20, delay: 0.06 }}
            className="inline-block rounded-full p-[3px]"
            style={{ background: "var(--acc)" }}
          >
            <div className="rounded-full overflow-hidden border-[3px] border-[var(--bg-1)]">
              <Avatar name={invitePreview.title || "?"} avatar={invitePreview.avatar} size={86} />
            </div>
          </motion.div>
        </div>

        <div className="px-6 pt-3 pb-6 text-center">
          <div className="flex items-center justify-center gap-1.5 mb-1">
            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold"
              style={{ background: "color-mix(in srgb, var(--acc) 20%, transparent)", color: "var(--acc)" }}>
              {isChannel ? <IconMegaphone size={12} sw={2.4} /> : <IconUsers size={12} sw={2.4} />}
              {isChannel ? __t("Канал") : __t("Группа")}
            </span>
            {invitePreview.privacy === "private" && (
              <span className="rounded-full px-2 py-0.5 text-[10.5px] font-bold"
                style={{ background: "color-mix(in srgb, var(--tx-faint) 22%, transparent)", color: "var(--tx-dim)" }}>
                {__t("приватный")}</span>
            )}
          </div>

          <h2 className="font-display font-bold text-[20px] leading-tight text-[var(--tx)] break-words">{invitePreview.title}</h2>
          {invitePreview.description && (
            <p className="text-[13px] text-[var(--tx-dim)] mt-1.5 leading-snug line-clamp-2">{invitePreview.description}</p>
          )}
          <div className="text-[13px] font-semibold text-[var(--acc)] mt-2">{countLabel}</div>

          <p className="text-[12.5px] text-[var(--tx-faint)] mt-3 leading-relaxed">
            {isChannel ? __t("Вы ещё не подписаны на этот канал.") : __t("Вы ещё не участник этой группы.")} {__t("Вступите, чтобы видеть публикации в своей ленте.")}</p>

          <button type="button"
            onClick={() => void acceptInvite()}
            disabled={joiningInvite}
            className="mt-5 w-full rounded-[var(--radius-control)] py-3 text-[15px] font-bold text-[var(--acc-ink)] cursor-pointer control-motion hover:opacity-90 disabled:opacity-70 disabled:cursor-wait flex items-center justify-center gap-2"
            style={{ background: "var(--acc)" }}
          >
            {joiningInvite ? <Spinner size={18} /> : <IconUsers size={18} sw={2.2} />}
            {joiningInvite ? __t("Вступаем…") : isChannel ? __t("Подписаться") : __t("Вступить")}
          </button>

          <button onClick={closeInvitePreview}
            className="mt-2.5 w-full rounded-2xl py-2.5 text-[13.5px] font-bold text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer control-motion">
            {__t("Не сейчас")}</button>
        </div>
      </motion.div>
    </motion.div>
  );
}
