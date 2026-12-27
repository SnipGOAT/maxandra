import { useEffect, useRef, useState } from "react";
import { navigate } from "../lib/router";
import * as db from "../lib/db";
import { GlassButton, IconAlert, IconCheck, LogoMark, Spinner } from "./ui";

import { translate as __t } from "../lib/i18n";

type ResetState =
  | { kind: "loading" }
  | { kind: "form"; token: string }
  | { kind: "success" }
  | { kind: "error"; message: string };

/**
 * Страница сброса пароля (/reset-password?token=... из письма).
 * Пользователь вводит новый пароль; сервер проверяет токен (хранится как SHA-256),
 * обновляет пароль, сбрасывает блокировку входа и 2FA, отзывает все сессии.
 * После успеха — переход ко входу.
 */
export default function ResetPasswordScreen() {
  const [state, setState] = useState<ResetState>({ kind: "loading" });
  const postedRef = useRef(false);
  const [newPassword, setNewPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token") || "";
    if (!token) { setState({ kind: "error", message: __t("В ссылке нет токена сброса") }); return; }
    if (postedRef.current) return;
    setState({ kind: "form", token });
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (postedRef.current) return;
    if (!newPassword || newPassword.length < 8) { setFormError(__t("Пароль: минимум 8 символов")); return; }
    if (newPassword !== repeatPassword) { setFormError(__t("Пароли не совпадают")); return; }
    const token = state.kind === "form" ? state.token : "";
    postedRef.current = true;
    setFormError(null);
    setState({ kind: "loading" });
    try {
      await db.resetPasswordConfirm(token, newPassword);
      setState({ kind: "success" });
    } catch (e) {
      /* Возвращаем форму, чтобы можно было повторить попытку по той же ссылке
         (раньше оставалась только кнопка «Ко входу»). */
      postedRef.current = false;
      setFormError(e instanceof Error ? e.message : __t("Не удалось сбросить пароль"));
      setState({ kind: "form", token });
    }
  };

  const goToAuth = () => { navigate("/", true); };

  return (
    <div className="h-full flex items-center justify-center p-4 overflow-y-auto scroll-slim">
      <div className="glass-deep rounded-[var(--radius-panel)] w-full max-w-[420px] p-8 flex flex-col items-center text-center my-auto">
        <LogoMark size={44} festive />
        {state.kind === "loading" && (
          <>
            <div className="mt-5 mb-3"><Spinner size={34} /></div>
            <h1 className="font-display font-bold text-[19px] text-[var(--tx)]">{__t("Подготавливаем сброс…")}</h1>
          </>
        )}
        {state.kind === "form" && (
          <>
            <h1 className="font-display font-bold text-[20px] text-[var(--tx)] mb-4">{__t("Новый пароль")}</h1>
            <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mb-6 text-center">
              {__t("Придумайте надёжный пароль (минимум 8 символов). После сброса все сессии будут отозваны — войдите заново.")}</p>
            <form onSubmit={submit} className="w-full space-y-3 mb-6">
              <input
                className="field w-full"
                type="password"
                placeholder={__t("Новый пароль")}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password" autoFocus
              />
              <input
                className="field w-full"
                type="password"
                placeholder={__t("Повторите пароль")}
                value={repeatPassword}
                onChange={(e) => setRepeatPassword(e.target.value)}
                autoComplete="new-password"
              />
              {formError && (
                <div className="rounded-xl px-3.5 py-2.5 text-[13px] font-semibold notice-error text-left">
                  {formError}
                </div>
              )}
              <GlassButton variant="primary" className="w-full" type="submit" disabled={!(newPassword && repeatPassword)}>
                {__t("Сбросить пароль")}</GlassButton>
            </form>
          </>
        )}
        {state.kind === "success" && (
          <>
            <span className="mt-5 w-16 h-16 rounded-full flex items-center justify-center text-[var(--acc-ink)]" style={{ background: "var(--acc)" }}>
              <IconCheck size={30} sw={2.6} />
            </span>
            <h1 className="font-display font-bold text-[20px] text-[var(--tx)] mt-4">{__t("Пароль изменён")}</h1>
            <p className="text-[13.5px] text-[var(--tx-dim)] leading-relaxed mt-2">
              {__t("Все сессии отозваны и 2FA сброшена. Войдите с новым паролем.")}</p>
            <GlassButton variant="primary" className="w-full mt-6" onClick={goToAuth}>{__t("Ко входу")}</GlassButton>
          </>
        )}
        {state.kind === "error" && (
          <>
            <span className="mt-5 w-16 h-16 rounded-full flex items-center justify-center notice-error">
              <IconAlert size={30} sw={2.2} />
            </span>
            <h1 className="font-display font-bold text-[20px] text-[var(--tx)] mt-4">{__t("Ошибка")}</h1>
            <p className="text-[13.5px] text-[var(--tx-dim)] leading-relaxed mt-2">{state.message}</p>
            <GlassButton variant="primary" className="w-full mt-6" onClick={goToAuth}>{__t("Ко входу")}</GlassButton>
          </>
        )}
      </div>
    </div>
  );
}
