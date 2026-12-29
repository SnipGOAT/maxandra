import { useState } from "react";
import { useApp } from "../state/store";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { navigate } from "../lib/router";
import { GlassButton, IconBack, IconChats, IconCheck, IconGlass, IconImage, IconMegaphone, IconMoon, IconPoll, LogoMark, MODAL_BACKDROP, Spinner, Toggle } from "./ui";
import { LegalDocumentModal, termsOfServiceText, privacyPolicyText } from "./LegalDocuments";
import { ThemePreview, THEME_OPTIONS } from "./ThemePreview";
import SupportChat from "./SupportChat";
import { useI18n } from "../lib/i18n";
import { formatPhoneInput, normalizePhoneNumber, parsePhoneNumber } from "../lib/phone";

import { translate as __t } from "../lib/i18n";

const FEATURES = [
  { icon: <IconChats size={19} />, t: "Реальные аккаунты и чаты", d: "Безопасный вход, «Избранное», папки и поиск" },
  { icon: <IconMegaphone size={19} />, t: "Каналы и истории", d: "Посты и истории на 24 или 48 часов" },
  { icon: <IconImage size={19} />, t: "Видеосообщения-кружки", d: "Запись с камеры и микрофоном, звук — везде" },
  { icon: <IconPoll size={19} />, t: "Опросы и реакции", d: "Голосования, эмодзи-реакции, закрепление" },
];

export default function AuthScreen() {
  const { login, register, verifyTotp, cancelTotp, pendingTotpUser, settings, updateSettings, pushToast } = useApp();
  const { t } = useI18n();
  /* Стартовый шаг/режим могут предвыбрать с страницы подтверждения email
     (флаги в sessionStorage, читаются один раз и сразу очищаются) */
  const [step, setStep] = useState(() => {
    try {
      const v = sessionStorage.getItem("maxandra.authStep");
      if (v) { sessionStorage.removeItem("maxandra.authStep"); const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; }
    } catch { /* noop */ }
    return 0;
  }); // 0 — приветствие, 1 — оформление, 2 — вход
  const [supportOpen, setSupportOpen] = useState(false);
  const [mode, setMode] = useState<"login" | "register">(() => {
    try {
      const v = sessionStorage.getItem("maxandra.authMode");
      if (v) { sessionStorage.removeItem("maxandra.authMode"); return v === "register" ? "register" : "login"; }
    } catch { /* noop */ }
    return "login";
  });
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [remember, setRemember] = useState(true);
  /* Согласия */
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  /* Модалки документов */
  const [showTerms, setShowTerms] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* восстановление пароля через email */
  const [resetOpen, setResetOpen] = useState(false);
  const [resetStep, setResetStep] = useState<"request" | "token">("request");
  const [resetUser, setResetUser] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [resetPass, setResetPass] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetDone, setResetDone] = useState(false);
  /* 2FA ввод кода */
  const [totpCode, setTotpCode] = useState("");
  const [totpBusy, setTotpBusy] = useState(false);
  const { user } = useApp();

  const go = (n: number) => setStep(n);

  const handleSupport = async () => {
    if (!user) {
      // Не залогинен — ставим флаг и переходим к входу
      localStorage.setItem("pendingSupportChat", "true");
      pushToast("info", __t("Требуется вход"), __t("Авторизуйтесь, чтобы написать в поддержку"));
      go(2); // Переходим к шагу входа
      return;
    }
    setSupportOpen(true);
  };

  const submit = async () => {
    if (busy) return;
    if (mode === "register") {
      if (!termsAccepted) { setError(__t("Необходимо согласие с Пользовательским соглашением")); return; }
      if (!privacyAccepted) { setError(__t("Необходимо согласие с Политикой конфиденциальности")); return; }
      const parsedPhone = parsePhoneNumber(phone);
      if (!parsedPhone || !parsedPhone.valid) { setError(__t("Укажите корректный номер телефона с кодом страны — он нужен, чтобы вас находили в контактах")); return; }
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") await login(username, password, remember);
      else await register(name, username, password, email, remember, termsAccepted, privacyAccepted, normalizePhoneNumber(phone));
      
      // pendingSupportChat и maxandra.inviteRef обрабатывает Root после появления user.
    } catch (e) {
      setError(e instanceof Error ? e.message : __t("Что-то пошло не так"));
    } finally {
      setBusy(false);
    }
  };

  const doReset = async () => {
    if (resetBusy) return;
    setResetBusy(true);
    setResetError(null);
    try {
      if (resetStep === "request") {
        await db.resetPasswordRequest(resetUser);
        setResetStep("token");
      } else {
        await db.resetPasswordConfirm(resetToken, resetPass);
        setResetDone(true);
      }
    } catch (e) {
      setResetError(e instanceof Error ? e.message : __t("Не удалось сбросить пароль"));
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <div className="min-h-full flex flex-col items-center justify-center px-4 pt-[114px] pb-8 sm:pt-[122px]">
      {/* Переключатель языка доступен ещё до входа; выбор сохраняется в пред-настройках */}
      <div className="fixed right-4 top-[calc(env(safe-area-inset-top)+14px)] z-40 flex items-center gap-1 rounded-full glass-soft p-1" role="group" aria-label={t("Язык")} data-language-switch>
        {(["ru", "en"] as const).map((l) => (
          <button key={l} type="button" data-lang={l}
            aria-pressed={settings.prefs.language === l}
            onClick={() => updateSettings({ ...settings, prefs: { ...settings.prefs, language: l } })}
            className={`rounded-full px-3 py-1 text-[12px] font-bold cursor-pointer control-motion ${settings.prefs.language === l ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)]"}`}
            style={settings.prefs.language === l ? { background: "var(--acc)" } : undefined}>
            {l.toUpperCase()}
          </button>
        ))}
      </div>
      {/* ===== Индикатор шагов ===== */}
      <div className="relative mb-7">
        <div className="flex items-start">
          {[__t("Знакомство"), __t("Оформление"), __t("Вход")].map((label, i) => (
            <div key={label} className="flex items-start">
              {i > 0 && (
                <div className="w-8 sm:w-14 h-[2px] mx-2 mt-2 rounded-full overflow-hidden bg-[var(--g-border)]">
                  <div
                    className="h-full w-full origin-left step-progress"
                    style={{ background: "var(--acc)", transform: step >= i ? "scaleX(1)" : "scaleX(0)" }}
                  />
                </div>
              )}
              <div
                aria-label={__t("Шаг {0}: {1}", { 0: i + 1, 1: label })}
                aria-current={step === i ? "step" : undefined}
                className="flex flex-col items-center gap-1.5 cursor-default"
              >
                <span
                  className={`step-digit control-motion font-display text-[17px] font-bold leading-none ${
                    step === i
                      ? "is-current text-[var(--acc)]"
                      : step > i
                        ? "text-[var(--tx)]"
                        : "text-[var(--tx-dim)]"
                  }`}
                >
                  {i + 1}
                </span>
                <span className={`text-[10.5px] font-bold control-motion hidden sm:block ${step === i ? "text-[var(--tx)]" : "text-[var(--tx-faint)]"}`}>
                  {t(label)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ===== Карточка шага ===== */}
      <div className="w-full max-w-[620px] relative">
        <div
          key={step}
          className="auth-step screen-enter glass rounded-[var(--radius-panel)] p-7 sm:p-9 relative overflow-hidden"
        >
            {/* ---------- ШАГ 0: приветствие ---------- */}
            {step === 0 && (
              <div className="relative">
                <div className="flex flex-col items-center text-center">
                  <div>
                    <LogoMark size={72} />
                  </div>
                  <div className="font-display font-bold text-[30px] text-[var(--tx)] mt-4 leading-none">MAXandra</div>
                  <div className="text-[12px] text-[var(--tx-dim)] font-medium mt-2">{t("Мессенджер")}</div>
                  <p className="text-[14.5px] text-[var(--tx-dim)] mt-4 leading-relaxed max-w-[420px]">
                    {t("Личные и групповые чаты, каналы, истории и видеосообщения-кружки.")}{" "}
                    {t("Сообщения надёжно хранятся и мгновенно синхронизируются между вашими устройствами.")}
                  </p>
                </div>
                <div className="grid sm:grid-cols-2 gap-3 mt-7">
                  {FEATURES.map((f) => (
                    <div key={f.t} className="glass-soft rounded-2xl p-3.5 flex items-start gap-3">
                      <span className="text-[var(--acc)] shrink-0 mt-0.5">{f.icon}</span>
                      <span>
                        <span className="block font-bold text-[13px] text-[var(--tx)]">{t(f.t)}</span>
                        <span className="block text-[11.5px] text-[var(--tx-dim)] mt-0.5 leading-snug">{t(f.d)}</span>
                      </span>
                    </div>
                  ))}
                </div>
                <GlassButton variant="primary" size="lg" className="w-full mt-7" onClick={() => go(1)}>
                  {t("Далее")}
                </GlassButton>
              </div>
            )}

            {/* ---------- ШАГ 1: оформление ---------- */}
            {step === 1 && (
              <div className="relative">
                <div className="flex items-center gap-3.5">
                  <span className="glass-soft rounded-2xl p-3 text-[var(--acc)]"><IconMoon size={24} /></span>
                  <div>
                    <div className="font-display font-bold text-[21px] text-[var(--tx)] leading-tight">{t("Сделайте своим")}</div>
                    <div className="text-[12.5px] text-[var(--tx-dim)] mt-0.5">{t("Оформление применится сразу и сохранится")}</div>
                  </div>
                </div>

                <div className="mt-6">
                  <div className="text-[12px] font-bold text-[var(--tx-faint)] mb-2.5">{t("Тема")}</div>
                  <div className="theme-grid grid-cols-2 sm:grid-cols-3">
                    {THEME_OPTIONS.map((t) => (
                      <ThemePreview
                        key={t.id}
                        option={t}
                        active={settings.theme === t.id}
                        onSelect={(id) => updateSettings({ theme: id })}
                      />
                    ))}
                  </div>
                </div>

                <div className="glass-soft rounded-2xl p-4 mt-5 flex items-center gap-4">
                  <span className="text-[var(--acc)] shrink-0"><IconGlass size={26} /></span>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-[14.5px] text-[var(--tx)]">{t("Эффект стекла")}</div>
                    <div className="text-[12px] text-[var(--tx-dim)] mt-0.5 leading-snug">
                      {t("Живые панели с мягким размытием. На слабом устройстве автоматически включается плотное стекло.")}
                    </div>
                  </div>
                  <Toggle
                    checked={settings.glass > 0}
                    onChange={(v) => updateSettings({ glass: v ? 100 : 0 })}
                    label={t("Эффект стекла")}
                  />
                </div>

                <div className="flex gap-3 mt-7">
                  <GlassButton variant="soft" size="lg" className="flex-1" onClick={() => go(0)}>
                    <IconBack size={17} /> {t("Назад")}
                  </GlassButton>
                  <GlassButton variant="primary" size="lg" className="flex-[1.4]" onClick={() => go(2)}>
                    {t("Далее")}
                  </GlassButton>
                </div>
              </div>
            )}

            {/* ---------- ШАГ 2: вход / регистрация ---------- */}
            {step === 2 && (
              <div className="relative">
                <div className="flex md:hidden flex-col items-center mb-5">
                  <LogoMark size={52} />
                  <div className="font-display font-bold text-[22px] text-[var(--tx)] mt-2">MAXandra</div>
                </div>

                <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-2 gap-1.5 mb-5">
                  {([["login", __t("Вход")], ["register", __t("Регистрация")]] as const).map(([m, label]) => (
                    <button key={m} type="button" onClick={() => { setMode(m); setError(null); }}
                      className={`liquid-segment control-motion py-2.5 text-[14px] font-bold cursor-pointer ${mode === m ? "is-active" : ""}`}>
                      <span className="relative z-10">{t(label)}</span>
                    </button>
                  ))}
                </div>

                <div className="space-y-3.5">
                  <>
                    {mode === "register" && (
                      <div className="space-y-3">
                        <input className="field" placeholder={t("Имя и фамилия")} value={name} maxLength={40}
                          onChange={(e) => setName(e.target.value)} autoComplete="name" />
                        <input className="field" placeholder={t("Логин")} value={username} maxLength={24}
                          onChange={(e) => setUsername(e.target.value)} autoComplete="username"
                          onKeyDown={(e) => e.key === "Enter" && void submit()} />
                        <input className="field" placeholder={t("Email (для восстановления аккаунта)")} value={email} maxLength={254}
                          onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
                        <input className="field" placeholder={t("Номер телефона *")} type="tel" inputMode="tel" value={phone} maxLength={24}
                          onChange={(e) => setPhone(formatPhoneInput(e.target.value))} autoComplete="tel" />
                        <p className="text-[11.5px] text-[var(--tx-faint)] leading-relaxed px-0.5">
                          {t("Обязательно: по номеру вас будут находить в контактах. Код по SMS не потребуется — подтверждение аккаунта идёт через email.")}
                        </p>
                        <input className="field" placeholder={t("Пароль")} type="password" value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          autoComplete="new-password"
                          onKeyDown={(e) => e.key === "Enter" && void submit()} />
                      </div>
                    )}
                    {mode === "login" && (
                      <>
                        <input className="field" placeholder={t("Логин")} value={username} maxLength={24}
                        onChange={(e) => setUsername(e.target.value)} autoComplete="username"
                        onKeyDown={(e) => e.key === "Enter" && void submit()} />
                      <input className="field" placeholder={t("Пароль")} type="password" value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="current-password"
                        onKeyDown={(e) => e.key === "Enter" && void submit()} />
                      </>
                    )}
                  </>

                  {mode === "register" && (
                    <div className="space-y-2 pt-1">
                      <label className="flex items-start gap-3 cursor-pointer select-none">
                        <button type="button" role="checkbox" aria-checked={termsAccepted} aria-label={__t("Согласен с Пользовательским соглашением")} onClick={() => setTermsAccepted((v) => !v)}
                          className={`w-[22px] h-[22px] rounded-md flex items-center justify-center control-motion cursor-pointer shrink-0 mt-0.5 ${termsAccepted ? "text-[var(--acc-ink)]" : "glass-soft text-transparent"}`}
                          style={termsAccepted ? { background: "var(--acc)" } : undefined}>
                          <IconCheck size={13} sw={3.4} />
                        </button>
                        <span className="text-[12.5px] text-[var(--tx-dim)] leading-relaxed">
                          {t("Согласен с")} <button type="button" onClick={(e) => { e.stopPropagation(); setShowTerms(true); }} className="text-[var(--acc)] hover:underline font-medium">{t("Пользовательским соглашением")}</button>
                        </span>
                      </label>
                      <label className="flex items-start gap-3 cursor-pointer select-none">
                        <button type="button" role="checkbox" aria-checked={privacyAccepted} aria-label={__t("Согласен с Политикой конфиденциальности")} onClick={() => setPrivacyAccepted((v) => !v)}
                          className={`w-[22px] h-[22px] rounded-md flex items-center justify-center control-motion cursor-pointer shrink-0 mt-0.5 ${privacyAccepted ? "text-[var(--acc-ink)]" : "glass-soft text-transparent"}`}
                          style={privacyAccepted ? { background: "var(--acc)" } : undefined}>
                          <IconCheck size={13} sw={3.4} />
                        </button>
                        <span className="text-[12.5px] text-[var(--tx-dim)] leading-relaxed">
                          {t("Согласен с")} <button type="button" onClick={(e) => { e.stopPropagation(); setShowPrivacy(true); }} className="text-[var(--acc)] hover:underline font-medium">{t("Политикой конфиденциальности")}</button>
                        </span>
                      </label>
                    </div>
                  )}

                  <label className="flex items-center gap-3 cursor-pointer select-none pt-1">
                    <button type="button" role="checkbox" aria-checked={remember} aria-label={__t("Запомнить меня на этом устройстве")} onClick={() => setRemember((v) => !v)}
                      className={`w-[22px] h-[22px] rounded-md flex items-center justify-center control-motion cursor-pointer ${remember ? "text-[var(--acc-ink)]" : "glass-soft text-transparent"}`}
                      style={remember ? { background: "var(--acc)" } : undefined}>
                      <IconCheck size={13} sw={3.4} />
                    </button>
                    <span className="text-[13.5px] text-[var(--tx-dim)] font-medium">{t("Запомнить меня на этом устройстве")}</span>
                  </label>

                  {mode === "login" && (
                    <button type="button" onClick={() => { setResetOpen(true); setResetStep("request"); setResetError(null); setResetDone(false); }}
                      className="text-[12.5px] font-semibold text-[var(--acc)] hover:underline cursor-pointer">
                      {t("Забыли пароль?")}
                    </button>
                  )}

                  {error && (
                    <div className="rounded-xl px-3.5 py-2.5 text-[13px] font-semibold notice-error">
                      {error}
                      {mode === "login" && /подтверд/i.test(error) && (
                        <button type="button"
                          className="mt-2 block text-[12px] font-semibold text-[var(--acc)] underline cursor-pointer"
                          onClick={() => {
                            void net.authRequestVerification(username)
                              .then(() => pushToast("info", __t("Письмо отправлено"), __t("Проверьте почту")))
                              .catch((e) => pushToast("error", __t("Не удалось отправить письмо"), e instanceof Error ? e.message : undefined));
                          }}>
                          {t("Отправить письмо повторно")}
                        </button>
                      )}
                    </div>
                  )}

                  <div className="flex gap-3 pt-1">
                    <>
                      <GlassButton variant="soft" size="lg" className="shrink-0" onClick={() => go(1)}>
                        <IconBack size={17} />
                      </GlassButton>
                      <GlassButton variant="primary" size="lg" className="flex-1" onClick={() => void submit()} disabled={busy}>
                        {busy ? <Spinner size={19} /> :
                          t(mode === "login" ? __t("Войти") : __t("Создать аккаунт"))}
                      </GlassButton>
                    </>
                  </div>

                  <p className="text-[12.5px] text-[var(--tx-faint)] leading-relaxed mt-3 text-center">
                    {t("Сообщения синхронизируются между вашими устройствами.")}
                  </p>
                </div>
              </div>
            )}
        </div>
      </div>

      {/* ===== Кнопка поддержки на приветственном экране (шаг 0) ===== */}
      {step === 0 && (
        <GlassButton variant="soft" size="md" className="w-full max-w-[560px] mt-4" onClick={handleSupport}>
          <IconMegaphone size={16} /> {t("Написать в поддержку")}
        </GlassButton>
      )}

      {/* ===== Сброс пароля ===== */}
      {resetOpen && (
          <div className="screen-fade fixed inset-0 z-[80] flex items-center justify-center p-6"
            style={MODAL_BACKDROP} onClick={() => setResetOpen(false)}>
            <div
              className="glass-panel rounded-[var(--radius-panel)] p-6 w-full max-w-[400px]" onClick={(e) => e.stopPropagation()}>
              <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">{__t("Восстановление пароля")}</div>
              <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                {__t("Введите логин и новый пароль — все устройства будут разлогинены, войдите заново.")}</p>
              {resetDone ? (
                <div className="glass-soft rounded-2xl p-5 text-center">
                  <div className="text-[14px] font-bold text-[var(--acc)] mb-1">{__t("Пароль сброшен")}</div>
                  <div className="text-[12.5px] text-[var(--tx-dim)] leading-relaxed">
                    {__t("Войдите с новым паролем.")}</div>
                  <GlassButton variant="primary" size="md" className="w-full mt-4"
                    onClick={() => { setResetOpen(false); setResetDone(false); setResetStep("request"); setPassword(""); }}>
                    {__t("Войти")}</GlassButton>
                </div>
              ) : resetStep === "request" ? (
                <>
                  <div className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                    {__t("Введите логин — на него придёт письмо со ссылкой для сброса пароля.")}</div>
                  <input className="field mb-3" placeholder={__t("Логин")} value={resetUser} maxLength={24}
                    onChange={(e) => setResetUser(e.target.value)} autoComplete="username" autoFocus />
                  {resetError && (
                    <div className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold notice-error">
                      {resetError}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <GlassButton variant="soft" className="flex-1" onClick={() => setResetOpen(false)}>{__t("Отмена")}</GlassButton>
                    <GlassButton variant="primary" className="flex-1" onClick={() => void doReset()} disabled={resetBusy || !resetUser}>
                      {resetBusy ? <Spinner size={16} /> : __t("Отправить ссылку")}
                    </GlassButton>
                  </div>
                </>
              ) : (
                <>
                  <div className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                    {__t("Введите код из письма и новый пароль (минимум 8 символов).")}</div>
                  <input className="field mb-3" placeholder={__t("Код подтверждения (токен)")} value={resetToken} maxLength={128}
                    onChange={(e) => setResetToken(e.target.value)} autoComplete="off" />
                  <input className="field mb-3" placeholder={__t("Новый пароль (минимум 8 символов)")} type="password"
                    value={resetPass} onChange={(e) => setResetPass(e.target.value)}
                    autoComplete="new-password"
                    onKeyDown={(e) => e.key === "Enter" && void doReset()} />
                  {resetError && (
                    <div className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold notice-error">
                      {resetError}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <GlassButton variant="soft" className="flex-1" onClick={() => { setResetStep("request"); setResetError(null); }}>{__t("Назад")}</GlassButton>
                    <GlassButton variant="primary" className="flex-1" onClick={() => void doReset()} disabled={resetBusy || !resetToken || !resetPass}>
                      {resetBusy ? <Spinner size={16} /> : __t("Сбросить")}
                    </GlassButton>
                  </div>
                </>
              )}
            </div>
          </div>
      )}

      {/* 2FA подтверждение кода */}
      {pendingTotpUser && (
        <div
          className="screen-fade fixed inset-0 z-[80] flex items-center justify-center p-6"
          style={MODAL_BACKDROP}
          onClick={() => { setTotpCode(""); cancelTotp(); }}
        >
          <div
            className="glass-panel rounded-[var(--radius-panel)] p-6 w-full max-w-[400px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">{__t("Подтверждение 2FA")}</div>
            <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
              {`${__t("Введите код из приложения аутентификации для")} `}{pendingTotpUser.username}.
            </p>
            <input
              className="field mb-3"
              placeholder={__t("6-значный код")}
              value={totpCode}
              maxLength={6}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              autoComplete="off"
              autoFocus
            />
            {totpCode.length !== 6 && (
              <div className="text-[11px] text-[var(--danger)] mb-3">{__t("Введите все 6 цифр кода")}</div>
            )}
            {error && <div className="text-[12px] text-[var(--danger)] mb-3">{error}</div>}
            <div className="flex gap-2">
              <GlassButton variant="soft" className="flex-1" onClick={() => { setTotpCode(""); cancelTotp(); }}>{__t("Отмена")}</GlassButton>
              <GlassButton
                variant="primary"
                className="flex-1"
                onClick={async () => {
                  if (totpCode.length !== 6) return;
                  setTotpBusy(true);
                  try {
                    await verifyTotp(totpCode);
                    setTotpCode("");
                  } catch (e) {
                    setError(e instanceof Error ? e.message : __t("Неверный код"));
                  } finally {
                    setTotpBusy(false);
                  }
                }}
                disabled={totpBusy || totpCode.length !== 6}
              >
                {totpBusy ? <Spinner size={16} /> : __t("Подтвердить")}
              </GlassButton>
            </div>
          </div>
        </div>
      )}
      {/* ===== Модалки документов ===== */}
      <LegalDocumentModal title={__t("Пользовательское соглашение")} content={termsOfServiceText()} onClose={() => setShowTerms(false)} open={showTerms} />
      <LegalDocumentModal title={__t("Политика конфиденциальности")} content={privacyPolicyText()} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
      {supportOpen && <SupportChat onClose={() => setSupportOpen(false)} />}
    </div>
  );
}
