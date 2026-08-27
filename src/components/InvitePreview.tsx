import { motion } from "framer-motion";
import { useApp } from "../state/store";
import { plural } from "../lib/utils";
import { Avatar, IconClose, IconMegaphone, IconUsers, Spinner } from "./ui";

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
    ? `${invitePreview.members} ${plural(invitePreview.members, "подписчик", "подписчика", "подписчиков")}`
    : `${invitePreview.members} ${plural(invitePreview.members, "участник", "участника", "участников")}`;

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, pointerEvents: "none" }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      className="fixed inset-0 z-[75] flex items-center justify-center p-4"
      style={{ background: "rgba(3,9,17,0.62)", backdropFilter: "blur(12px)" }}
      onClick={closeInvitePreview}
    >
      <motion.div
        initial={{ scale: 0.9, y: 26, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        exit={{ scale: 0.94, y: 16, opacity: 0, pointerEvents: "none" }}
        transition={{ type: "spring", stiffness: 340, damping: 28 }}
        onClick={(e) => e.stopPropagation()}
        className="glass-deep rounded-[28px] w-full max-w-[380px] overflow-hidden"
      >
        {/* декоративная шапка с акцентным свечением */}
        <div className="relative h-[86px] overflow-hidden" style={{ background: "var(--acc-grad)", opacity: 0.95 }}>
          <div className="absolute inset-0" style={{ background: "radial-gradient(120% 160% at 50% -40%, rgba(255,255,255,0.5), transparent 60%)" }} />
          <button
            onClick={closeInvitePreview}
            aria-label="Закрыть"
            className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center text-white/90 hover:text-white cursor-pointer transition-colors"
            style={{ background: "rgba(0,0,0,0.22)", backdropFilter: "blur(6px)" }}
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
            style={{ background: "var(--acc-grad)", boxShadow: "0 10px 30px rgba(0,0,0,0.45)" }}
          >
            <div className="rounded-full overflow-hidden" style={{ boxShadow: "0 0 0 3px var(--bg-1)" }}>
              <Avatar name={invitePreview.title || "?"} avatar={invitePreview.avatar} size={86} />
            </div>
          </motion.div>
        </div>

        <div className="px-6 pt-3 pb-6 text-center">
          <div className="flex items-center justify-center gap-1.5 mb-1">
            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wide"
              style={{ background: "color-mix(in srgb, var(--acc) 20%, transparent)", color: "var(--acc)" }}>
              {isChannel ? <IconMegaphone size={12} sw={2.4} /> : <IconUsers size={12} sw={2.4} />}
              {isChannel ? "Канал" : "Группа"}
            </span>
            {invitePreview.privacy === "private" && (
              <span className="rounded-full px-2 py-0.5 text-[10.5px] font-bold"
                style={{ background: "color-mix(in srgb, var(--tx-faint) 22%, transparent)", color: "var(--tx-dim)" }}>
                приватный
              </span>
            )}
          </div>

          <h2 className="font-display font-bold text-[20px] leading-tight text-[var(--tx)] break-words">{invitePreview.title}</h2>
          {invitePreview.description && (
            <p className="text-[13px] text-[var(--tx-dim)] mt-1.5 leading-snug line-clamp-2">{invitePreview.description}</p>
          )}
          <div className="text-[13px] font-semibold text-[var(--acc)] mt-2">{countLabel}</div>

          <p className="text-[12.5px] text-[var(--tx-faint)] mt-3 leading-relaxed">
            {isChannel ? "Вы ещё не подписаны на этот канал." : "Вы ещё не участник этой группы."} Вступите, чтобы видеть публикации в своей ленте.
          </p>

          <motion.button
            whileTap={{ scale: 0.97 }}
            onClick={() => void acceptInvite()}
            disabled={joiningInvite}
            className="mt-5 w-full rounded-2xl py-3 text-[15px] font-bold text-[var(--acc-ink)] cursor-pointer transition-transform hover:scale-[1.02] disabled:opacity-70 disabled:cursor-wait flex items-center justify-center gap-2"
            style={{ background: "var(--acc-grad)", boxShadow: "0 8px 24px color-mix(in srgb, var(--acc) 35%, transparent)" }}
          >
            {joiningInvite ? <Spinner size={18} /> : <IconUsers size={18} sw={2.2} />}
            {joiningInvite ? "Вступаем…" : isChannel ? "Подписаться" : "Вступить"}
          </motion.button>

          <button onClick={closeInvitePreview}
            className="mt-2.5 w-full rounded-2xl py-2.5 text-[13.5px] font-bold text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer transition-colors">
            Не сейчас
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
