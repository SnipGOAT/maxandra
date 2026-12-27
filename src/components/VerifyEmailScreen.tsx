import { useEffect, useRef, useState } from "react";
import * as net from "../lib/net";
import { navigate } from "../lib/router";
import { useApp } from "../state/store";
import { GlassButton, IconAlert, IconCheck, LogoMark, Spinner } from "./ui";

import { translate as __t } from "../lib/i18n";

type VerifyState =
  | { kind: "loading"; label?: string }
  | { kind: "success"; token?: string; code?: string; user?: Record<string, unknown> | null; totpRequired?: boolean }
  | { kind: "invalid" }
  | { kind: "expired" }
  | { kind: "error"; message: string };

/**
 * Страница подтверждения email (/verify-email?token=... из письма).
 * После подтверждения доступна кнопка автовхода: в нативном приложении или
 * Android-браузере она открывает приложение по deep link maxandra://auth?code=...,
 * а если приложение не установлено (или это обычный браузер) — сразу входит в
 * веб-версию и открывает чаты. Ссылки старого формата (?auto=code / ?status=success)
 * поддерживаются для fallback и писем, отправленных ранее.
 */
export default function VerifyEmailScreen() {
  const { loginWithToken } = useApp();
  const [state, setState] = useState<VerifyState>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [autoError, setAutoError] = useState<string | null>(null);
  const postedRef = useRef(false);
  const autoStartedRef = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const auto = params.get("auto");
    if (auto) {
      if (autoStartedRef.current) return;
      autoStartedRef.current = true;
      setState({ kind: "loading", label: __t("Входим в аккаунт…") });
      void net.authAutoLogin(auto)
        .then(async (r) => { await loginWithToken(r.token, r.user); })
        .catch((e: unknown) => {
          setState({ kind: "error", message: e instanceof Error ? e.message : __t("Не удалось выполнить автовход") });
        });
      return;
    }
    const status = params.get("status");
    if (status === "success") {
      setState({ kind: "success", code: params.get("code") || undefined });
      return;
    }
    if (status === "expired") { setState({ kind: "expired" }); return; }
    if (status === "invalid") { setState({ kind: "invalid" }); return; }
    const token = params.get("token") || "";
    if (!token) { setState({ kind: "invalid" }); return; }
    if (postedRef.current) return;
    postedRef.current = true;
    void net.authVerifyEmail(token).then((r) => {
      if (r.ok) {
        setState({ kind: "success", token: r.token, user: r.user ?? null, code: r.deepLinkCode, totpRequired: r.totpRequired });
      } else {
        setState({ kind: r.code === "expired" ? "expired" : "invalid" });
      }
    });
  }, [loginWithToken]);

  const goToAuth = (mode: "login" | "register") => {
    try {
      sessionStorage.setItem("maxandra.authStep", "2");
      sessionStorage.setItem("maxandra.authMode", mode);
    } catch { /* noop */ }
    navigate("/", true);
  };

  const autoEnter = async () => {
    if (state.kind !== "success" || busy) return;
    const token = state.token;
    const code = state.code;
    if (!token && !code) { goToAuth("login"); return; }
    setBusy(true);
    setAutoError(null);
    try {
      const platform = net.getDevicePlatform();
      const nativeApp = platform.startsWith("capacitor") || platform.startsWith("tauri");
      if (nativeApp) {
        if (token) { await loginWithToken(token, state.user ?? null); return; }
        if (code) { const r = await net.authAutoLogin(code); await loginWithToken(r.token, r.user); return; }
      }
      const ua = navigator.userAgent || "";
      const isAndroidBrowser = /Android/i.test(ua) && !platform.startsWith("capacitor");
      if (isAndroidBrowser && code) {
        /* Android Chrome: intent:// откроет приложение, если оно установлено;
           иначе откроет browser_fallback_url с тем же одноразовым кодом. */
        const fallback = window.location.origin + "/verify-email?auto=" + encodeURIComponent(code);
        const deepLink = "intent://auth?code=" + encodeURIComponent(code) +
          "#Intent;scheme=maxandra;package=com.maxandra.app;S.browser_fallback_url=" +
          encodeURIComponent(fallback) + ";end";
        window.location.href = deepLink;
        window.setTimeout(() => setBusy(false), 4000);
        return;
      }
      if (token) { await loginWithToken(token, state.user ?? null); return; }
      if (code) { const r = await net.authAutoLogin(code); await loginWithToken(r.token, r.user); return; }
    } catch (e) {
      setBusy(false);
      setAutoError(e instanceof Error ? e.message : __t("Не удалось войти автоматически"));
    }
  };

  return (
    <div className="h-full flex items-center justify-center p-4 overflow-y-auto scroll-slim">
      <div className="glass-deep rounded-[var(--radius-panel)] w-full max-w-[420px] p-8 flex flex-col items-center text-center my-auto">
        <LogoMark size={44} festive />
        {state.kind === "loading" && (
          <>
            <div className="mt-5 mb-3"><Spinner size={34} /></div>
            <h1 className="font-display font-bold text-[19px] text-[var(--tx)]">{state.label || __t("Проверяем ссылку…")}</h1>
            <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mt-2">
              {state.label ? __t("Подключаемся к вашему аккаунту.") : __t("Подтверждаем адрес электронной почты на сервере.")}
            </p>
          </>
        )}
        {state.kind === "success" && (
          <>
            <span className="mt-5 w-16 h-16 rounded-full flex items-center justify-center text-[var(--acc-ink)]" style={{ background: "var(--acc)" }}>
              <IconCheck size={30} sw={2.6} />
            </span>
            <h1 className="font-display font-bold text-[20px] text-[var(--tx)] mt-4">{__t("Email подтверждён")}</h1>
            <p className="text-[13.5px] text-[var(--tx-dim)] leading-relaxed mt-2">
              {state.totpRequired
                ? __t("Аккаунт активирован. Для этого аккаунта включена двухфакторная аутентификация — войдите с паролем и кодом 2FA.")
                : __t("Аккаунт активирован. Нажмите кнопку — приложение откроется автоматически, если установлено, иначе вы войдёте в веб-версию и попадёте в чаты.")}
            </p>
            {state.token || state.code ? (
              <GlassButton variant="primary" className="w-full mt-6" onClick={() => void autoEnter()} disabled={busy}>
                {busy ? <Spinner size={17} /> : <IconCheck size={17} />} {__t("Войти и открыть MAXandra")}</GlassButton>
            ) : (
              <GlassButton variant="primary" className="w-full mt-6" onClick={() => goToAuth("login")}>{__t("Перейти ко входу")}</GlassButton>
            )}
            {autoError && <div className="w-full mt-3 rounded-xl px-3.5 py-2.5 text-[12.5px] font-semibold notice-error">{autoError}</div>}
            <button type="button" onClick={() => goToAuth("login")} className="mt-3 text-[13px] font-semibold text-[var(--acc)] hover:underline cursor-pointer">
              {__t("Войти вручную")}</button>
            <button type="button" onClick={() => goToAuth("register")} className="mt-2 text-[12.5px] font-semibold text-[var(--tx-faint)] hover:text-[var(--tx)] cursor-pointer">
              {__t("Нет аккаунта? Зарегистрироваться")}</button>
          </>
        )}
        {(state.kind === "invalid" || state.kind === "expired" || state.kind === "error") && (
          <>
            <span className="mt-5 w-16 h-16 rounded-full flex items-center justify-center notice-error">
              <IconAlert size={30} sw={2.2} />
            </span>
            <h1 className="font-display font-bold text-[20px] text-[var(--tx)] mt-4">
              {state.kind === "expired" ? __t("Ссылка истекла") : state.kind === "error" ? __t("Не удалось войти") : __t("Ссылка недействительна")}
            </h1>
            <p className="text-[13.5px] text-[var(--tx-dim)] leading-relaxed mt-2">
              {state.kind === "expired"
                ? __t("Ссылка подтверждения действует 24 часа. Войдите в аккаунт — приложение предложит отправить письмо повторно.")
                : state.kind === "error"
                  ? state.message
                  : __t("Возможно, ссылка уже была использована или повреждена. Войдите в аккаунт — при необходимости письмо можно отправить заново.")}
            </p>
            <GlassButton variant="primary" className="w-full mt-6" onClick={() => goToAuth("login")}>{__t("Ко входу")}</GlassButton>
            <button type="button" onClick={() => goToAuth("register")} className="mt-3 text-[13px] font-semibold text-[var(--acc)] hover:underline cursor-pointer">
              {__t("Создать аккаунт")}</button>
          </>
        )}
      </div>
    </div>
  );
}
