import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { navigate } from "../lib/router";
import { formatDayLabel, formatTime } from "../lib/utils";
import { ModalShell } from "./ChatParts";
import SupportChat from "./SupportChat";
import { LegalDocumentModal, TERMS_OF_SERVICE, PRIVACY_POLICY } from "./LegalDocuments";
import { GlassButton, IconBell, IconCheck, IconEdit, IconGlass, IconMoon, IconVolume, Spinner, Toggle, IconFileText, IconTrash, IconGear, IconMegaphone, ErrorBoundary, IconPhone } from "./ui";
import type { ThemeId } from "../lib/db";

const THEME_SWATCHES: Array<{ id: ThemeId; label: string; bg: string }> = [
  { id: "midnight", label: "Полночь", bg: "linear-gradient(160deg,#0a1626,#040a13)" },
  { id: "light", label: "Светлая", bg: "linear-gradient(160deg,#f2fafd,#d9ecf5)" },
  { id: "emerald", label: "Изумруд", bg: "linear-gradient(160deg,#07231a,#03110c)" },
  { id: "sunset", label: "Закат", bg: "linear-gradient(160deg,#261210,#150a08)" },
  { id: "amethyst", label: "Аметист", bg: "linear-gradient(160deg,#1a0f2e,#0d0716)" },
  { id: "auto", label: "Как в системе", bg: "linear-gradient(115deg,#0a1626 50%,#f2fafd 50%)" },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="glass rounded-[26px] p-2.5">
      <div className="px-4 pt-3 pb-1 text-[12px] font-extrabold text-[var(--tx-faint)] tracking-wide">{title.toUpperCase()}</div>
      {children}
    </div>
  );
}

function SettingRow({ icon, title, sub, children, last = false }: {
  icon: React.ReactNode; title: string; sub: string; children: React.ReactNode; last?: boolean;
}) {
  return (
    <div className={`flex items-center gap-3.5 px-4 py-3.5 ${last ? "" : "border-b border-[var(--g-border)]"}`}>
      <span className="glass-soft rounded-xl p-2.5 text-[var(--acc)] shrink-0">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="block font-bold text-[14px] text-[var(--tx)]">{title}</span>
        <span className="block text-[12px] text-[var(--tx-faint)] mt-0.5">{sub}</span>
      </span>
      {children}
    </div>
  );
}

function SessionsModal({ open, cloud, onClose }: { open: boolean; cloud: boolean; onClose: () => void }) {
  if (!open) return null;
  const { user, pushToast } = useApp();
  const [sessions, setSessions] = useState<import("../lib/net").SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!open) return;
    (async () => {
      try {
        const res = await net.apiSessions();
        setSessions(res);
      } catch { pushToast("error", "Не удалось загрузить сессии"); }
      finally { setLoading(false); }
    })();
  }, [open, cloud]);
  const revoke = async (id: string) => {
    try {
      await net.apiRevokeSession(id);
      pushToast("success", "Сессия отозвана");
      setSessions((s) => s.filter((x) => x.id !== id));
    } catch { pushToast("error", "Не удалось отозвать"); }
  };
  const revokeAll = async () => {
    try {
      await net.apiRevokeOthers();
      pushToast("success", "Все сессии отозваны");
      setSessions([]);
    } catch { pushToast("error", "Не удалось отозвать все"); }
  };
  return (
    <ModalShell onClose={onClose} width={480}>
      {loading ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : (
        <div className="space-y-2 p-2">
          {sessions.map((s) => (
            <div key={s.id} className="flex items-center justify-between glass rounded-xl p-3">
              <div className="flex items-center gap-3">
                <div className="glass-soft rounded-xl p-2 text-[var(--acc)]"><IconFileText size={18} /></div>
                <div>
                  <div className="font-bold text-[14px] text-[var(--tx)]">{s.current ? "Текущая сессия" : "Другая сессия"}</div>
                  <div className="text-[12px] text-[var(--tx-faint)]">
                    {new Date(s.created_at).toLocaleString("ru-RU")}
                  </div>
                </div>
              </div>
              {!s.current && (
                <GlassButton variant="danger" size="sm" onClick={() => revoke(s.id)}>Отозвать</GlassButton>
              )}
            </div>
          ))}
          {sessions.length > 1 && (
            <GlassButton variant="danger" size="sm" className="w-full mt-2" onClick={revokeAll}>Отозвать все остальные</GlassButton>
          )}
        </div>
      )}
      <div className="px-4 py-3 text-center text-[12px] text-[var(--tx-faint)] border-t border-[var(--g-border)]">
        Активные сессии
      </div>
    </ModalShell>
  );
}

function SettingsScreenInner() {
  const { settings, updateSettings, cloud, user, isAdmin, pushToast, addPhoneConfirm } = useApp();
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showCookieSettings, setShowCookieSettings] = useState(false);
  /* Номер телефона */
  const [phoneModalOpen, setPhoneModalOpen] = useState(false);
  const [phoneStep, setPhoneStep] = useState<"number" | "code">("number");
  const [phone, setPhone] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [smsDevCode, setSmsDevCode] = useState<string | null>(null);
  const prefs = settings.prefs;

  const userConsent = user ? db.getUser(user.id) : null;
  const termsAccepted = userConsent?.terms_accepted === 1;
  const privacyAccepted = userConsent?.privacy_accepted === 1;
  const legalVersion = userConsent?.legal_version || "—";
  const legalAcceptedAt = userConsent?.legal_accepted_at ? new Date(userConsent.legal_accepted_at).toLocaleDateString("ru-RU") : "—";

  const handleSupport = () => {
    setSupportOpen(true);
  };

  return (
    <div className="h-full overflow-y-auto scroll-slim">
      <div className="space-y-5 p-4 pt-2">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-display font-extrabold text-[24px] text-[var(--tx)]">Настройки</div>
            <div className="text-[13px] text-[var(--tx-dim)] mt-0.5">Оформление, чаты, уведомления, приватность, устройства</div>
          </div>
          <GlassButton variant="ghost" size="sm" onClick={() => navigate("/chats")}>
            <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>
          </GlassButton>
        </div>

        <Section title="Оформление">
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>}
            title="Тема"
            sub="Цветовая схема интерфейса"
            last={false}
          >
            <div className="flex flex-wrap gap-2">
              {THEME_SWATCHES.map((t) => (
                <button
                  key={t.id}
                  onClick={() => updateSettings({ ...settings, theme: t.id as ThemeId })}
                  className={`relative rounded-2xl p-2.5 transition-all duration-200 border-2 ${
                    settings.theme === t.id ? "border-[var(--acc)] scale-105" : "border-transparent hover:border-[var(--g-border-hi)]"
                  }`}
                  style={{ background: t.bg }}
                  aria-label={t.label}
                  aria-pressed={settings.theme === t.id}
                >
                  {settings.theme === t.id && <IconCheck size={16} sw={2.5} className="absolute top-1 right-1 text-[var(--acc)]" />}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2.25a10 10 0 1 0 10 10 10 10 0 0 0-10-10z" /></svg>}
            title="Эффект стекла"
            sub="Прозрачность и размытие панелей"
            last={true}
          >
            <Toggle checked={settings.glass === 100} onChange={(v) => updateSettings({ ...settings, glass: v ? 100 : 0 })} />
          </SettingRow>
        </Section>

        <Section title="Чаты">
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 18 9 6h1l5 12M6 14h7M15 18l3.5-8h1L23 18M16.5 15.5h5" /></svg>}
            title="Размер шрифта"
            sub="Масштаб текста в сообщениях"
            last={false}
          >
            <div className="flex items-center gap-3">
              <span className="text-[12px] text-[var(--tx-faint)]">Мелкий</span>
              <input type="range" min="0.8" max="1.4" step="0.05"
                value={prefs.fontScale ?? 1}
                onChange={(e) => updateSettings({ ...settings, prefs: { ...prefs, fontScale: parseFloat(e.target.value) } })}
                className="flex-1 accent-[var(--acc)]" />
              <span className="text-[12px] text-[var(--tx-faint)]">Крупный</span>
            </div>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>}
            title="Уведомления"
            sub="Звук и всплывающие уведомления"
            last={false}
          >
            <div className="flex items-center gap-3">
              <Toggle checked={settings.notifications} onChange={(v) => updateSettings({ ...settings, notifications: v })} />
              <Toggle checked={settings.sound} onChange={(v) => updateSettings({ ...settings, sound: v })} />
            </div>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 12c2-4.5 4-4.5 6 0s4 4.5 6 0 4-4.5 6 0" /></svg>}
            title="Анимации"
            sub="Уменьшить движение интерфейса"
            last={true}
          >
            <Toggle checked={prefs.reducedMotion} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, reducedMotion: v } })} />
          </SettingRow>
        </Section>

        <Section title="Приватность и безопасность">
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z" /><path d="M12 6v6l4 2" /></svg>}
            title="Последний визит"
            sub="Кто видит время вашего выхода из сети"
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => {}}>Настроить (скоро)</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>}
            title="Удалить аккаунт"
            sub="Необратимо удалить все данные"
            last={false}
          >
            <GlassButton variant="danger" size="sm" onClick={() => {}}>Удалить (скоро)</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 12h12" /></svg>}
            title="Двухфакторная аутентификация (2FA)"
            sub="Дополнительная защита входа"
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => {}}>Настроить (скоро)</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconPhone size={18} />}
            title="Номер телефона"
            sub={user?.phone ? `Привязан: ${user.phone}` : "Не привязан — добавьте для входа по SMS и восстановления"}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => {
              setPhoneStep("number");
              setPhone("");
              setSmsCode("");
              setPhoneError(null);
              setSmsDevCode(null);
              setPhoneModalOpen(true);
            }}>
              {user?.phone ? "Изменить" : "Добавить"}
            </GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline d="M14 2v20" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /><polyline d="M10 9 9 9 8 9" /></svg>}
            title="Условия использования"
            sub={termsAccepted ? `Принято ${legalAcceptedAt} (v${legalVersion})` : "Не принято"}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setShowTerms(true)}>Открыть</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z" /><path d="M12 16v-4" /><path d="M12 8h.01" /></svg>}
            title="Политика конфиденциальности"
            sub={privacyAccepted ? `Принято ${legalAcceptedAt} (v${legalVersion})` : "Не принято"}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setShowPrivacy(true)}>Открыть</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M19 4v5l-4-4-4 4V4l6-6 6 6z" /></svg>}
            title="Таймер автоудаления сообщений"
            sub="Сообщения в чатах удаляются автоматически по истечении срока (0 = выключено)"
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => {}}>Настроить (скоро)</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 12h12" /></svg>}
            title="Настройки Cookies"
            sub="Управление согласием на cookies"
            last={true}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setShowCookieSettings(true)}>Открыть</GlassButton>
          </SettingRow>
        </Section>

        <Section title="Устройства">
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 12c2-4.5 4-4.5 6 0s4 4.5 6 0 4-4.5 6 0" /></svg>}
            title="Активные сессии"
            sub="Управление входами в аккаунт"
            last={true}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setSessionsOpen(true)}>
              <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline d="M14 2v20" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /><polyline d="M10 9 9 9 8 9" /></svg> Открыть
            </GlassButton>
          </SettingRow>
        </Section>

        <Section title="Данные и трафик">
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 3v18h18V3H3z" /><path d="M3 13h18v-8H3v8z" /></svg>}
            title="Автоскачивание медиа"
            sub="Когда автоматически скачивать фото, видео и файлы"
            last={true}
          >
            <div className="flex items-center gap-2">
              {(["wifi", "mobile", "never"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => updateSettings({ ...settings, prefs: { ...prefs, autoDownloadMedia: v } })}
                  className={`px-2.5 py-1 rounded-md text-[12px] font-bold transition-all ${
                    prefs.autoDownloadMedia === v
                      ? "text-[var(--acc-ink)]"
                      : "text-[var(--tx-dim)] hover:text-[var(--tx)]"
                  } ${prefs.autoDownloadMedia === v ? "bg-[var(--acc)]" : "glass-soft"}`}
                >
                  {v === "wifi" ? "Wi-Fi" : v === "mobile" ? "Всегда" : "Никогда"}
                </button>
              ))}
            </div>
          </SettingRow>
        </Section>

        <Section title="Помощь и поддержка">
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" /></svg>}
            title="Написать в поддержку"
            sub="Создать чат с администрацией"
            last={true}
          >
            <GlassButton variant="ghost" size="sm" onClick={handleSupport}>
              <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg> Открыть чат
            </GlassButton>
          </SettingRow>
        </Section>
        <LegalDocumentModal title="Условия использования" content={TERMS_OF_SERVICE} onClose={() => setShowTerms(false)} open={showTerms} />
        <LegalDocumentModal title="Политика конфиденциальности" content={PRIVACY_POLICY} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
        <LegalDocumentModal title="Настройки Cookies" content={PRIVACY_POLICY} onClose={() => setShowCookieSettings(false)} open={showCookieSettings} />
        {supportOpen && <SupportChat onClose={() => setSupportOpen(false)} />}
        <SessionsModal open={sessionsOpen} cloud={cloud} onClose={() => setSessionsOpen(false)} />
        {/* Модалка добавления номера телефона */}
        {phoneModalOpen && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] flex items-center justify-center p-6"
            style={{ background: "rgba(2,6,12,0.7)", backdropFilter: "blur(10px)" }} onClick={() => setPhoneModalOpen(false)}>
            <motion.div initial={{ scale: 0.92, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.94, opacity: 0 }}
              transition={{ type: "spring", stiffness: 360, damping: 30 }}
              className="glass-deep rounded-[26px] p-6 w-full max-w-[400px]" onClick={(e) => e.stopPropagation()}>
              <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">
                {phoneStep === "number" ? "Добавить номер телефона" : "Подтвердить номер"}
              </div>
              <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                {phoneStep === "number"
                  ? "Введите номер телефона — на него придёт код подтверждения."
                  : `Введите код из SMS на номер <span className="font-bold text-[var(--tx)]">${phone}</span>.`}
              </p>
              {phoneStep === "number" && (
                <>
                  <input className="field mb-3" placeholder="+7 900 123-45-67" value={phone}
                    onChange={(e) => {
                      const v = e.target.value.replace(/[^0-9+]/g, "");
                      setPhone(v.length > 0 && !v.startsWith("+") ? "+" + v : v);
                    }}
                    autoComplete="tel" autoFocus maxLength={20} />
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
                  <div className="flex gap-2">
                    <GlassButton variant="soft" className="flex-1" onClick={() => setPhoneModalOpen(false)}>Отмена</GlassButton>
                    <GlassButton variant="primary" className="flex-1" onClick={async () => {
                      if (!/^\+\d{7,15}$/.test(phone)) { setPhoneError("Введите номер в формате +79001234567"); return; }
                      setPhoneBusy(true);
                      try {
                        const r = await net.apiAddPhoneSend(phone);
                        if (r.ok) {
                          if (r.devCode) setSmsDevCode(r.devCode);
                          setPhoneStep("code");
                        } else { setPhoneError("Не удалось отправить код"); }
                      } catch (e) { setPhoneError(e instanceof Error ? e.message : "Ошибка"); }
                      finally { setPhoneBusy(false); }
                    }} disabled={phoneBusy}>
                      {phoneBusy ? <Spinner size={16} /> : "Отправить код"}
                    </GlassButton>
                  </div>
                </>
              )}
              {phoneStep === "code" && (
                <>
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
                  <div className="flex gap-2">
                    <GlassButton variant="soft" className="flex-1" onClick={() => setPhoneStep("number")}>Назад</GlassButton>
                    <GlassButton variant="primary" className="flex-1" onClick={async () => {
                      if (!/^\d{6}$/.test(smsCode)) { setPhoneError("Введите 6-значный код"); return; }
                      setPhoneBusy(true);
                      try {
                        await addPhoneConfirm(phone, smsCode);
                        setPhoneModalOpen(false);
                        setPhoneStep("number");
                        setPhone("");
                        setSmsCode("");
                        pushToast("success", `Номер ${phone} привязан и подтверждён`);
                      } catch (e) { setPhoneError(e instanceof Error ? e.message : "Ошибка подтверждения"); }
                      finally { setPhoneBusy(false); }
                    }} disabled={phoneBusy}>
                      {phoneBusy ? <Spinner size={16} /> : "Подтвердить"}
                    </GlassButton>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </div>
    </div>
  );
}

export default function SettingsScreen() {
  return (
    <ErrorBoundary name="SettingsScreen" fallback={
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="glass-deep rounded-[26px] p-8 max-w-[400px] text-center">
          <div className="font-display font-bold text-[20px] text-[var(--tx)]">Ошибка в настройках</div>
          <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">
            Не удалось загрузить настройки. Попробуйте перезагрузить приложение.
          </p>
          <button onClick={() => window.location.reload()}
            className="mt-5 px-6 py-2.5 rounded-2xl font-bold text-[var(--acc-ink)] cursor-pointer transition-transform hover:scale-[1.03]"
            style={{ background: "var(--acc-grad)", boxShadow: "0 6px 20px rgba(0,0,0,0.35)" }}>
            Перезагрузить
          </button>
        </div>
      </div>
    }>
      <SettingsScreenInner />
    </ErrorBoundary>
  );
}