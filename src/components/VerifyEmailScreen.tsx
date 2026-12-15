import { useEffect, useRef, useState } from "react";
import * as net from "../lib/net";
import { navigate } from "../lib/router";
import { GlassButton, IconAlert, IconCheck, LogoMark, Spinner } from "./ui";

type VerifyState =
  | { kind: "loading" }
  | { kind: "success" }
  | { kind: "invalid" }
  | { kind: "expired" };

/**
 * Страница подтверждения email (/verify-email?token=... из письма).
 * Раньше ссылка вела прямо на API и показывала голый JSON — теперь это
 * полноценная страница: подтверждение происходит на сервере, пользователь
 * видит результат и кнопку перехода ко входу/регистрации.
 * Старые письма со ссылкой /api/auth/verify-email сервер редиректит сюда
 * с ?status=success|expired|invalid — тогда повторного POST не нужно.
 */
export default function VerifyEmailScreen() {
  const [state, setState] = useState<VerifyState>({ kind: "loading" });
  const postedRef = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get("status");
    if (status === "success") { setState({ kind: "success" }); return; }
    if (status === "expired") { setState({ kind: "expired" }); return; }
    if (status === "invalid") { setState({ kind: "invalid" }); return; }
    const token = params.get("token") || "";
    if (!token) { setState({ kind: "invalid" }); return; }
    if (postedRef.current) return;
    postedRef.current = true;
    void net.authVerifyEmail(token).then((r) => {
      if (r.ok) setState({ kind: "success" });
      else setState({ kind: r.code === "expired" ? "expired" : "invalid" });
    });
  }, []);

  const goToAuth = (mode: "login" | "register") => {
    try {
      sessionStorage.setItem("maxandra.authStep", "2");
      sessionStorage.setItem("maxandra.authMode", mode);
    } catch { /* noop */ }
    navigate("/", true);
  };

  return (
    <div className="h-full flex items-center justify-center p-4 overflow-y-auto scroll-slim">
      <div className="glass-deep rounded-[28px] w-full max-w-[420px] p-8 flex flex-col items-center text-center my-auto">
        <LogoMark size={44} festive />
        {state.kind === "loading" && (
          <>
            <div className="mt-5 mb-3"><Spinner size={34} /></div>
            <h1 className="font-display font-bold text-[19px] text-[var(--tx)]">Проверяем ссылку…</h1>
            <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mt-2">Подтверждаем адрес электронной почты на сервере.</p>
          </>
        )}
        {state.kind === "success" && (
          <>
            <span className="mt-5 w-16 h-16 rounded-full flex items-center justify-center text-[var(--acc-ink)]" style={{ background: "var(--acc-grad)", boxShadow: "0 10px 30px rgba(0,0,0,0.35)" }}>
              <IconCheck size={30} sw={2.6} />
            </span>
            <h1 className="font-display font-bold text-[20px] text-[var(--tx)] mt-4">Email подтверждён</h1>
            <p className="text-[13.5px] text-[var(--tx-dim)] leading-relaxed mt-2">
              Аккаунт активирован. Теперь войдите с вашим логином и паролем — или создайте новый аккаунт, если это была пробная регистрация.
            </p>
            <GlassButton variant="primary" className="w-full mt-6" onClick={() => goToAuth("login")}>Перейти ко входу</GlassButton>
            <button type="button" onClick={() => goToAuth("register")} className="mt-3 text-[13px] font-semibold text-[var(--acc)] hover:underline cursor-pointer">
              Нет аккаунта? Зарегистрироваться
            </button>
          </>
        )}
        {(state.kind === "invalid" || state.kind === "expired") && (
          <>
            <span className="mt-5 w-16 h-16 rounded-full flex items-center justify-center text-[#ffb3c4]" style={{ background: "rgba(255,90,130,0.16)", border: "1px solid rgba(255,90,130,0.4)" }}>
              <IconAlert size={30} sw={2.2} />
            </span>
            <h1 className="font-display font-bold text-[20px] text-[var(--tx)] mt-4">
              {state.kind === "expired" ? "Ссылка истекла" : "Ссылка недействительна"}
            </h1>
            <p className="text-[13.5px] text-[var(--tx-dim)] leading-relaxed mt-2">
              {state.kind === "expired"
                ? "Ссылка подтверждения действует 24 часа. Войдите в аккаунт — приложение предложит отправить письмо повторно."
                : "Возможно, ссылка уже была использована или повреждена. Войдите в аккаунт — при необходимости письмо можно отправить заново."}
            </p>
            <GlassButton variant="primary" className="w-full mt-6" onClick={() => goToAuth("login")}>Ко входу</GlassButton>
            <button type="button" onClick={() => goToAuth("register")} className="mt-3 text-[13px] font-semibold text-[var(--acc)] hover:underline cursor-pointer">
              Создать аккаунт
            </button>
          </>
        )}
      </div>
    </div>
  );
}
