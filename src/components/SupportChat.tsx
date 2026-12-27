import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { GlassButton, IconClose, IconSend, IconShield } from "./ui";
import { ModalShell } from "./ChatParts";

import { translate as __t } from "../lib/i18n";

type SupportMessage = { id: string; message: string; created_at: number; sender_id: string };
const sameSupportMessages = (a: SupportMessage[], b: SupportMessage[]) =>
  a.length === b.length && a.every((m, i) => m.id === b[i].id && m.message === b[i].message && m.sender_id === b[i].sender_id);

export default function SupportChat({ onClose }: { onClose: () => void }) {
  const { user, pushToast } = useApp();
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const pendingIdsRef = useRef<Set<string>>(new Set());

  const load = useCallback(async (silent = false) => {
    if (!user) return;
    if (!silent) setLoading(true);
    try {
      const data = await net.apiSupportList();
      if (data?.messages) {
        const incoming = data.messages as SupportMessage[];
        for (const id of [...pendingIdsRef.current]) {
          if (incoming.some((m) => m.id === id)) pendingIdsRef.current.delete(id);
        }
        setMessages((prev) => {
          const pending = prev.filter((m) => pendingIdsRef.current.has(m.id) && !incoming.some((x) => x.id === m.id));
          const merged = [...incoming, ...pending];
          return sameSupportMessages(prev, merged) ? prev : merged;
        });
      }
    } catch { /* ignored */ } finally {
      if (!silent) setLoading(false);
    }
  }, [user]);

  useEffect(() => { void load(); }, [load]);
  /* Ответ администратора приходит в этот чат асинхронно — тихо обновляем
     историю, пока модалка поддержки открыта. */
  useEffect(() => {
    const iv = window.setInterval(() => { void load(true); }, 4000);
    return () => window.clearInterval(iv);
  }, [load]);

  const scrollBottom = () => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  };

  useEffect(() => { if (nearBottomRef.current) scrollBottom(); }, [messages]);

  const send = async () => {
    if (!input.trim() || sending) return;
    const text = input.trim();
    setSending(true);
    try {
      const res = await net.apiSupportSend(text);
      if (res) {
        setInput("");
        pendingIdsRef.current.add(res.id);
        nearBottomRef.current = true;
        setMessages((prev) => [...prev.filter((m) => m.id !== res.id), { id: res.id, message: text, created_at: res.created_at, sender_id: user?.id ?? "" }]);
        scrollBottom();
      } else {
        pushToast("error", __t("Ошибка"), __t("Не удалось отправить сообщение"));
      }
    } catch {
      /* Черновик не стираем: пользователь сможет повторить отправку. */
      pushToast("error", __t("Ошибка"), __t("Не удалось отправить сообщение"));
    } finally {
      setSending(false);
    }
  };

  if (!user) return null;

  return (
    <ModalShell onClose={onClose} width={420}>
      <div className="flex flex-col gap-2 h-[min(72dvh,560px)] min-h-0">
        <div className="flex items-center gap-2">
          <IconShield size={20} />
          <h3 className="font-bold text-[var(--tx)]">{__t("Поддержка")}</h3>
        </div>
        <p className="text-[12.5px] text-[var(--tx-dim)]">
          {__t("Напишите ваше сообщение в поддержку. Администратор ответит в этом чате.")}</p>

        <div
          className="flex-1 min-h-0 overflow-y-auto pr-2 scroll-slim"
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
        >
          {loading ? (
            <div className="py-4 text-center text-[var(--tx-faint)]">{__t("Загрузка…")}</div>
          ) : messages.length === 0 ? (
            <div className="py-4 text-center text-[var(--tx-faint)]">{__t("Сообщений ещё нет. Напишите первое.")}</div>
          ) : (
            <div className="flex flex-col gap-2.5 px-2">
              {messages.map((m) => (
                <div key={m.id} className={`cv-bubble flex ${m.sender_id === user.id ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[80%] min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap px-3 py-2 rounded-[14px] text-[13px] leading-relaxed ${
                    m.sender_id === user.id
                      ? "bg-[var(--acc)] text-[var(--acc-ink)] rounded-tr-none"
                      : "bg-[var(--g-hover)] text-[var(--tx)] rounded-tl-none"
                  }`}>
                    {m.message}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="mt-3 flex items-center gap-2 border-t border-[var(--g-border)] pt-3">
          <textarea
            rows={1}
            className="flex-1 field bg-transparent text-[var(--tx)] placeholder-[var(--tx-faint)] resize-none"
            placeholder={__t("Ваше сообщение…")}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
            disabled={sending || !user}
          />
          <GlassButton variant="primary" size="sm" onClick={send} disabled={sending || !input.trim() || !user} aria-label={__t("Отправить сообщение")} title={__t("Отправить")}>
            <IconSend size={18} />
          </GlassButton>
          <GlassButton variant="soft" size="sm" onClick={onClose} aria-label={__t("Закрыть поддержку")} title={__t("Закрыть")}>
            <IconClose size={18} />
          </GlassButton>
        </div>
      </div>
    </ModalShell>
  );
}
