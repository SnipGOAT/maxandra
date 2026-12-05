import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useApp } from "../state/store";
import * as db from "../lib/db";
import { sendSmsCode, verifySmsCode } from "../lib/net";
import { GlassButton, IconBack, IconChats, IconCheck, IconGlass, IconImage, IconMegaphone, IconMoon, IconPoll, LogoMark, Spinner, Toggle } from "./ui";
import type { ThemeId } from "../lib/db";
import { LegalDocumentModal, TERMS_OF_SERVICE, PRIVACY_POLICY } from "./LegalDocuments";
import SupportChat from "./SupportChat";

const THEME_SWATCHES: Array<{ id: ThemeId; label: string; bg: string }> = [
  { id: "midnight", label: "Полночь", bg: "linear-gradient(160deg,#0a1626,#040a13)" },
  { id: "light", label: "Светлая", bg: "linear-gradient(160deg,#f2fafd,#d9ecf5)" },
  { id: "emerald", label: "Изумруд", bg: "linear-gradient(160deg,#07231a,#03110c)" },
  { id: "sunset", label: "Закат", bg: "linear-gradient(160deg,#261210,#150a08)" },
  { id: "amethyst", label: "Аметист", bg: "linear-gradient(160deg,#1a0f2e,#0d0716)" },
  { id: "auto", label: "Как в системе", bg: "linear-gradient(115deg,#0a1626 50%,#f2fafd 50%)" },
];

const FEATURES = [
  { icon: <IconChats size={19} />, t: "Реальные аккаунты и чаты", d: "Безопасный вход, «Избранное», папки и поиск" },
  { icon: <IconMegaphone size={19} />, t: "Каналы и истории", d: "Посты и истории на 24 или 48 часов" },
  { icon: <IconImage size={19} />, t: "Видеосообщения-кружки", d: "Запись с камеры и микрофоном, звук — везде" },
  { icon: <IconPoll size={19} />, t: "Опросы и реакции", d: "Голосования, эмодзи-реакции, закрепление" },
];

export default function AuthScreen() {
  const { login, register, loginByPhone, verifyTotp, pendingTotpUser, settings, updateSettings, pushToast } = useApp();
  const [step, setStep] = useState(0); // 0 — приветствие, 1 — оформление, 2 — вход
  const [supportOpen, setSupportOpen] = useState(false);
  const [dir, setDir] = useState(1);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [regMethod, setRegMethod] = useState<"email" | "phone">("email");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [remember, setRemember] = useState(false);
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
  /* ---------- Авторизация/регистрация по телефону (SMS) ---------- */
  const [phoneStep, setPhoneStep] = useState<"number" | "code">("number");
  const [phone, setPhone] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [newName, setNewName] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [smsDevCode, setSmsDevCode] = useState<string | null>(null);
  const { user } = useApp();

  const go = (n: number) => { setDir(n > step ? 1 : -1); setStep(n); };

  const handleSupport = async () => {
    if (!user) {
      // Не залогинен — ставим флаг и переходим к входу
      localStorage.setItem("pendingSupportChat", "true");
      pushToast("info", "Требуется вход", "Авторизуйтесь, чтобы написать в поддержку");
      go(2); // Переходим к шагу входа
      return;
    }
    setSupportOpen(true);
  };

  const submit = async () => {
    if (busy) return;
    if (mode === "register" && regMethod === "phone") {
      // Регистрация через телефон — начинаем SMS поток
      if (!/^\+\d{7,15}$/.test(phone)) {
        setError("Введите номер в формате +79001234567");
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const r = await sendSmsCode(phone, newName || undefined);
        if (r.ok) {
          if (r.devCode) setSmsDevCode(r.devCode);
          setPhoneStep("code");
        } else {
          setError("Не удалось отправить код");
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Что-то пошло не так");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (mode === "register") {
      if (!termsAccepted) { setError("Необходимо согласие с Пользовательским соглашением"); return; }
      if (!privacyAccepted) { setError("Необходимо согласие с Политикой конфиденциальности"); return; }
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") await login(username, password, remember);
      else await register(name, username, password, email, remember, termsAccepted, privacyAccepted);
      
      // После успешного входа/регистрации проверяем флаг поддержки
      const pendingSupport = localStorage.getItem("pendingSupportChat");
      if (pendingSupport) {
        localStorage.removeItem("pendingSupportChat");
        setSupportOpen(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Что-то пошло не так");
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
      setResetError(e instanceof Error ? e.message : "Не удалось сбросить пароль");
    } finally {
      setResetBusy(false);
    }
  };

  /* ---------- Поток авторизации/регистрации по телефону (SMS) ---------- */
  const submitSmsFlow = async () => {
    if (phoneBusy) return;
    setPhoneBusy(true);
    setPhoneError(null);
    try {
      if (phoneStep === "number") {
        if (!/^\+\d{7,15}$/.test(phone)) {
          setPhoneError("Введите номер в формате +79001234567");
          return;
        }
        const r = await sendSmsCode(phone, newName || undefined);
        if (r.ok) {
          if (r.devCode) setSmsDevCode(r.devCode);
          setPhoneStep("code");
        } else {
          setPhoneError("Не удалось отправить код");
        }
      } else if (phoneStep === "code") {
        if (!/^\d{6}$/.test(smsCode)) {
          setPhoneError("Введите 6-значный код");
          return;
        }
        const r = await verifySmsCode(phone, smsCode, newName || undefined);
        if (r.user && r.token) {
          await loginByPhone({ user: r.user, token: r.token });
          setPhoneStep("number");
          setPhone("");
          setSmsCode("");
          setNewName("");
          setSmsDevCode(null);
          setStep(0);
        } else {
          setPhoneError("Не удалось войти");
        }
      }
    } catch (e) {
      setPhoneError(e instanceof Error ? e.message : "Ошибка авторизации по телефону");
    } finally {
      setPhoneBusy(false);
    }
  };

  const variants = {
    enter: (d: number) => ({ opacity: 0, x: d * 56, scale: 0.98 }),
    center: { opacity: 1, x: 0, scale: 1 },
    exit: (d: number) => ({ opacity: 0, x: d * -56, scale: 0.98 }),
  };

  return (
    <div className="min-h-full flex flex-col items-center justify-center px-4 py-8">
      {/* ===== Индикатор шагов ===== */}
      <div className="flex items-center gap-0 mb-7">
        {["Знакомство", "Оформление", "Вход"].map((label, i) => (
          <div key={label} className="flex items-center">
            {i > 0 && (
              <div className="w-8 sm:w-14 h-[2px] mx-1.5 rounded-full overflow-hidden bg-[rgba(255,255,255,0.12)]">
                <motion.div
                  className="h-full"
                  style={{ background: "var(--acc-grad)" }}
                  initial={false}
                  animate={{ width: step >= i ? "100%" : "0%" }}
                  transition={{ duration: 0.4, ease: "easeInOut" }}
                />
              </div>
            )}
            <button onClick={() => i < step && go(i)} className="flex flex-col items-center gap-1.5 group">
              <span
                className={`w-9 h-9 rounded-full flex items-center justify-center text-[13px] font-bold transition-all duration-300 border ${
                  step === i
                    ? "text-[var(--acc-ink)] border-transparent scale-110"
                    : step > i
                      ? "text-[var(--acc-ink)] border-transparent"
                      : "text-[var(--tx-dim)] border-[rgba(255,255,255,0.16)] group-hover:border-[var(--acc)]"
                }`}
                style={step >= i ? { background: "var(--acc-grad)", boxShadow: "0 4px 16px rgba(0,0,0,0.35)" } : undefined}
              >
                {step > i ? <IconCheck size={16} sw={3} /> : i + 1}
              </span>
              <span className={`text-[10.5px] font-bold tracking-wide transition-colors hidden sm:block ${step === i ? "text-[var(--tx)]" : "text-[var(--tx-faint)]"}`}>
                {label}
              </span>
            </button>
          </div>
        ))}
      </div>

      {/* ===== Карточка шага ===== */}
      <div className="w-full max-w-[560px] relative">
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div
            key={step}
            custom={dir}
            variants={variants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.34, ease: [0.32, 0.72, 0, 1] }}
            className="glass rounded-[30px] p-7 sm:p-9 relative overflow-hidden"
          >
            <div className="sheen" style={{ animationDuration: "70s" }} />

            {/* ---------- ШАГ 0: приветствие ---------- */}
            {step === 0 && (
              <div className="relative">
                <div className="flex flex-col items-center text-center">
                  <motion.div initial={{ scale: 0.6, opacity: 0, rotate: -8 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 260, damping: 18 }}>
                    <LogoMark size={72} />
                  </motion.div>
                  <div className="font-display font-extrabold text-[30px] logo-shimmer mt-4 leading-none">MAXandra</div>
                  <div className="text-[11px] text-[var(--tx-dim)] font-bold tracking-[0.24em] mt-2">LIQUID GLASS MESSENGER</div>
                  <p className="text-[14.5px] text-[var(--tx-dim)] mt-4 leading-relaxed max-w-[420px]">
                    Личные и групповые чаты, каналы, истории и видеосообщения-кружки.
                    Сообщения надёжно хранятся и мгновенно синхронизируются между вашими устройствами.
                  </p>
                </div>
                <div className="grid sm:grid-cols-2 gap-3 mt-7">
                  {FEATURES.map((f, i) => (
                    <motion.div
                      key={f.t}
                      initial={{ opacity: 0, y: 16 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.12 + i * 0.07, duration: 0.4, ease: "easeOut" }}
                      className="glass-soft rounded-2xl p-3.5 flex items-start gap-3"
                    >
                      <span className="text-[var(--acc)] shrink-0 mt-0.5">{f.icon}</span>
                      <span>
                        <span className="block font-bold text-[13px] text-[var(--tx)]">{f.t}</span>
                        <span className="block text-[11.5px] text-[var(--tx-dim)] mt-0.5 leading-snug">{f.d}</span>
                      </span>
                    </motion.div>
                  ))}
                </div>
                <GlassButton variant="primary" size="lg" className="w-full mt-7" onClick={() => go(1)}>
                  Далее
                </GlassButton>
              </div>
            )}

            {/* ---------- ШАГ 1: оформление ---------- */}
            {step === 1 && (
              <div className="relative">
                <div className="flex items-center gap-3.5">
                  <span className="glass-soft rounded-2xl p-3 text-[var(--acc)]"><IconMoon size={24} /></span>
                  <div>
                    <div className="font-display font-bold text-[21px] text-[var(--tx)] leading-tight">Сделайте своим</div>
                    <div className="text-[12.5px] text-[var(--tx-dim)] mt-0.5">Оформление применится сразу и сохранится</div>
                  </div>
                </div>

                <div className="mt-6">
                  <div className="text-[12px] font-extrabold text-[var(--tx-faint)] tracking-wide mb-2.5">ТЕМА</div>
                  <div className="grid grid-cols-3 gap-2.5">
                    {THEME_SWATCHES.map((t, i) => (
                      <motion.button
                        key={t.id}
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.05 + i * 0.04, duration: 0.3 }}
                        onClick={() => updateSettings({ theme: t.id })}
                        className={`rounded-2xl overflow-hidden border-2 transition-all duration-200 cursor-pointer group ${
                          settings.theme === t.id ? "!border-[var(--acc)] scale-[1.02]" : "border-[rgba(255,255,255,0.14)] hover:border-[rgba(255,255,255,0.4)]"
                        }`}
                      >
                        <span className="block h-12 relative" style={{ background: t.bg }}>
                          {settings.theme === t.id && (
                            <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute inset-0 flex items-center justify-center text-[var(--acc)]">
                              <IconCheck size={20} sw={3} />
                            </motion.span>
                          )}
                        </span>
                        <span className="block text-[10.5px] font-bold py-1.5 text-[var(--tx-dim)] glass-soft border-0 group-hover:text-[var(--tx)] transition-colors">
                          {t.label}
                        </span>
                      </motion.button>
                    ))}
                  </div>
                </div>

                <div className="glass-soft rounded-2xl p-4 mt-5 flex items-center gap-4">
                  <span className="text-[var(--acc)] shrink-0"><IconGlass size={26} /></span>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-[14.5px] text-[var(--tx)]">Liquid Glass</div>
                    <div className="text-[12px] text-[var(--tx-dim)] mt-0.5 leading-snug">
                      Почувствуйте современность мессенджера. Если у вас слабое устройство — отключите данную функцию.
                    </div>
                  </div>
                  <div className="flex items-center gap-4 w-[140px]">
                    <Toggle
                      checked={settings.glass > 0}
                      onChange={(v) => updateSettings({ glass: v ? 100 : 0 })}
                    />
                  </div>
                </div>

                <div className="flex gap-3 mt-7">
                  <GlassButton variant="soft" size="lg" className="flex-1" onClick={() => go(0)}>
                    <IconBack size={17} /> Назад
                  </GlassButton>
                  <GlassButton variant="primary" size="lg" className="flex-[1.4]" onClick={() => go(2)}>
                    Далее
                  </GlassButton>
                </div>
              </div>
            )}

            {/* ---------- ШАГ 2: вход / регистрация ---------- */}
            {step === 2 && (
              <div className="relative">
                <div className="flex md:hidden flex-col items-center mb-5">
                  <LogoMark size={52} />
                  <div className="font-display font-extrabold text-[22px] logo-shimmer mt-2">MAXandra</div>
                </div>

                <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-2 gap-1.5 mb-5">
                  {([["login", "Вход"], ["register", "Регистрация"]] as const).map(([m, label]) => (
                    <button key={m} onClick={() => { setMode(m); setError(null); setPhoneStep("number"); setPhone(""); setSmsCode(""); setNewName(""); setSmsDevCode(null); }}
                      className={`relative rounded-xl py-2.5 text-[14px] font-bold transition-colors cursor-pointer ${mode === m ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                      {mode === m && (
                        <motion.span layoutId="auth-tab" className="absolute inset-0 rounded-xl"
                          style={{ background: "var(--acc-grad)" }} transition={{ type: "spring", stiffness: 420, damping: 34 }} />
                      )}
                      <span className="relative z-10 [text-shadow:0_1px_2px_rgba(0,0,0,0.15)]">{label}</span>
                    </button>
                  ))}
                </div>

                {/* Регистрация через Email или Телефон */}
                {mode === "register" && (
                  <div className="glass-soft rounded-2xl p-1.5 grid grid-cols-2 gap-1.5 mb-5">
                    {([["email", "Email"], ["phone", "Телефон"]] as const).map(([m, label]) => (
                      <button key={m} onClick={() => { setRegMethod(m); setError(null); }}
                        className={`relative rounded-xl py-2.5 text-[14px] font-bold transition-colors cursor-pointer ${regMethod === m ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)] hover:text-[var(--tx)]"}`}>
                        {regMethod === m && (
                          <motion.span layoutId="auth-tab" className="absolute inset-0 rounded-xl"
                            style={{ background: "var(--acc-grad)" }} transition={{ type: "spring", stiffness: 420, damping: 34 }} />
                        )}
                        <span className="relative z-10 [text-shadow:0_1px_2px_rgba(0,0,0,0.15)]">{label}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-3.5">
                  <AnimatePresence initial={false}>
                    {mode === "register" && regMethod === "email" && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                        <input className="field" placeholder="Имя и фамилия" value={name} maxLength={40}
                          onChange={(e) => setName(e.target.value)} autoComplete="name" />
                        <input className="field" placeholder="Логин" value={username} maxLength={24}
                          onChange={(e) => setUsername(e.target.value)} autoComplete="username"
                          onKeyDown={(e) => e.key === "Enter" && void submit()} />
                        <input className="field" placeholder="Email (для восстановления аккаунта)" value={email} maxLength={254}
                          onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
                        <input className="field" placeholder="Пароль" type="password" value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          autoComplete="new-password"
                          onKeyDown={(e) => e.key === "Enter" && void submit()} />
                      </motion.div>
                    )}
                    {mode === "register" && regMethod === "phone" && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                        {/* Регистрация через телефон: номер + код */}
                        {phoneStep === "number" && (
                          <>
                            <div className="text-[12px] text-[var(--tx-dim)] mb-3">Введите номер телефона — на него придёт код подтверждения (как в Telegram).</div>
                            <input className="field mb-3" placeholder="+7 900 123-45-67" value={phone}
                              onChange={(e) => {
                                const v = e.target.value.replace(/[^0-9+]/g, "");
                                setPhone(v.length > 0 && !v.startsWith("+") ? "+" + v : v);
                              }}
                              autoComplete="tel" autoFocus maxLength={20} />
                            {smsDevCode && (
                              <div className="glass-soft rounded-xl p-3 mb-3 text-[12px] text-[var(--tx-dim)] border border-[rgba(255,255,255,0.1)]">
                                <div className="font-bold text-[var(--acc)] mb-1">Код (режим разработки): <span className="font-mono text-[var(--tx)]">{smsDevCode}</span></div>
                                <div className="text-[11px] text-[var(--tx-faint)]">Вставьте этот код на следующем шаге</div>
                              </div>
                            )}
                            {phoneError && (
                              <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                                className="rounded-xl px-3.5 py-2.5 mt-3 text-[13px] font-semibold text-[#ffb3c4]"
                                style={{ background: "rgba(255,90,130,0.14)", border: "1px solid rgba(255,122,156,0.35)" }}>
                                {phoneError}
                              </motion.div>
                            )}
                          </>
                        )}
                        {phoneStep === "code" && (
                          <>
                            <div className="text-[12px] text-[var(--tx-dim)] mb-3">Введите код из SMS на номер <span className="font-bold text-[var(--tx)]">{phone}</span>.</div>
                            <input className="field mb-3" placeholder="123456" value={smsCode}
                              onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                              autoComplete="one-time-code" autoFocus maxLength={6} />
                            {smsDevCode && (
                              <div className="glass-soft rounded-xl p-3 mb-3 text-[12px] text-[var(--tx-dim)] border border-[rgba(255,255,255,0.1)]">
                                <div className="font-bold text-[var(--acc)] mb-1">Код (режим разработки): <span className="font-mono text-[var(--tx)]">{smsDevCode}</span></div>
                              </div>
                            )}
                            {phoneError && (
                              <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                                className="rounded-xl px-3.5 py-2.5 mt-3 text-[13px] font-semibold text-[#ffb3c4]"
                                style={{ background: "rgba(255,90,130,0.14)", border: "1px solid rgba(255,122,156,0.35)" }}>
                                {phoneError}
                              </motion.div>
                            )}
                          </>
                        )}
                      </motion.div>
                    )}
                    {mode === "login" && (
                      <>
                        <input className="field" placeholder="Логин" value={username} maxLength={24}
                        onChange={(e) => setUsername(e.target.value)} autoComplete="username"
                        onKeyDown={(e) => e.key === "Enter" && void submit()} />
                      <input className="field" placeholder="Пароль" type="password" value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="current-password"
                        onKeyDown={(e) => e.key === "Enter" && void submit()} />
                      </>
                    )}
                  </AnimatePresence>

                  {mode === "register" && regMethod === "email" && (
                    <div className="space-y-2 pt-1 animate-in fade-in slide-in-from-top-2 duration-300">
                      <label className="flex items-start gap-3 cursor-pointer select-none">
                        <button type="button" role="checkbox" aria-checked={termsAccepted} onClick={() => setTermsAccepted((v) => !v)}
                          className={`w-[22px] h-[22px] rounded-md flex items-center justify-center transition-all cursor-pointer shrink-0 mt-0.5 ${termsAccepted ? "text-[var(--acc-ink)]" : "glass-soft text-transparent"}`}
                          style={termsAccepted ? { background: "var(--acc-grad)", boxShadow: "0 2px 10px rgba(0,0,0,0.3)" } : undefined}>
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                        </button>
                        <span className="text-[12.5px] text-[var(--tx-dim)] leading-relaxed">
                          Согласен с <button type="button" onClick={(e) => { e.stopPropagation(); setShowTerms(true); }} className="text-[var(--acc)] hover:underline font-medium">Пользовательским соглашением</button>
                        </span>
                      </label>
                      <label className="flex items-start gap-3 cursor-pointer select-none">
                        <button type="button" role="checkbox" aria-checked={privacyAccepted} onClick={() => setPrivacyAccepted((v) => !v)}
                          className={`w-[22px] h-[22px] rounded-md flex items-center justify-center transition-all cursor-pointer shrink-0 mt-0.5 ${privacyAccepted ? "text-[var(--acc-ink)]" : "glass-soft text-transparent"}`}
                          style={privacyAccepted ? { background: "var(--acc-grad)", boxShadow: "0 2px 10px rgba(0,0,0,0.3)" } : undefined}>
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                        </button>
                        <span className="text-[12.5px] text-[var(--tx-dim)] leading-relaxed">
                          Согласен с <button type="button" onClick={(e) => { e.stopPropagation(); setShowPrivacy(true); }} className="text-[var(--acc)] hover:underline font-medium">Политикой конфиденциальности</button>
                        </span>
                      </label>
                    </div>
                  )}

                  <label className="flex items-center gap-3 cursor-pointer select-none pt-1">
                    <button type="button" role="checkbox" aria-checked={remember} onClick={() => setRemember((v) => !v)}
                      className={`w-[22px] h-[22px] rounded-md flex items-center justify-center transition-all cursor-pointer ${remember ? "text-[var(--acc-ink)]" : "glass-soft text-transparent"}`}
                      style={remember ? { background: "var(--acc-grad)", boxShadow: "0 2px 10px rgba(0,0,0,0.3)" } : undefined}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                    </button>
                    <span className="text-[13.5px] text-[var(--tx-dim)] font-medium">Запомнить меня на этом устройстве</span>
                  </label>

                  {mode === "login" && (
                    <button type="button" onClick={() => { setResetOpen(true); setResetStep("request"); setResetError(null); setResetDone(false); }}
                      className="text-[12.5px] font-semibold text-[var(--acc)] hover:underline cursor-pointer">
                      Забыли пароль?
                    </button>
                  )}

                  <AnimatePresence>
                    {error && (
                      <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                        className="rounded-xl px-3.5 py-2.5 text-[13px] font-semibold text-[#ffb3c4]"
                        style={{ background: "rgba(255,90,130,0.14)", border: "1px solid rgba(255,122,156,0.35)" }}>
                        {error}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="flex gap-3 pt-1">
                    <>
                      <GlassButton variant="soft" size="lg" className="shrink-0" onClick={() => go(1)}>
                        <IconBack size={17} />
                      </GlassButton>
                      <GlassButton variant="primary" size="lg" className="flex-1" onClick={() => void submit()} disabled={busy || phoneBusy}>
                        {busy || phoneBusy ? <Spinner size={19} /> :
                          mode === "login" ? "Войти" :
                          regMethod === "email" ? "Создать аккаунт" :
                          phoneStep === "number" ? "Отправить код" : "Войти по коду"}
                      </GlassButton>
                    </>
                  </div>

                  <p className="text-[12.5px] text-[var(--tx-faint)] leading-relaxed mt-3 text-center">
                    Добро пожаловать в MAXandra — общение, которое течёт как стекло.
                  </p>
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* ===== Кнопка поддержки на приветственном экране (шаг 0) ===== */}
      {step === 0 && (
        <GlassButton variant="soft" size="md" className="w-full max-w-[560px] mt-4" onClick={handleSupport}>
          <IconMegaphone size={16} /> Написать в поддержку
        </GlassButton>
      )}

      {/* ===== Сброс пароля ===== */}
      <AnimatePresence>
        {resetOpen && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] flex items-center justify-center p-6"
            style={{ background: "rgba(2,6,12,0.7)", backdropFilter: "blur(10px)" }} onClick={() => setResetOpen(false)}>
            <motion.div initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.94, opacity: 0 }}
              transition={{ type: "spring", stiffness: 360, damping: 30 }}
              className="glass-deep rounded-[26px] p-6 w-full max-w-[400px]" onClick={(e) => e.stopPropagation()}>
              <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">Восстановление пароля</div>
              <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                Введите логин и новый пароль — все устройства будут разлогинены, войдите заново.
              </p>
              {resetDone ? (
                <div className="glass-soft rounded-2xl p-5 text-center">
                  <div className="text-[14px] font-bold text-[var(--acc)] mb-1">Пароль сброшен</div>
                  <div className="text-[12.5px] text-[var(--tx-dim)] leading-relaxed">
                    Войдите с новым паролем.
                  </div>
                  <GlassButton variant="primary" size="md" className="w-full mt-4"
                    onClick={() => { setResetOpen(false); setResetDone(false); setResetStep("request"); setPassword(""); }}>
                    Войти
                  </GlassButton>
                </div>
              ) : resetStep === "request" ? (
                <>
                  <div className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                    Введите логин — на него придёт письмо со ссылкой для сброса пароля.
                  </div>
                  <input className="field mb-3" placeholder="Логин" value={resetUser} maxLength={24}
                    onChange={(e) => setResetUser(e.target.value)} autoComplete="username" autoFocus />
                  <AnimatePresence>
                    {resetError && (
                      <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                        className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold text-[#ffb3c4]"
                        style={{ background: "rgba(255,90,130,0.14)", border: "1px solid rgba(255,122,156,0.35)" }}>
                        {resetError}
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <div className="flex gap-2">
                    <GlassButton variant="soft" className="flex-1" onClick={() => setResetOpen(false)}>Отмена</GlassButton>
                    <GlassButton variant="primary" className="flex-1" onClick={() => void doReset()} disabled={resetBusy || !resetUser}>
                      {resetBusy ? <Spinner size={16} /> : "Отправить ссылку"}
                    </GlassButton>
                  </div>
                </>
              ) : (
                <>
                  <div className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                    Введите код из письма и новый пароль (минимум 6 символов).
                  </div>
                  <input className="field mb-3" placeholder="Код подтверждения (токен)" value={resetToken} maxLength={128}
                    onChange={(e) => setResetToken(e.target.value)} autoComplete="off" />
                  <input className="field mb-3" placeholder="Новый пароль (минимум 6 символов)" type="password"
                    value={resetPass} onChange={(e) => setResetPass(e.target.value)}
                    autoComplete="new-password"
                    onKeyDown={(e) => e.key === "Enter" && void doReset()} />
                  <AnimatePresence>
                    {resetError && (
                      <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                        className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold text-[#ffb3c4]"
                        style={{ background: "rgba(255,90,130,0.14)", border: "1px solid rgba(255,122,156,0.35)" }}>
                        {resetError}
                      </motion.div>
                    )}
                  </AnimatePresence>
                  <div className="flex gap-2">
                    <GlassButton variant="soft" className="flex-1" onClick={() => { setResetStep("request"); setResetError(null); }}>Назад</GlassButton>
                    <GlassButton variant="primary" className="flex-1" onClick={() => void doReset()} disabled={resetBusy || !resetToken || !resetPass}>
                      {resetBusy ? <Spinner size={16} /> : "Сбросить"}
                    </GlassButton>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 2FA подтверждение кода */}
      {pendingTotpUser && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[80] flex items-center justify-center p-6"
          style={{ background: "rgba(2,6,12,0.7)", backdropFilter: "blur(10px)" }}
          onClick={() => { setTotpCode(""); }}
        >
          <motion.div
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.94, opacity: 0 }}
            transition={{ type: "spring", stiffness: 360, damping: 30 }}
            className="glass-deep rounded-[26px] p-6 w-full max-w-[400px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">Подтверждение 2FA</div>
            <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
              Введите код из приложения аутентификации для {pendingTotpUser.username}.
            </p>
            <input
              className="field mb-3"
              placeholder="6-значный код"
              value={totpCode}
              maxLength={6}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              autoComplete="off"
              autoFocus
            />
            {totpCode.length !== 6 && (
              <div className="text-[11px] text-[#ffb3c4] mb-3">Введите все 6 цифр кода</div>
            )}
            <div className="flex gap-2">
              <GlassButton variant="soft" className="flex-1" onClick={() => { setTotpCode(""); }}>Отмена</GlassButton>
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
                    setError(e instanceof Error ? e.message : "Неверный код");
                  } finally {
                    setTotpBusy(false);
                  }
                }}
                disabled={totpBusy || totpCode.length !== 6}
              >
                {totpBusy ? <Spinner size={16} /> : "Подтвердить"}
              </GlassButton>
            </div>
          </motion.div>
        </motion.div>
      )}
      {/* ===== Модалки документов ===== */}
      <LegalDocumentModal title="Пользовательское соглашение" content={TERMS_OF_SERVICE} onClose={() => setShowTerms(false)} open={showTerms} />
      <LegalDocumentModal title="Политика конфиденциальности" content={PRIVACY_POLICY} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
      {supportOpen && <SupportChat onClose={() => setSupportOpen(false)} />}
    </div>
  );
}
