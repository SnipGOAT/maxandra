import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { navigate } from "../lib/router";
import { formatDayLabel, formatTime } from "../lib/utils";
import { ModalShell } from "./ChatParts";
import { LegalDocumentModal, TERMS_OF_SERVICE, PRIVACY_POLICY } from "./LegalDocuments";
import { GlassButton, IconBell, IconCheck, IconEdit, IconGlass, IconMoon, IconVolume, Spinner, Toggle, IconFileText, IconTrash, IconGear, IconMegaphone } from "./ui";
import type { ThemeId } from "../lib/db";

const THEME_SWATCHES: Array<{ id: ThemeId; label: string; bg: string }> = [
  { id: "midnight", label: "Полночь", bg: "linear-gradient(160deg,#0a1626,#040a13)" },
  { id: "light", label: "Светлая", bg: "linear-gradient(160deg,#f2fafd,#d9ecf5)" },
  { id: "emerald", label: "Изумруд", bg: "linear-gradient(160deg,#07231a,#03110c)" },
  { id: "sunset", label: "Закат", bg: "linear-gradient(160deg,#261210,#150a08)" },
  { id: "amethyst", label: "Аметист", bg: "linear-gradient(160deg,#1a0f2e,#0d0716)" },
  { id: "auto", label: "Как в системе", bg: "linear-gradient(115deg,#0a1626 50%,#f2fafd 50%)" },
];

/** Отдельная страница настроек мессенджера (оформление, чаты, уведомления, приватность, устройства). */
export default function SettingsScreen() {
  const { settings, updateSettings, cloud, user, isAdmin, pushToast } = useApp();
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showCookieSettings, setShowCookieSettings] = useState(false);
  const prefs = settings.prefs;

  // Получаем статус согласий из БД (если пользователь залогинен)
  const userConsent = user ? db.getUser(user.id) : null;
  const termsAccepted = userConsent?.terms_accepted === 1;
  const privacyAccepted = userConsent?.privacy_accepted === 1;
  const legalVersion = userConsent?.legal_version || "—";
  const legalAcceptedAt = userConsent?.legal_accepted_at ? new Date(userConsent.legal_accepted_at).toLocaleDateString("ru-RU") : "—";

  const handleSupport = async () => {
    try {
      const res = await net.apiStartSupport();
      if (res?.chatId) {
        pushToast("success", "Чат с поддержкой создан", "Перейдите во вкладку «Чаты», чтобы открыть его");
      } else {
        pushToast("error", "Поддержка недоступна", "Администратор не найден");
      }
    } catch {
      pushToast("error", "Ошибка", "Не удалось создать чат с поддержкой");
    }
  };

  return (
    <div className="h-full overflow-y-auto scroll-slim">
      <div className="max-w-[560px] mx-auto px-4 sm:px-6 py-6 space-y-4 pb-20 md:pb-6">
        <motion.h2 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="font-display font-bold text-[21px] text-[var(--tx)] px-1">
          Настройки
        </motion.h2>

        {/* ===== Оформление ===== */}
        <Section title="Оформление">
          <div className="px-4 py-3.5 border-b border-[var(--g-border)]">
            <div className="flex items-center gap-3.5 mb-3">
              <span className="glass-soft rounded-xl p-2.5 text-[var(--acc)]"><IconMoon size={19} /></span>
              <span className="font-bold text-[14.5px] text-[var(--tx)]">Тема</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {THEME_SWATCHES.map((t) => (
                <button key={t.id} onClick={() => updateSettings({ theme: t.id })}
                  className={`rounded-xl overflow-hidden border-2 transition-all cursor-pointer ${settings.theme === t.id ? "!border-[var(--acc)]" : "border-[var(--g-border)] hover:border-[var(--g-border-hi)]"}`}>
                  <span className="block h-10 relative" style={{ background: t.bg }}>
                    {settings.theme === t.id && (
                      <span className="absolute inset-0 flex items-center justify-center text-[var(--acc)]"><IconCheck size={18} sw={3} /></span>
                    )}
                  </span>
                  <span className="block text-[11px] font-bold py-1.5 text-[var(--tx-dim)] glass-soft border-0">{t.label}</span>
                </button>
              ))}
            </div>
          </div>
          <SettingRow icon={<MotionIcon />} title="Живой фон" sub="Волны Liquid Glass и переходы">
            <div className="glass-soft rounded-xl p-1 flex gap-1">
              {([["off", "Стоп"], ["calm", "Спокойно"], ["lively", "Живо"]] as const).map(([v, label]) => (
                <button key={v} onClick={() => updateSettings({ prefs: { ...prefs, bgMotion: v } })}
                  className={`rounded-lg px-2 py-1.5 text-[11.5px] font-bold transition-all cursor-pointer ${prefs.bgMotion === v ? "text-[var(--acc-ink)]" : "text-[var(--tx-dim)]"}`}
                  style={prefs.bgMotion === v ? { background: "var(--acc-grad)" } : undefined}>{label}</button>
              ))}
            </div>
          </SettingRow>
          <SettingRow icon={<IconGlass size={19} />} title="Эффекты стекла" sub="Интенсивность размытия и преломления" last>
            <div className="flex items-center gap-3 w-full">
              <span className="text-[12px] font-bold text-[var(--tx-faint)] w-8 text-right">{settings.glass}%</span>
              <input type="range" min="0" max="100" step="5" value={settings.glass}
                onChange={(e) => updateSettings({ glass: Number(e.target.value) })}
                className="flex-1 h-2 -webkit-appearance-none appearance-none rounded-full bg-[var(--g-border)] cursor-pointer accent-[var(--acc)]"
                onInput={(e) => updateSettings({ glass: Number((e.currentTarget as HTMLInputElement).value) })} />
            </div>
          </SettingRow>
        </Section>

        {/* ===== Чаты и сообщения ===== */}
        <Section title="Чаты и сообщения">
          <SettingRow icon={<IconEdit size={19} />} title="Enter отправляет" sub="Иначе Enter — перенос строки">
            <Toggle checked={prefs.enterSend} onChange={(v) => updateSettings({ prefs: { ...prefs, enterSend: v } })} label="Enter отправляет" />
          </SettingRow>
          <SettingRow icon={<IconVolume size={19} />} title="Звук" sub="Сигнал при входящих сообщениях">
            <Toggle checked={settings.sound} onChange={(v) => updateSettings({ sound: v })} label="Звук" />
          </SettingRow>
          <SettingRow icon={<VibrateIcon />} title="Вибрация" sub="На телефонах и планшетах" last>
            <Toggle checked={prefs.vibration} onChange={(v) => updateSettings({ prefs: { ...prefs, vibration: v } })} label="Вибрация" />
          </SettingRow>
        </Section>

        {/* ===== Уведомления ===== */}
        <Section title="Уведомления">
          <SettingRow icon={<IconBell size={19} />} title="Уведомления" sub="Пуши вне приложения и всплывающие внутри">
            <Toggle checked={settings.notifications} onChange={(v) => updateSettings({ notifications: v })} label="Уведомления" />
          </SettingRow>
          <SettingRow icon={<IconFileText size={19} />} title="Текст в уведомлениях" sub="Иначе — «Новое сообщение» без текста">
            <Toggle checked={prefs.notifPreview} onChange={(v) => updateSettings({ prefs: { ...prefs, notifPreview: v } })} label="Текст в уведомлениях" />
          </SettingRow>
          <SettingRow icon={<IconVolume size={19} />} title="Звук уведомлений" sub="Воспроизводить звук при получении" last>
            <Toggle checked={settings.sound} onChange={(v) => updateSettings({ sound: v })} label="Звук" />
          </SettingRow>
        </Section>

        {/* ===== Приватность ===== */}
        <Section title="Приватность">
          <SettingRow icon={<EyeOffIcon />} title="Скрывать время входа" sub="Другие увидят «был(а) недавно»">
            <Toggle checked={prefs.hideLastSeen} onChange={(v) => updateSettings({ prefs: { ...prefs, hideLastSeen: v } })} label="Скрывать время входа" />
          </SettingRow>
          <SettingRow icon={<IconCheck size={19} />} title="Отчёты о прочтении" sub="Галочки прочтения у собеседников" last>
            <Toggle checked={prefs.readReceipts} onChange={(v) => updateSettings({ prefs: { ...prefs, readReceipts: v } })} label="Отчёты о прочтении" />
          </SettingRow>
        </Section>

        {/* ===== Безопасность ===== */}
        <Section title="Безопасность">
          <SettingRow icon={<DeviceIcon />} title="Управление устройствами" sub="Устройства, где выполнен вход в аккаунт">
            <button onClick={() => setSessionsOpen(true)}
              className="rounded-xl px-3.5 py-2 text-[13px] font-bold text-[var(--acc-ink)] cursor-pointer transition-transform hover:scale-[1.03]"
              style={{ background: "var(--acc-grad)", boxShadow: "0 3px 12px rgba(0,0,0,0.3)" }}>
              Открыть
            </button>
          </SettingRow>
          <SettingRow icon={<IconMegaphone size={19} />} title="Поддержка" sub="Написать администратору / сообщить о проблеме" last>
            <button onClick={handleSupport}
              className="rounded-xl px-3.5 py-2 text-[13px] font-bold text-[var(--acc)] cursor-pointer transition-colors hover:bg-[rgba(69,224,192,0.12)]"
              style={{ background: "rgba(69,224,192,0.08)", border: "1px solid rgba(69,224,192,0.2)" }}>
              Написать в поддержку
            </button>
          </SettingRow>
        </Section>

        {/* ===== Правовые и приватность ===== */}
        <Section title="Правовые и приватность">
          <SettingRow icon={<IconFileText size={19} />} title="Пользовательское соглашение" sub={termsAccepted ? `Принято ${legalAcceptedAt} (v${legalVersion})` : "Не принято"} last>
            <button onClick={() => setShowTerms(true)}
              className="rounded-xl px-3.5 py-2 text-[13px] font-bold text-[var(--acc)] cursor-pointer transition-colors hover:bg-[rgba(69,224,192,0.12)]"
              style={{ background: "rgba(69,224,192,0.08)", border: "1px solid rgba(69,224,192,0.2)" }}>
              {termsAccepted ? "Просмотреть" : "Принять"}
            </button>
          </SettingRow>
          <SettingRow icon={
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
            } title="Политика конфиденциальности" sub={privacyAccepted ? `Принято ${legalAcceptedAt} (v${legalVersion})` : "Не принято"} last>
            <button onClick={() => setShowPrivacy(true)}
              className="rounded-xl px-3.5 py-2 text-[13px] font-bold text-[var(--acc)] cursor-pointer transition-colors hover:bg-[rgba(69,224,192,0.12)]"
              style={{ background: "rgba(69,224,192,0.08)", border: "1px solid rgba(69,224,192,0.2)" }}>
              {privacyAccepted ? "Просмотреть" : "Принять"}
            </button>
          </SettingRow>
          <SettingRow icon={
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 0 0 0-16 8 8 0 0 0 0 16z" />
                <path d="M12 6v6l4 2" />
              </svg>
            } title="Cookies и локальное хранилище" sub="Настройки согласия на хранение данных" last>
            <button onClick={() => setShowCookieSettings(true)}
              className="rounded-xl px-3.5 py-2 text-[13px] font-bold text-[var(--acc)] cursor-pointer transition-colors hover:bg-[rgba(69,224,192,0.12)]"
              style={{ background: "rgba(69,224,192,0.08)", border: "1px solid rgba(69,224,192,0.2)" }}>
              Настроить
            </button>
          </SettingRow>
          {user && (
            <SettingRow icon={<IconTrash size={19} />} title="Удалить аккаунт" sub="Полное удаление всех данных (необратимо)" last>
              <button
                className="rounded-xl px-3.5 py-2 text-[13px] font-bold text-[#ff5c7a] cursor-pointer transition-colors hover:bg-[rgba(255,92,122,0.12)]"
                style={{ border: "1px solid rgba(255,92,122,0.2)" }}
                onClick={() => {
                  if (confirm("Вы уверены? Это действие необратимо. Все сообщения, чаты и данные будут удалены навсегда.")) {
                    // TODO: Implement account deletion
                    alert("Функция удаления аккаунта будет реализована в следующем обновлении");
                  }
                }}
              >
                Удалить аккаунт
              </button>
            </SettingRow>
          )}
        </Section>

        {/* ===== Администрирование (только для админов) ===== */}
        {isAdmin && (
          <Section title="Администрирование">
            <SettingRow icon={<IconGear size={19} />} title="Панель администратора" sub="Статистика, пользователи, рассылки, чаты поддержки" last>
              <button onClick={() => navigate("/admin")}
                className="rounded-xl px-3.5 py-2 text-[13px] font-bold text-[var(--acc-ink)] cursor-pointer transition-transform hover:scale-[1.03]"
                style={{ background: "var(--acc-grad)", boxShadow: "0 3px 12px rgba(0,0,0,0.3)" }}>
                Открыть панель
              </button>
            </SettingRow>
          </Section>
        )}
      </div>

      <SessionsModal open={sessionsOpen} cloud={cloud} onClose={() => setSessionsOpen(false)} />
      {/* Legal Document Modals */}
      <LegalDocumentModal title="Пользовательское соглашение" content={TERMS_OF_SERVICE} onClose={() => setShowTerms(false)} open={showTerms} />
      <LegalDocumentModal title="Политика конфиденциальности" content={PRIVACY_POLICY} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
      <LegalDocumentModal title="Настройки Cookies" content={PRIVACY_POLICY} onClose={() => setShowCookieSettings(false)} open={showCookieSettings} />
    </div>
  );
}

/* ---------- секции ---------- */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <motion.section initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: "easeOut" }}
      className="glass rounded-[26px] p-2.5">
      <div className="px-4 pt-3 pb-1 text-[12px] font-extrabold text-[var(--tx-faint)] tracking-wide">{title.toUpperCase()}</div>
      {children}
    </motion.section>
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

/* ---------- устройства (сессии) ---------- */
function SessionsModal({ open, cloud, onClose }: { open: boolean; cloud: boolean; onClose: () => void }) {
  const { pushToast } = useApp();
  const [sessions, setSessions] = useState<net.SessionInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!cloud) return;
    setSessions(null);
    const list = await net.apiSessions();
    setSessions(list);
  }, [cloud]);

  useEffect(() => { if (open) void load(); }, [open, load]);

  const revoke = async (id: string) => {
    setBusy(id);
    try {
      await net.apiRevokeSession(id);
      pushToast("info", "Устройство отключено", "Сеанс на этом устройстве завершён");
      await load();
    } finally { setBusy(null); }
  };
  const revokeOthers = async () => {
    setBusy("others");
    try {
      await net.apiRevokeOthers();
      pushToast("info", "Готово", "Завершены сеансы на всех других устройствах");
      await load();
    } finally { setBusy(null); }
  };

  if (!open) return null;
  return (
    <ModalShell onClose={onClose} width={420}>
      <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-1 flex items-center gap-2">
        <DeviceIcon /> Активные устройства
      </div>
      <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
        Устройства, на которых выполнен вход в ваш аккаунт. Завершите сеанс, чтобы выйти на этом устройстве.
      </p>

      {!cloud ? (
        <div className="glass-soft rounded-2xl p-5 text-center">
          <div className="text-[13.5px] font-semibold text-[var(--tx)]">Работает в локальном режиме</div>
          <div className="text-[12.5px] text-[var(--tx-dim)] mt-1 leading-relaxed">
            Управление устройствами доступно, когда мессенджер подключён к серверу. Сейчас используется локальный режим.
          </div>
        </div>
      ) : sessions === null ? (
        <div className="flex justify-center py-8"><Spinner size={24} className="text-[var(--acc)]" /></div>
      ) : sessions.length === 0 ? (
        <div className="glass-soft rounded-2xl p-5 text-center text-[13px] text-[var(--tx-dim)]">Активных устройств не найдено</div>
      ) : (
        <>
          <div className="space-y-2 mb-4 max-h-[300px] overflow-y-auto scroll-slim">
            {sessions.map((s) => (
              <div key={s.id} className="glass-soft rounded-2xl p-3 flex items-center gap-3">
                <span className="glass-soft rounded-xl p-2.5 text-[var(--acc)] shrink-0"><DeviceIcon /></span>
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-2">
                    <span className="font-bold text-[13.5px] text-[var(--tx)] truncate">{s.device}</span>
                    {s.current && (
                      <span className="text-[10px] font-extrabold text-[var(--acc)] px-1.5 py-0.5 rounded-md" style={{ background: "color-mix(in srgb, var(--acc) 16%, transparent)" }}>
                        это устройство
                      </span>
                    )}
                  </span>
                  <span className="block text-[11.5px] text-[var(--tx-faint)] mt-0.5">
                    Вход: {formatDayLabel(s.created_at)}, {formatTime(s.created_at)}
                  </span>
                </span>
                <button onClick={() => void revoke(s.id)} disabled={busy !== null}
                  className="text-[11.5px] font-bold text-[#ff8aa5] hover:text-[#ff5c84] disabled:opacity-50 cursor-pointer px-2 py-1.5 rounded-lg hover:bg-[rgba(255,122,156,0.1)] transition-colors shrink-0">
                  {busy === s.id ? <Spinner size={14} /> : "Выйти"}
                </button>
              </div>
            ))}
          </div>
          <GlassButton variant="danger" size="md" className="w-full" onClick={() => void revokeOthers()} disabled={busy !== null}>
            {busy === "others" ? <Spinner size={16} /> : "Выйти на всех других устройствах"}
          </GlassButton>
        </>
      )}
    </ModalShell>
  );
}

/* ---------- иконки настроек ---------- */
function FontSizeIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 18 9 6h1l5 12M6 14h7M15 18l3.5-8h1L23 18M16.5 15.5h5" /></svg>;
}
function MotionIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 12c2-4.5 4-4.5 6 0s4 4.5 6 0 4-4.5 6 0" /></svg>;
}
function VibrateIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="8" y="4" width="8" height="16" rx="2" /><path d="M4.5 9v6M19.5 9v6" /></svg>;
}
function EyeOffIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4.5 20 20M9.9 6.2A9.8 9.8 0 0 1 12 6c4.5 0 8 3 9.5 6-.6 1.2-1.6 2.5-2.9 3.6M6.4 7.5C4.8 8.7 3.6 10.3 2.5 12c1.5 3 5 6 9.5 6 1.4 0 2.7-.3 3.9-.8" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>;
}
function DeviceIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5" width="17" height="11" rx="2" /><path d="M9 19.5h6M12 16v3.5" /></svg>;
}
