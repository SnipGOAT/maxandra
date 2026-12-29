import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode-generator";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { formatDayLabel, formatTime, fileToDataURL, uiLocale } from "../lib/utils";
import { BIRTH_DATE_DISPLAY_OPTIONS, formatBirthDate, isValidBirthDate } from "../lib/birthDate";
import { isNativeCacheManagementAvailable } from "../lib/nativeCache";
import { detectNativePlatform } from "../lib/appUpdate";
import { useI18n } from "../lib/i18n";
import { ENERGY_KEYS, normalizeEnergySaving } from "../lib/energySaving";
import MemoryStorageModal from "./MemoryStorageModal";
import EnergySavingModal from "./EnergySavingModal";
import { ModalShell } from "./ChatParts";
import SupportChat from "./SupportChat";
import { LegalDocumentModal, CookieSettingsModal, termsOfServiceText, privacyPolicyText } from "./LegalDocuments";
import { Avatar, GlassButton, IconBell, IconCheck, IconClose, IconEdit, IconGlass, IconMoon, IconVolume, IconSmile, IconActivity, IconUserPlus, IconUsers, Spinner, Toggle, MorphPill, IconFileText, IconTrash, IconGear, IconMegaphone, ErrorBoundary, IconPhone, IconShield, IconSticker, IconFolder, IconBan, IconClock, IconBack, IconPalette, IconType, IconChecks, IconRefreshCw, IconSearch, IconEnter, IconSmartphone, IconGauge, IconKeyboard, IconLock, IconCalendar, IconEye, IconProfile, IconBookmark, IconMusic, IconShieldCheck, IconCookie, IconDownload, IconDatabase, IconMessageCircle, IconMonitor, IconLaptop, MODAL_BACKDROP, ModalPortal, useEscapeClose } from "./ui";
import { ThemePreview, THEME_OPTIONS } from "./ThemePreview";
import { HotkeysSettingsModal } from "./HotkeysModal";
import StickersScreen from "./StickersScreen";
import SecretChatsScreen from "./SecretChatsScreen";
import ChatFoldersScreen from "./ChatFoldersScreen";
import BlockedUsersScreen from "./BlockedUsersScreen";
import ScheduledScreen from "./ScheduledScreen";

import { formatPhoneInput, normalizePhoneNumber, parsePhoneNumber } from "../lib/phone";
import { applyFontScale, getCurrentSystemFontScale } from "../lib/systemFont";
import { translate as __t } from "../lib/i18n";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="glass-flat rounded-[var(--radius-panel)] p-2.5">
      <div className="px-4 pt-3 pb-1 text-[12px] font-bold text-[var(--tx-faint)]">{title}</div>
      {children}
    </div>
  );
}

/* Нижние секции настроек монтируются после первого кадра (каскадом), чтобы
   открытие экрана не строило сразу ~1000 DOM-узлов и не давало длинный long task. */
function LazySection({ title, children, delay = 140, estimate = 420 }: {
  title: string; children: React.ReactNode; delay?: number; estimate?: number;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(t);
  }, [delay]);
  if (!shown) {
    return <div className="glass-flat rounded-[var(--radius-panel)]" style={{ minHeight: estimate }} aria-hidden="true" />;
  }
  return <Section title={title}>{children}</Section>;
}

function SettingRow({ icon, title, sub, children, last = false }: {
  icon: React.ReactNode; title: string; sub: string; children: React.ReactNode; last?: boolean;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3.5 gap-y-2 px-4 py-3.5 ${last ? "" : "border-b border-[var(--g-border)]"}`}>
      <span className="glass-flat rounded-xl p-2.5 text-[var(--acc)] shrink-0">{icon}</span>
      <span className="flex-1 min-w-[150px]">
        <span className="block font-bold text-[14px] text-[var(--tx)]">{title}</span>
        <span className="block text-[12px] text-[var(--tx-faint)] mt-0.5">{sub}</span>
      </span>
      <div className="ml-auto max-w-full flex flex-wrap items-center justify-end gap-1.5">{children}</div>
    </div>
  );
}

function SessionsModal({ open, cloud, onClose }: { open: boolean; cloud: boolean; onClose: () => void }) {
  /* Хуки — ДО раннего return: иначе при открытии/закрытии меняется их число
     и React роняет экран («Rendered more hooks…»). */
  const { user, pushToast } = useApp();
  const [sessions, setSessions] = useState<import("../lib/net").SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!open) return;
    (async () => {
      try {
        const res = await net.apiSessions();
        setSessions(res);
      } catch { pushToast("error", __t("Не удалось загрузить сессии")); }
      finally { setLoading(false); }
    })();
  }, [open, cloud]);
  if (!open) return null;
  const revoke = async (id: string) => {
    try {
      const ok = await net.apiRevokeSession(id);
      if (!ok) { pushToast("error", __t("Сессию не удалось отозвать (сервер отклонил)")); return; }
      pushToast("success", __t("Сессия отозвана"));
      setSessions((s) => s.filter((x) => x.id !== id));
    } catch { pushToast("error", __t("Не удалось отозвать")); }
  };
  const revokeAll = async () => {
    try {
      const ok = await net.apiRevokeOthers();
      if (!ok) { pushToast("error", __t("Не удалось отозвать все сессии")); return; }
      pushToast("success", __t("Все сессии отозваны"));
      setSessions((s) => s.filter((x) => x.current));
    } catch { pushToast("error", __t("Не удалось отозвать все")); }
  };
  return (
    <ModalShell onClose={onClose} width={480}>
      {loading ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : (
        <div className="space-y-2 p-2">
          {sessions.map((s) => {
            const pl = String(s.platform || "");
            const mobile = /Android|iOS|iPhone|iPad/i.test(s.device || "") || pl.startsWith("capacitor");
            const desktopApp = pl.startsWith("tauri");
            return (
            <div key={s.id} className="flex items-center justify-between glass-flat rounded-xl p-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="glass-flat rounded-xl p-2 text-[var(--acc)] shrink-0">
                  {mobile ? <IconSmartphone size={18} /> : desktopApp ? <IconMonitor size={18} /> : <IconLaptop size={18} />}
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-[14px] text-[var(--tx)] truncate">
                    {s.device || __t("Неизвестное устройство")}
                    {s.current && <span className="ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-bold align-middle" style={{ background: "var(--acc)", color: "var(--acc-ink)" }}>{__t("текущая")}</span>}
                  </div>
                  <div className="text-[12px] text-[var(--tx-faint)] truncate">
                    {s.app ? `${s.app} · ` : ""}{new Date(s.created_at).toLocaleString(uiLocale())}
                  </div>
                </div>
              </div>
              {!s.current && (
                <GlassButton variant="danger" size="sm" onClick={() => revoke(s.id)}>{__t("Отозвать")}</GlassButton>
              )}
            </div>
            );
          })}
          {sessions.length > 1 && (
            <GlassButton variant="danger" size="sm" className="w-full mt-2" onClick={revokeAll}>{__t("Отозвать все остальные")}</GlassButton>
          )}
        </div>
      )}
      <div className="px-4 py-3 text-center text-[12px] text-[var(--tx-faint)] border-t border-[var(--g-border)]">
        {__t("Активные сессии")}</div>
    </ModalShell>
  );
}

function TwoFactorModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pushToast } = useApp();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* ВАЖНО: все хуки — до раннего return внизу: два useState отключения 2FA
     раньше стояли после него, и открытие модалки роняло экран
     («Rendered more hooks…»). */
  const [disablePassword, setDisablePassword] = useState("");
  const [confirmingDisable, setConfirmingDisable] = useState(false);
  /* Пароль обязателен при включении 2FA: одного украденного JWT недостаточно. */
  const [enablePassword, setEnablePassword] = useState("");

  /* QR-код для аутентификатора из otpauth-URL сервера (секрет текстом остаётся ниже) */
  const qrSvg = useMemo(() => {
    if (!qrUrl) return null;
    try {
      const qr = QRCode(0, "M");
      qr.addData(qrUrl);
      qr.make();
      return qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch { return null; }
  }, [qrUrl]);

  useEffect(() => {
    if (!open) return;
    setSecret(null);
    setQrUrl(null);
    setCode("");
    setError(null);
    setEnabled(null);
    (async () => {
      try {
        const s = await net.authTOTPStatus();
        setEnabled(!!s.enabled);
      } catch {
        /* Ошибка сети ≠ «2FA выключена»: показываем ошибку, не вводим в заблуждение. */
        setError(__t("Не удалось проверить статус 2FA — проверьте соединение"));
        setEnabled(false);
      }
    })();
  }, [open]);

  if (!open) return null;

  const startSetup = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await net.authTOTPSetup();
      setSecret(r.secret);
      setQrUrl(r.qrUrl || null);
    } catch (e) {
      setError(e instanceof Error ? e.message : __t("Не удалось подготовить 2FA"));
    } finally {
      setBusy(false);
    }
  };

  const confirmEnable = async () => {
    if (!secret) return;
    if (!enablePassword) { setError(__t("Введите пароль аккаунта")); return; }
    if (!/^\d{6}$/.test(code)) { setError(__t("Введите 6-значный код из приложения")); return; }
    setBusy(true);
    setError(null);
    try {
      await net.authTOTPEnable(secret, code, enablePassword);
      setEnabled(true);
      setSecret(null);
      setCode("");
      setEnablePassword("");
      pushToast("success", __t("Двухфакторная аутентификация включена"));
    } catch (e) {
      setError(e instanceof Error ? e.message : __t("Неверный код или пароль"));
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    if (!disablePassword) { setError(__t("Введите пароль для отключения 2FA")); return; }
    setBusy(true);
    setError(null);
    try {
      await net.authTOTPDisable(disablePassword);
      setEnabled(false);
      setConfirmingDisable(false);
      setDisablePassword("");
      pushToast("success", __t("Двухфакторная аутентификация выключена"));
    } catch (e) {
      setError(e instanceof Error ? e.message : __t("Не удалось выключить 2FA"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} width={440}>
      <div className="p-5">
        <div className="font-display font-bold text-[18px] text-[var(--tx)] mb-1">{__t("Двухфакторная аутентификация")}</div>
        <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mb-4">
          {__t("После входа приложение будет запрашивать одноразовый код из приложения-аутентификатора (Google Authenticator, Authy и др.).")}</p>

        {enabled === null ? (
          <div className="flex h-24 items-center justify-center"><Spinner /></div>
        ) : enabled ? (
          <>
            <div className="glass-soft rounded-2xl p-3.5 mb-4 flex items-start gap-3">
              <span className="text-[var(--acc)] mt-0.5"><IconCheck size={19} sw={2.5} /></span>
              <span className="text-[13px] text-[var(--tx)] leading-relaxed">
                <b>{__t("2FA включена.")}</b> {__t("При следующем входе потребуется код из приложения-аутентификатора.")}</span>
            </div>
            {confirmingDisable ? (
              <>
                <input className="field mb-3" type="password" placeholder={__t("Пароль для отключения 2FA")} value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !busy && disablePassword) void disable(); }}
                  autoComplete="current-password" autoFocus />
                {error && (
                  <div className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold notice-error">
                    {error}
                  </div>
                )}
                <div className="flex gap-2">
                  <GlassButton variant="soft" className="flex-1" onClick={() => { setConfirmingDisable(false); setDisablePassword(""); setError(null); }} disabled={busy}>{__t("Отмена")}</GlassButton>
                  <GlassButton variant="danger" className="flex-1" onClick={() => void disable()} disabled={busy || !disablePassword}>
                    {busy ? <Spinner size={16} /> : __t("Выключить 2FA")}
                  </GlassButton>
                </div>
              </>
            ) : (
              <GlassButton variant="danger" className="w-full" onClick={() => setConfirmingDisable(true)}>
                {__t("Выключить двухфакторную аутентификацию")}</GlassButton>
            )}
          </>
        ) : secret ? (
          <>
            <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mb-3">
              {__t("Отсканируйте QR-код приложением-аутентификатором (Google Authenticator, Authy и др.) — или введите секрет вручную, затем укажите 6-значный код:")}</p>
            {qrSvg && (
              <div className="flex justify-center mb-3">
                <div className="bg-white rounded-2xl p-3 [&>svg]:w-[176px] [&>svg]:h-[176px] [&>svg]:block" dangerouslySetInnerHTML={{ __html: qrSvg }} aria-label={__t("QR-код для 2FA")} />
              </div>
            )}
            <div className="glass-soft rounded-2xl p-3.5 mb-3 text-center">
              <span className="font-mono font-bold text-[15px]r text-[var(--tx)] break-all">{secret}</span>
            </div>
            <input className="field mb-3" type="password" placeholder={__t("Пароль аккаунта")} value={enablePassword}
              onChange={(e) => setEnablePassword(e.target.value)}
              autoComplete="current-password" autoFocus />
            <input className="field mb-3" placeholder="123456" value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              autoComplete="one-time-code" autoFocus maxLength={6} inputMode="numeric" />
            {error && (
              <div className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold notice-error">
                {error}
              </div>
            )}
            <div className="flex gap-2">
              <GlassButton variant="soft" className="flex-1" onClick={() => { setSecret(null); setQrUrl(null); setCode(""); setError(null); }}>{__t("Отмена")}</GlassButton>
              <GlassButton variant="primary" className="flex-1" onClick={() => void confirmEnable()} disabled={busy || code.length !== 6}>
                {busy ? <Spinner size={16} /> : __t("Включить 2FA")}
              </GlassButton>
            </div>
          </>
        ) : (
          <>
            <div className="glass-soft rounded-2xl p-3.5 mb-4 flex items-start gap-3">
              <span className="text-[var(--tx-dim)] mt-0.5"><IconShield size={19} /></span>
              <span className="text-[13px] text-[var(--tx-dim)] leading-relaxed">
                <b className="text-[var(--tx)]">{__t("2FA выключена.")}</b> {__t("Включение добавит второй уровень защиты входа по одноразовому коду.")}</span>
            </div>
            {error && (
              <div className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold notice-error">
                {error}
              </div>
            )}
            <GlassButton variant="primary" className="w-full" onClick={() => void startSetup()} disabled={busy}>
              {busy ? <Spinner size={16} /> : __t("Включить двухфакторную аутентификацию")}
            </GlassButton>
          </>
        )}
      </div>
    </ModalShell>
  );
}

function DeleteAccountModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { logout, pushToast } = useApp();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) { setPassword(""); setError(null); setBusy(false); }
  }, [open]);

  if (!open) return null;

  const confirm = async () => {
    if (!password) { setError(__t("Введите пароль для подтверждения")); return; }
    setBusy(true);
    setError(null);
    try {
      await net.apiDeleteAccount(password);
      pushToast("info", __t("Аккаунт удалён"));
      logout();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : __t("Не удалось удалить аккаунт"));
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} width={440}>
      <div className="p-5">
        <div className="font-display font-bold text-[18px] text-[var(--danger)] mb-1">{__t("Удалить аккаунт?")}</div>
        <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mb-4">
          {`${__t("Действие")} `}<b className="text-[var(--tx)]">{__t("необратимо")}</b>{__t(": аккаунт, все сообщения, медиа и настройки будут удалены без возможности восстановления. Введите пароль, чтобы подтвердить.")}</p>
        <input className="field mb-3" type="password" placeholder={__t("Пароль аккаунта")} value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !busy) void confirm(); }}
          autoComplete="current-password" autoFocus />
        {error && (
          <div className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold notice-error">
            {error}
          </div>
        )}
        <div className="flex gap-2">
          <GlassButton variant="soft" className="flex-1" onClick={onClose} disabled={busy}>{__t("Отмена")}</GlassButton>
          <GlassButton variant="danger" className="flex-1" onClick={() => void confirm()} disabled={busy || !password}>
            {busy ? <Spinner size={16} /> : __t("Удалить навсегда")}
          </GlassButton>
        </div>
      </div>
    </ModalShell>
  );
}

type SettingsSubView = "stickers" | "secret" | "folders" | "blocked" | "scheduled" | null;

function SettingsScreenInner() {
  const { settings, updateSettings, cloud, user, isAdmin, pushToast, setPhoneNumber, saveProfile, chatId, tick } = useApp();
  const { t } = useI18n();
  const nativeApp = detectNativePlatform() === "android" || detectNativePlatform() === "tauri";
  /* Вторичные разделы (бывшие отдельные вкладки навигации) живут внутри
     настроек под-экранами, а не отдельными кнопками в панели навигации. */
  const [subView, setSubView] = useState<SettingsSubView>(null);
  const [scheduledChatId, setScheduledChatId] = useState<string | null>(null);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [twoFactorOpen, setTwoFactorOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showCookieSettings, setShowCookieSettings] = useState(false);
  /* Номер телефона (без SMS — только для поиска контактов) */
  const [phoneModalOpen, setPhoneModalOpen] = useState(false);
  const [hotkeysOpen, setHotkeysOpen] = useState(false);
  const [energyOpen, setEnergyOpen] = useState(false);
  /* Дата рождения: модалка ввода/изменения (формат YYYY-MM-DD). */
  const [birthOpen, setBirthOpen] = useState(false);
  const [birthValue, setBirthValue] = useState("");
  const [birthBusy, setBirthBusy] = useState(false);
  const [birthError, setBirthError] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  /* Управление памятью (категории кэша и очистка) — только в нативном приложении. */
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [storiesAudience, setStoriesAudience] = useState<string>(() => (user ? (db.getUser(user.id)?.profile_stories_audience ?? "all") : "all"));
  const [savedStoriesVisible, setSavedStoriesVisible] = useState<boolean>(() => (user ? Number(db.getUser(user.id)?.profile_saved_stories ?? 1) !== 0 : true));
  const [avatarsVisibility, setAvatarsVisibility] = useState<string>(() => (user ? (db.getUser(user.id)?.profile_avatars_visibility ?? "all") : "all"));
  const [pinnedChannelId, setPinnedChannelId] = useState<string | null>(() => (user ? (db.getUser(user.id)?.pinned_channel_id ?? null) : null));
  const [pinnedChannelVisibility, setPinnedChannelVisibility] = useState<string>(() => (user ? (db.getUser(user.id)?.pinned_channel_visibility ?? "all") : "all"));
  const [pinChannelOpen, setPinChannelOpen] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [myTracks, setMyTracks] = useState<net.MusicTrack[]>([]);
  const [pinBusy, setPinBusy] = useState(false);
  const pinFileRef = useRef<HTMLInputElement | null>(null);
  const nativeMemoryManager = isNativeCacheManagementAvailable();
  const prefs = settings.prefs;

  /* Размер шрифта: пока тянем ползунок — только локальный черновик и мгновенный
     предпросмотр через CSS-переменную; сохранение — один раз после остановки
     (иначе каждый тик ползунка писал SQL + слал settings.upsert по WS — лаги). */
  const [fontDraft, setFontDraft] = useState<number | null>(null);
  const fontTimerRef = useRef<number | null>(null);
  const fontDraftRef = useRef<number | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const flushFontDraft = useCallback((v: number) => {
    if (fontTimerRef.current) { window.clearTimeout(fontTimerRef.current); fontTimerRef.current = null; }
    fontDraftRef.current = null;
    setFontDraft(null);
    updateSettings({ ...settingsRef.current, prefs: { ...prefsRef.current, fontScale: v } });
  }, [updateSettings]);
  const onFontChange = (v: number) => {
    setFontDraft(v);
    fontDraftRef.current = v;
    /* Предпросмотр: эффективный масштаб = пользовательский × системный шрифт ОС */
    applyFontScale(v, getCurrentSystemFontScale());
    if (fontTimerRef.current) window.clearTimeout(fontTimerRef.current);
    fontTimerRef.current = window.setTimeout(() => flushFontDraft(v), 250);
  };
  useEffect(() => () => {
    if (fontTimerRef.current) {
      window.clearTimeout(fontTimerRef.current);
      fontTimerRef.current = null;
      const pending = fontDraftRef.current;
      fontDraftRef.current = null;
      if (pending != null) updateSettings({ ...settingsRef.current, prefs: { ...prefsRef.current, fontScale: pending } });
    }
  }, [updateSettings]);
  useEscapeClose(phoneModalOpen, () => setPhoneModalOpen(false));
  useEscapeClose(birthOpen, () => setBirthOpen(false));
  useEscapeClose(pinModalOpen, () => { if (!pinBusy) setPinModalOpen(false); });
  useEscapeClose(!!subView, () => { setSubView(null); setScheduledChatId(null); });
  useEscapeClose(pinChannelOpen, () => setPinChannelOpen(false));

  useEffect(() => {
    if (!user) return;
    const row = db.getUser(user.id);
    setStoriesAudience(row?.profile_stories_audience ?? "all");
    setSavedStoriesVisible(Number(row?.profile_saved_stories ?? 1) !== 0);
    setAvatarsVisibility(row?.profile_avatars_visibility ?? "all");
    setPinnedChannelId(row?.pinned_channel_id ?? null);
    setPinnedChannelVisibility(row?.pinned_channel_visibility ?? "all");
  }, [user, tick]);

  const myPublicChannels = useMemo(() => {
    if (!user) return [] as Array<{ id: string; title: string; avatar: string | null }>;
    const out: Array<{ id: string; title: string; avatar: string | null }> = [];
    for (const c of db.listChats(user.id)) {
      if (c.type !== "channel") continue;
      const meta = db.getChatMeta(c.id, user.id);
      if (meta?.privacy === "public" && meta.myRole === "owner") out.push({ id: c.id, title: meta.title || c.title, avatar: meta.avatar });
    }
    return out;
  }, [user, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeAvatarsVisibility = async (v: string) => {
    if (!user) return;
    setAvatarsVisibility(v);
    try { await saveProfile({ profileAvatarsVisibility: v }); } catch { /* saveProfile показывает ошибку */ }
    const row = db.getUser(user.id);
    if (row) setAvatarsVisibility(row.profile_avatars_visibility ?? "all");
  };
  const changePinnedChannelVisibility = async (v: string) => {
    if (!user) return;
    setPinnedChannelVisibility(v);
    try { await saveProfile({ pinnedChannelVisibility: v }); } catch { /* noop */ }
    const row = db.getUser(user.id);
    if (row) setPinnedChannelVisibility(row.pinned_channel_visibility ?? "all");
  };
  const selectPinnedChannel = async (id: string | null) => {
    if (!user) return;
    setPinChannelOpen(false);
    setPinnedChannelId(id);
    try { await saveProfile({ pinnedChannelId: id }); pushToast("success", id ? __t("Канал закреплён в профиле") : __t("Канал откреплён")); } catch { /* noop */ }
    const row = db.getUser(user.id);
    if (row) setPinnedChannelId(row.pinned_channel_id ?? null);
  };

  useEffect(() => {
    let alive = true;
    if (!user || !net.isServer()) { setMyTracks([]); return; }
    const load = () => {
      void net.apiUserMusic(user.id).then((list) => { if (alive) setMyTracks(list); }).catch(() => {});
    };
    load();
    window.addEventListener("maxandra:music-changed", load);
    return () => { alive = false; window.removeEventListener("maxandra:music-changed", load); };
  }, [user]);

  const changeStoriesAudience = async (v: string) => {
    if (!user) return;
    setStoriesAudience(v);
    try {
      await saveProfile({ profileStoriesAudience: v });
    } catch { /* saveProfile показывает ошибку */ }
    const row = db.getUser(user.id);
    if (row) setStoriesAudience(row.profile_stories_audience ?? "all");
  };

  const changeSavedStoriesVisible = async (v: boolean) => {
    if (!user) return;
    setSavedStoriesVisible(v);
    try {
      await saveProfile({ profileSavedStories: v ? 1 : 0 });
    } catch { /* saveProfile показывает ошибку */ }
    const row = db.getUser(user.id);
    if (row) setSavedStoriesVisible(Number(row.profile_saved_stories ?? 1) !== 0);
  };

  const toggleTrackPin = async (t: net.MusicTrack) => {
    if (pinBusy || !user) return;
    setPinBusy(true);
    try {
      await net.apiPinMusic(t.id);
      setMyTracks(await net.apiUserMusic(user.id));
      window.dispatchEvent(new Event("maxandra:music-changed"));
      if (t.pinned) pushToast("success", __t("Трек откреплён"));
      else pushToast("success", __t("Закреплённый трек обновлён"), t.title);
      setPinModalOpen(false);
    } catch (e) {
      pushToast("error", __t("Не удалось обновить закреплённый трек"), e instanceof Error ? e.message : undefined);
    } finally {
      setPinBusy(false);
    }
  };

  const uploadAndPinTrack = async (f: File | undefined) => {
    if (!f || pinBusy || !user) return;
    const okMime = f.type.startsWith("audio/") || /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba|webm)$/i.test(f.name || "");
    if (!okMime) { pushToast("error", __t("Можно выбрать только аудиофайл")); return; }
    if (f.size <= 0 || f.size > 20 * 1024 * 1024) { pushToast("error", __t("Аудиофайл до 20 МБ")); return; }
    setPinBusy(true);
    try {
      const dataUrl = await fileToDataURL(f);
      const fileId = await net.uploadFile(f.name || "track.mp3", f.type || "audio/mpeg", dataUrl);
      const title = (f.name || __t("Трек")).replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim().slice(0, 120) || __t("Трек");
      await net.apiAddMusic(fileId, title, "", { pin: true });
      setMyTracks(await net.apiUserMusic(user.id));
      window.dispatchEvent(new Event("maxandra:music-changed"));
      pushToast("success", __t("Трек загружен и закреплён"), title);
      setPinModalOpen(false);
    } catch (e) {
      pushToast("error", __t("Не удалось загрузить трек"), e instanceof Error ? e.message : undefined);
    } finally {
      setPinBusy(false);
      if (pinFileRef.current) pinFileRef.current.value = "";
    }
  };

  const userConsent = user ? db.getUser(user.id) : null;
  const myBirth = userConsent?.birth_date ?? null;
  const birthDisplayMode = userConsent?.birth_date_display ?? "full";
  const openBirthModal = () => {
    setBirthValue(myBirth ?? "");
    setBirthError(null);
    setBirthOpen(true);
  };
  const saveBirth = async () => {
    const v = birthValue.trim();
    if (v && !isValidBirthDate(v)) { setBirthError(__t("Укажите корректную дату рождения (не в будущем)")); return; }
    if (!user) return;
    setBirthBusy(true); setBirthError(null);
    try {
      await saveProfile({ birthDate: v || null });
      const saved = db.getUser(user.id)?.birth_date ?? null;
      if (saved !== (v || null)) { setBirthError(__t("Не удалось сохранить дату рождения")); return; }
      setBirthOpen(false);
    } catch (e) {
      setBirthError(e instanceof Error ? e.message : __t("Не удалось сохранить дату рождения"));
    } finally { setBirthBusy(false); }
  };
  const termsAccepted = userConsent?.terms_accepted === 1;
  const privacyAccepted = userConsent?.privacy_accepted === 1;
  const legalVersion = userConsent?.legal_version || "—";
  const legalAcceptedAt = userConsent?.legal_accepted_at ? new Date(userConsent.legal_accepted_at).toLocaleDateString(uiLocale()) : "—";

  const handleSupport = () => {
    setSupportOpen(true);
  };

  /* Экспорт своих данных (право доступа): скачивание JSON с сервера. */
  const handleExport = async () => {
    try {
      const token = net.getToken();
      const res = await fetch((net.getApiBase() || window.location.origin) + "/api/auth/export", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(__t("Ошибка сервера ({0})", { 0: res.status }));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `maxandra-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      /* Отзываем с задержкой: мгновенный revoke в Safari/Firefox обрывает скачивание. */
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      pushToast("success", __t("Экспорт данных сохранён"));
    } catch (e) {
      pushToast("error", __t("Не удалось экспортировать данные"), e instanceof Error ? e.message : undefined);
    }
  };

  /* Под-экраны раздела «Управление»: основной контейнер остаётся смонтированным (hidden), чтобы не терять scrollTop. */
  const backFromSub = () => { setSubView(null); setScheduledChatId(null); };

  return (
    <>
    <div className={`relative h-full overflow-y-auto scroll-slim${subView && user ? " hidden" : ""}`}>
      <div className="space-y-5 p-4 pt-2">
        <div className="glass-flat rounded-2xl px-3 py-2">
          <div className="font-display font-bold text-[24px] text-[var(--tx)]">{t("Настройки")}</div>
          <div className="text-[13px] text-[var(--tx-dim)] mt-0.5">{t("Оформление, чаты, уведомления, приватность, устройства")}</div>
        </div>

        <Section title={t("Оформление")}>
          <div className="px-4 py-4 border-b border-[var(--g-border)]">
            <div className="flex items-start gap-3.5">
              <span className="glass-flat rounded-xl p-2.5 text-[var(--acc)] shrink-0">
                <IconPalette size={19} />
              </span>
              <span className="min-w-0">
                <span className="block font-bold text-[14px] text-[var(--tx)]">{t("Тема")}</span>
                <span className="block text-[12px] text-[var(--tx-faint)] mt-0.5">{t("Цветовая схема и настроение стекла")}</span>
              </span>
            </div>
            <div className="theme-grid theme-grid--compact mt-3">
              {THEME_OPTIONS.map((t) => (
                <ThemePreview
                  key={t.id}
                  option={t}
                  compact
                  active={settings.theme === t.id}
                  onSelect={(id) => updateSettings({ ...settings, theme: id })}
                />
              ))}
            </div>
          </div>
          <SettingRow
            icon={<IconType size={19} />}
            title={t("Язык")}
            sub={t("Язык интерфейса")}
            last={false}
          >
            <div className="flex flex-wrap items-center gap-1.5 justify-end" role="group" aria-label={t("Язык")} data-language-switch>
              {(["ru", "en"] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  data-lang={l}
                  aria-pressed={prefs.language === l}
                  onClick={() => updateSettings({ ...settings, prefs: { ...prefs, language: l } })}
                  className={`liquid-segment relative overflow-hidden control-motion ${prefs.language === l ? "is-active with-morph" : "glass-soft"}`}
                >
                  {prefs.language === l && <MorphPill layoutId="morph-lang-pill" className="inset-0 morph-seg-pill" />}
                  <span className="relative z-10">{l === "ru" ? t("Русский") : "English"}</span>
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            icon={<IconGauge size={19} />}
            title={t("Уменьшить движение")}
            sub={t("Отключает анимации интерфейса и переходов")}
            last={false}
          >
            <Toggle checked={prefs.reducedMotion} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, reducedMotion: v } })} label={t("Уменьшить движение")} />
          </SettingRow>
          <SettingRow
            icon={<IconGlass size={19} />}
            title={t("Эффект стекла")}
            sub={t("Живое размытие панелей; на слабом устройстве заменяется плотным стеклом")}
            last={true}
          >
            <Toggle checked={settings.glass > 0} onChange={(v) => updateSettings({ ...settings, glass: v ? 100 : 0 })} label={t("Эффект стекла")} />
          </SettingRow>
        </Section>

        <Section title={t("Чаты")}>
          {/* Вертикальная строка: заголовок сверху, слайдер и превью ниже на всю ширину —
              в горизонтальной компоновке SettingRow на узкой панели текст налезал на слайдер */}
          <div className="px-4 py-3.5 border-b border-[var(--g-border)]">
            <div className="flex items-center gap-3.5">
              <span className="glass-flat rounded-xl p-2.5 text-[var(--acc)] shrink-0"><IconType size={19} /></span>
              <span className="font-bold text-[14px] text-[var(--tx)]">{t("Размер шрифта")}</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 min-w-0 mt-2.5">
              <span className="text-[12px] text-[var(--tx-faint)]">{t("Мелкий")}</span>
              <input type="range" min="0.8" max="1.4" step="0.05" aria-label={t("Размер шрифта")}
                value={fontDraft ?? prefs.fontScale ?? 1}
                onChange={(e) => onFontChange(parseFloat(e.target.value))}
                onPointerUp={(e) => { if (fontDraft !== null) flushFontDraft(parseFloat((e.target as HTMLInputElement).value)); }}
                onBlur={() => { if (fontDraft !== null) flushFontDraft(fontDraft); }}
                className="flex-1 min-w-[110px] accent-[var(--acc)]" />
              <span className="text-[12px] text-[var(--tx-faint)]">{t("Крупный")}</span>
            </div>
            {/* Живая превью-строка: масштаб виден сразу, без ухода в чат */}
            <p className="text-[var(--tx-dim)] leading-snug mt-2" style={{ fontSize: "calc(14.5px * var(--font-scale, 1))" }}>
              {t("Пример текста сообщения")}
            </p>
            <p className="text-[11.5px] text-[var(--tx-faint)] mt-1.5 leading-snug">
              {__t("Учитывается системный размер шрифта устройства — интерфейс подстраивается автоматически.")}
            </p>
          </div>
          <SettingRow
            icon={<IconBell size={19} />}
            title={t("Уведомления")}
            sub={t("Всплывающие push-уведомления о новых сообщениях")}
            last={false}
          >
            <Toggle checked={settings.notifications} onChange={(v) => updateSettings({ ...settings, notifications: v })} label={t("Уведомления")} />
          </SettingRow>
          <SettingRow
            icon={<IconVolume size={19} />}
            title={t("Звук уведомлений")}
            sub={t("Звуковой сигнал при входящем сообщении")}
            last={false}
          >
            <Toggle checked={settings.sound} onChange={(v) => updateSettings({ ...settings, sound: v })} label={t("Звук уведомлений")} />
          </SettingRow>
          <SettingRow
            icon={<IconMessageCircle size={19} />}
            title={t("Текст в уведомлениях")}
            sub={t("Показывать превью текста сообщения в push (иначе — «Новое сообщение»)")}
            last={false}
          >
            <Toggle checked={prefs.notifPreview} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, notifPreview: v } })} label={t("Текст в уведомлениях")} />
          </SettingRow>
          <SettingRow icon={<IconMessageCircle size={19} />} title={t("Сообщения")} sub={t("Новые сообщения, упоминания и ответы в чатах")} last={false}>
            <Toggle checked={prefs.notifyMessages !== false} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, notifyMessages: v } })} label={t("Сообщения")} />
          </SettingRow>
          <SettingRow icon={<IconSmile size={19} />} title={t("Реакции")} sub={t("Реакции на ваши сообщения")} last={false}>
            <Toggle checked={prefs.notifyReactions !== false} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, notifyReactions: v } })} label={t("Реакции")} />
          </SettingRow>
          <SettingRow icon={<IconPhone size={19} />} title={t("Звонки")} sub={t("Входящие звонки")} last={false}>
            <Toggle checked={prefs.notifyCalls !== false} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, notifyCalls: v } })} label={t("Звонки")} />
          </SettingRow>
          <SettingRow icon={<IconActivity size={19} />} title={t("Прямые эфиры")} sub={t("Начало эфиров в ваших чатах")} last={false}>
            <Toggle checked={prefs.notifyLive !== false} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, notifyLive: v } })} label={t("Прямые эфиры")} />
          </SettingRow>
          <SettingRow icon={<IconUserPlus size={19} />} title={t("Заявки в друзья")} sub={t("Новые заявки и принятые приглашения")} last={false}>
            <Toggle checked={prefs.notifyFriends !== false} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, notifyFriends: v } })} label={t("Заявки в друзья")} />
          </SettingRow>
          <SettingRow
            icon={<IconChecks size={19} />}
            title={t("Отчёты о прочтении")}
            sub={t("Сообщать собеседникам, когда вы прочитали их сообщения")}
            last={false}
          >
            <Toggle checked={prefs.readReceipts} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, readReceipts: v } })} label={t("Отчёты о прочтении")} />
          </SettingRow>
          <SettingRow
            icon={<IconRefreshCw size={19} />}
            title={t("Автообновление приложения")}
            sub={t("Проверять новые версии при входе и предлагать установку (только в приложении для компьютера/Android/iOS; веб-версия обновляется сама)")}
            last={false}
          >
            <Toggle checked={prefs.autoUpdate !== false} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, autoUpdate: v } })} label={t("Автообновление приложения")} />
          </SettingRow>
          <SettingRow
            icon={<IconSearch size={19} />}
            title={t("Проверить обновления")}
            sub={t("Найти новую версию приложения прямо сейчас")}
            last={false}
          >
            <GlassButton variant="soft" size="sm" onClick={() => window.dispatchEvent(new Event("maxandra:check-update"))}>{t("Проверить")}</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconEnter size={19} />}
            title={t("Enter — отправить сообщение")}
            sub={t("Если выключено, Enter будет начинать новую строку")}
            last={false}
          >
            <Toggle checked={prefs.enterSend} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, enterSend: v } })} label={t("Enter — отправить сообщение")} />
          </SettingRow>
          <SettingRow
            icon={<IconSmartphone size={19} />}
            title={t("Вибрация")}
            sub={t("Вибрация телефона при входящих сообщениях и звонках")}
            last={true}
          >
            <Toggle checked={prefs.vibration} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, vibration: v } })} label={t("Вибрация")} />
          </SettingRow>
        </Section>

        <LazySection title={t("Энергосбережение")} delay={110} estimate={160}>
          <SettingRow
            icon={<IconGauge size={19} />}
            title={__t("Энергосбережение")}
            sub={(() => {
              const e = normalizeEnergySaving(prefs.energySaving);
              const off = ENERGY_KEYS.filter((k) => !e[k]).length;
              return off ? __t("Отключено анимаций: {0} из {1}", { 0: off, 1: ENERGY_KEYS.length }) : __t("Все анимации включены ({0}) — настройте под устройство", { 0: ENERGY_KEYS.length });
            })()}
            last={true}
          >
            <GlassButton variant="soft" size="sm" onClick={() => setEnergyOpen(true)}>{__t("Настроить")}</GlassButton>
          </SettingRow>
        </LazySection>

        <Section title={t("Горячие клавиши")}>
          <SettingRow
            icon={<IconKeyboard size={19} />}
            title={t("Горячие клавиши")}
            sub={`Ctrl+K — ${t("поиск")}, Ctrl+/ — ${t("справка")}. ${prefs.hotkeysEnabled !== false ? t("Включены") : t("Выключены")}; ${t("комбинации можно изменить.")}`}
            last={true}
          >
            <Toggle checked={prefs.hotkeysEnabled !== false}
              onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, hotkeysEnabled: v } })}
              label={t("Горячие клавиши")} />
            <GlassButton variant="soft" size="sm" onClick={() => setHotkeysOpen(true)}>{t("Настроить")}</GlassButton>
          </SettingRow>
        </Section>

        <LazySection title={t("Управление")} delay={90} estimate={560}>
          {([
            { view: "stickers" as const, icon: <IconSticker size={19} />, title: t("Стикеры"), sub: t("Управление наборами стикеров") },
            { view: "secret" as const, icon: <IconShield size={19} />, title: t("Чаты с автоудалением"), sub: t("Сообщения удаляются автоматически (не E2E)") },
            { view: "folders" as const, icon: <IconFolder size={19} />, title: t("Папки чатов"), sub: t("Организация чатов по папкам") },
            { view: "scheduled" as const, icon: <IconClock size={19} />, title: t("Отложенные сообщения"), sub: t("Запланированные сообщения по чатам") },
            { view: "blocked" as const, icon: <IconBan size={19} />, title: t("Заблокированные пользователи"), sub: t("Список заблокированных аккаунтов") },
          ]).map((row, i, arr) => (
            <SettingRow key={row.view} icon={row.icon} title={row.title} sub={row.sub} last={i === arr.length - 1}>
              <GlassButton variant="soft" size="sm" onClick={() => setSubView(row.view)}>{t("Открыть")}</GlassButton>
            </SettingRow>
          ))}
        </LazySection>

        <LazySection title={t("Приватность и безопасность")} delay={170} estimate={900}>
          <SettingRow
            icon={<IconClock size={19} />}
            title={t("Скрывать «был(а) в сети»")}
            sub={prefs.hideLastSeen ? t("Собеседники видят «был(а) недавно» вместо точного времени") : t("Кто видит время вашего выхода из сети")}
            last={false}
          >
            <Toggle checked={prefs.hideLastSeen} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, hideLastSeen: v } })} label={t("Скрывать «был(а) в сети»")} />
          </SettingRow>
          <SettingRow
            icon={<IconTrash size={19} />}
            title={t("Удалить аккаунт")}
            sub={t("Необратимо удалить все данные")}
            last={false}
          >
            <GlassButton variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>{t("Удалить")}</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconLock size={19} />}
            title={t("Двухфакторная аутентификация (2FA)")}
            sub={t("Дополнительная защита входа одноразовым кодом")}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setTwoFactorOpen(true)}>{t("Настроить")}</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconPhone size={18} />}
            title={t("Номер телефона")}
            sub={user?.phone ? `${t("Указан:")} ${user.phone} · ${t("для поиска контактов")}` : t("Не указан — контакты смогут найти вас по номеру")}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => {
              setPhone(user?.phone ?? "");
              setPhoneError(null);
              setPhoneModalOpen(true);
            }}>
              {user?.phone ? __t("Изменить") : __t("Добавить")}
            </GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconCalendar size={19} />}
            title={__t("Дата рождения")}
            sub={myBirth ? __t("Указана: {0}", { 0: formatBirthDate(myBirth, "full") || myBirth }) : __t("Не указана — добавьте, чтобы показать в профиле")}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={openBirthModal}>
              {myBirth ? __t("Изменить") : __t("Указать")}
            </GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconEye size={19} />}
            title={__t("Отображение даты рождения")}
            sub={__t("Как дата рождения показывается в вашем профиле")}
            last={false}
          >
            <div className="flex flex-wrap items-center gap-1.5 justify-end">
              {BIRTH_DATE_DISPLAY_OPTIONS.map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={birthDisplayMode === v}
                  onClick={() => void saveProfile({ birthDateDisplay: v })}
                  className={`liquid-segment control-motion ${birthDisplayMode === v ? "is-active" : "glass-soft"}`}
                >
                  {__t(label)}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            icon={<IconProfile size={19} />}
            title={__t("Истории в профиле")}
            sub={__t("Кому видны истории в вашем профиле и сохранённые истории")}
            last={false}
          >
            <div className="flex flex-wrap items-center gap-1.5 justify-end">
              {([["all", __t("Все")], ["friends", __t("Друзья")], ["none", __t("Никто")]] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={storiesAudience === v}
                  onClick={() => void changeStoriesAudience(v)}
                  className={`liquid-segment control-motion ${storiesAudience === v ? "is-active" : "glass-soft"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            icon={<IconBookmark size={19} />}
            title={__t("Сохранённые истории в профиле")}
            sub={__t("Показывать другим людям сохранённые вами истории в разделе профиля")}
            last={false}
          >
            <div className="flex flex-wrap items-center gap-1.5 justify-end">
              <button
                type="button"
                aria-pressed={savedStoriesVisible}
                onClick={() => void changeSavedStoriesVisible(true)}
                className={`liquid-segment control-motion ${savedStoriesVisible ? "is-active" : "glass-soft"}`}
              >
                {__t("Показывать")}</button>
              <button
                type="button"
                aria-pressed={!savedStoriesVisible}
                onClick={() => void changeSavedStoriesVisible(false)}
                className={`liquid-segment control-motion ${!savedStoriesVisible ? "is-active" : "glass-soft"}`}
              >
                {__t("Скрывать")}</button>
            </div>
          </SettingRow>
          <SettingRow
            icon={<IconUsers size={19} />}
            title={__t("Аватарки в профиле")}
            sub={__t("Показывать другим все ваши прошлые аватарки или только основную")}
            last={false}
          >
            <div className="flex flex-wrap items-center gap-1.5 justify-end">
              {([["all", __t("Все аватарки")], ["main", __t("Только основная")]] as const).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={avatarsVisibility === v}
                  onClick={() => void changeAvatarsVisibility(v)}
                  className={`liquid-segment control-motion ${avatarsVisibility === v ? "is-active" : "glass-soft"}`}>
                  {label}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            icon={<IconMegaphone size={19} />}
            title={__t("Закреплённый канал")}
            sub={(() => {
              const id = pinnedChannelId ?? userConsent?.pinned_channel_id ?? null;
              if (!id) return __t("Не выбран — можно закрепить свой публичный канал");
              const ch = myPublicChannels.find((c) => c.id === id);
              return ch ? ch.title : __t("Канал закреплён");
            })()}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setPinChannelOpen(true)}>
              {pinnedChannelId ? __t("Изменить") : __t("Выбрать")}
            </GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconEye size={19} />}
            title={__t("Видимость закреплённого канала")}
            sub={__t("Кто увидит закреплённый канал в вашем профиле")}
            last={false}
          >
            <div className="flex flex-wrap items-center gap-1.5 justify-end">
              {([["all", __t("Все")], ["friends", __t("Друзья")], ["none", __t("Только я")]] as const).map(([v, label]) => (
                <button key={v} type="button" aria-pressed={pinnedChannelVisibility === v}
                  onClick={() => void changePinnedChannelVisibility(v)}
                  className={`liquid-segment control-motion ${pinnedChannelVisibility === v ? "is-active" : "glass-soft"}`}>
                  {label}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            icon={<IconMusic size={19} />}
            title={__t("Закреплённый трек")}
            sub={(() => {
              const pinned = myTracks.find((t) => t.pinned);
              return pinned ? (pinned.artist ? `${pinned.title} — ${pinned.artist}` : pinned.title) : __t("Не выбран");
            })()}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" aria-label={__t("Изменить закреплённый трек")} onClick={() => setPinModalOpen(true)}>
              {myTracks.some((t) => t.pinned) ? __t("Изменить") : __t("Выбрать")}
            </GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconFileText size={19} />}
            title={__t("Условия использования")}
            sub={termsAccepted ? __t("Принято {0} (v{1})", { 0: legalAcceptedAt, 1: legalVersion }) : __t("Не принято")}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setShowTerms(true)}>{__t("Открыть")}</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconShieldCheck size={19} />}
            title={__t("Политика конфиденциальности")}
            sub={privacyAccepted ? __t("Принято {0} (v{1})", { 0: legalAcceptedAt, 1: legalVersion }) : __t("Не принято")}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setShowPrivacy(true)}>{__t("Открыть")}</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconClock size={19} />}
            title={__t("Таймер автоудаления сообщений")}
            sub={__t("Применяется по умолчанию к новым чатам; в каждом чате можно изменить")}
            last={false}
          >
            <div className="flex items-center gap-1.5 flex-wrap justify-end">
              {([
                [0, __t("Выкл")],
                [86400, __t("24 ч")],
                [604800, __t("7 дн")],
                [2592000, __t("30 дн")],
              ] as const).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => updateSettings({ ...settings, prefs: { ...prefs, autoDeleteTimer: v } })}
                  className={`liquid-segment control-motion ${(prefs.autoDeleteTimer ?? 0) === v ? "is-active" : "glass-soft"}`}
                  aria-pressed={(prefs.autoDeleteTimer ?? 0) === v}
                >
                  {label}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            icon={<IconCookie size={19} />}
            title={__t("Настройки Cookies")}
            sub={__t("Управление согласием на cookies")}
            last={true}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setShowCookieSettings(true)}>{__t("Открыть")}</GlassButton>
          </SettingRow>
        </LazySection>

        <LazySection title={t("Устройства")} delay={250} estimate={170}>
          <SettingRow
            icon={<IconActivity size={19} />}
            title={__t("Активные сессии")}
            sub={__t("Управление входами в аккаунт")}
            last={true}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setSessionsOpen(true)}>
              <IconSmartphone size={16} /> {__t("Открыть")}</GlassButton>
          </SettingRow>
        </LazySection>

        <LazySection title={t("Данные и трафик")} delay={330} estimate={440}>
          {nativeApp && (
            <SettingRow
              icon={<IconDownload size={19} />}
              title={t("Куда сохранять файлы")}
              sub={t("Папка для скачанных файлов в приложении")}
              last={false}
            >
              <div className="flex flex-wrap items-center gap-1.5 justify-end" role="group" aria-label={t("Куда сохранять файлы")} data-download-location>
                {([["ask", __t("Спрашивать каждый раз")], ["downloads", __t("Загрузки")], ["documents", __t("Документы")]] as const).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={prefs.downloadLocation === v}
                    onClick={() => updateSettings({ ...settings, prefs: { ...prefs, downloadLocation: v } })}
                    className={`liquid-segment control-motion ${prefs.downloadLocation === v ? "is-active" : "glass-soft"}`}
                  >
                    {t(label)}
                  </button>
                ))}
              </div>
            </SettingRow>
          )}
          <SettingRow
            icon={<IconDownload size={19} />}
            title={t("Автоскачивание медиа")}
            sub={t("Когда автоматически скачивать фото, видео и файлы")}
            last={false}
          >
            <div className="flex flex-wrap items-center gap-2">
              {(["wifi", "mobile", "never"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={prefs.autoDownloadMedia === v}
                  onClick={() => updateSettings({ ...settings, prefs: { ...prefs, autoDownloadMedia: v } })}
                  className={`liquid-segment control-motion ${prefs.autoDownloadMedia === v ? "is-active" : "glass-soft"}`}
                >
                  {v === "wifi" ? "Wi-Fi" : v === "mobile" ? t("Всегда") : t("Никогда")}
                </button>
              ))}
            </div>
          </SettingRow>
          {nativeMemoryManager && (
            <SettingRow
              icon={<IconDatabase size={19} />}
              title={t("Управление памятью")}
              sub={t("Просмотр занятого места по категориям и выборочная очистка кэша.")}
              last={false}
            >
              <GlassButton variant="ghost" size="sm" onClick={() => setMemoryModalOpen(true)} aria-label={t("Открыть память устройства")}>
                {t("Очистить")}
              </GlassButton>
            </SettingRow>
          )}
          <SettingRow
            icon={<IconDownload size={19} />}
            title={t("Экспорт данных")}
            sub={t("Скачать копию своих данных (профиль, чаты, сообщения) в JSON")}
            last={true}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => void handleExport()}>
              {t("Скачать")}
            </GlassButton>
          </SettingRow>
        </LazySection>

        <LazySection title={t("Помощь и поддержка")} delay={410} estimate={220}>
          <SettingRow
            icon={<IconMessageCircle size={19} />}
            title={t("Написать в поддержку")}
            sub={t("Создать чат с администрацией")}
            last={true}
          >
            <GlassButton variant="ghost" size="sm" onClick={handleSupport}>
              <IconMessageCircle size={16} /> {t("Открыть чат")}
            </GlassButton>
          </SettingRow>
        </LazySection>
        <LegalDocumentModal title={__t("Условия использования")} content={termsOfServiceText()} onClose={() => setShowTerms(false)} open={showTerms} />
        <LegalDocumentModal title={__t("Политика конфиденциальности")} content={privacyPolicyText()} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
        <CookieSettingsModal open={showCookieSettings} onClose={() => setShowCookieSettings(false)} />
        {supportOpen && <SupportChat onClose={() => setSupportOpen(false)} />}
        <SessionsModal open={sessionsOpen} cloud={cloud} onClose={() => setSessionsOpen(false)} />
        <TwoFactorModal open={twoFactorOpen} onClose={() => setTwoFactorOpen(false)} />
        <HotkeysSettingsModal open={hotkeysOpen} onClose={() => setHotkeysOpen(false)} />
        <DeleteAccountModal open={deleteOpen} onClose={() => setDeleteOpen(false)} />
        {energyOpen && (
          <EnergySavingModal
            initial={prefs.energySaving}
            onClose={() => setEnergyOpen(false)}
            onSave={(next) => {
              updateSettings({ ...settings, prefs: { ...prefs, energySaving: next } });
              setEnergyOpen(false);
            }}
          />
        )}
        {/* Номер телефона: простая установка без SMS (только для поиска контактов) */}
        {phoneModalOpen && (
          <ModalPortal>
          <div
            className="screen-fade fixed inset-0 z-[80] flex items-center justify-center p-6"
            style={MODAL_BACKDROP} onClick={() => setPhoneModalOpen(false)}>
            <div
              role="dialog" aria-modal="true"
              className="glass-panel rounded-[var(--radius-panel)] p-6 w-full max-w-[400px]" onClick={(e) => e.stopPropagation()}>
              <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">{__t("Номер телефона")}</div>
              <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                {__t("Номер сохраняется на аккаунте и используется только для того, чтобы вас могли найти в поиске контактов. Подтверждение по SMS не требуется и вход по телефону не даёт.")}</p>
              <input className="field mb-3" placeholder="+7 900 123-45-67" value={phone}
                onChange={(e) => { setPhone(formatPhoneInput(e.target.value)); setPhoneError(null); }}
                autoComplete="tel" autoFocus maxLength={24} />
              {(() => {
                const parsed = phone.trim() ? parsePhoneNumber(phone) : null;
                return parsed?.countryName && parsed.valid ? (
                  <div className="text-[11.5px] text-[var(--tx-faint)] mb-2 -mt-1">{parsed.countryName} · {parsed.formatted}</div>
                ) : null;
              })()}
              {phoneError && (
                <div className="rounded-xl px-3.5 py-2.5 mt-3 mb-3 text-[13px] font-semibold notice-error">
                  {phoneError}
                </div>
              )}
              <div className="flex gap-2">
                <GlassButton variant="soft" className="flex-1" onClick={() => setPhoneModalOpen(false)}>{__t("Отмена")}</GlassButton>
                {user?.phone && (
                  <GlassButton variant="danger" size="sm" onClick={async () => {
                    setPhoneBusy(true); setPhoneError(null);
                    try { await setPhoneNumber(""); setPhoneModalOpen(false); }
                    catch (e) { setPhoneError(e instanceof Error ? e.message : __t("Ошибка")); }
                    finally { setPhoneBusy(false); }
                  }} disabled={phoneBusy}>
                    {__t("Удалить")}</GlassButton>
                )}
                <GlassButton variant="primary" className="flex-1" onClick={async () => {
                  if (!/^\+\d{7,15}$/.test(normalizePhoneNumber(phone)) || !parsePhoneNumber(phone)?.valid) { setPhoneError(__t("Введите корректный номер с кодом страны")); return; }
                  setPhoneBusy(true); setPhoneError(null);
                  try {
                    await setPhoneNumber(normalizePhoneNumber(phone));
                    setPhoneModalOpen(false);
                  } catch (e) { setPhoneError(e instanceof Error ? e.message : __t("Ошибка сохранения")); }
                  finally { setPhoneBusy(false); }
                }} disabled={phoneBusy}>
                  {phoneBusy ? <Spinner size={16} /> : __t("Сохранить")}
                </GlassButton>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}
        {/* Дата рождения: ввод и сохранение в профиль */}
        {birthOpen && (
          <ModalPortal>
          <div
            className="screen-fade fixed inset-0 z-[80] flex items-center justify-center p-6"
            style={MODAL_BACKDROP} onClick={() => setBirthOpen(false)}>
            <div
              role="dialog" aria-modal="true" aria-label={__t("Дата рождения")}
              className="glass-panel rounded-[var(--radius-panel)] p-6 w-full max-w-[400px]" onClick={(e) => e.stopPropagation()}>
              <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">{__t("Дата рождения")}</div>
              <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                {__t("Укажите дату рождения — она будет показываться в вашем профиле в выбранном ниже формате.")}</p>
              <input
                className="field mb-3"
                type="date"
                min="1900-01-01"
                max={new Date().toISOString().slice(0, 10)}
                value={birthValue}
                onChange={(e) => { setBirthValue(e.target.value); setBirthError(null); }}
                aria-label={__t("Дата рождения")}
                autoFocus
              />
              {birthError && (
                <div className="rounded-xl px-3.5 py-2.5 mt-1 mb-3 text-[13px] font-semibold notice-error">
                  {birthError}
                </div>
              )}
              <div className="flex gap-2">
                <GlassButton variant="soft" className="flex-1" onClick={() => setBirthOpen(false)}>{__t("Отмена")}</GlassButton>
                {myBirth && (
                  <GlassButton variant="danger" size="sm" onClick={() => { setBirthValue(""); setBirthError(null); }} disabled={birthBusy}>
                    {__t("Очистить")}</GlassButton>
                )}
                <GlassButton variant="primary" className="flex-1" onClick={() => void saveBirth()} disabled={birthBusy}>
                  {birthBusy ? <Spinner size={16} /> : __t("Сохранить")}
                </GlassButton>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}
      </div>
    </div>
    {subView && user && (
      <div key={subView} className="relative h-full flex flex-col overflow-hidden screen-swap">
        <span className="screen-veil" aria-hidden="true" />
        {subView === "stickers" && <StickersScreen onClose={backFromSub} />}
        {subView === "secret" && <SecretChatsScreen onClose={backFromSub} userId={user.id} />}
        {subView === "folders" && <ChatFoldersScreen onClose={backFromSub} userId={user.id} />}
        {subView === "blocked" && <BlockedUsersScreen onClose={backFromSub} userId={user.id} />}
        {subView === "scheduled" && (
          scheduledChatId ? (
            <ScheduledScreen chatId={scheduledChatId} onClose={() => setScheduledChatId(null)} userId={user.id} />
          ) : (
            <div className="flex-1 flex flex-col min-h-0">
              <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
                <button onClick={backFromSub} className="glass p-2 rounded-lg cursor-pointer" aria-label={__t("Назад в настройки")}>
                  <IconBack size={20} />
                </button>
                <div className="font-medium text-[var(--tx)]">{__t("Отложенные сообщения")}</div>
              </header>
              <div className="flex-1 overflow-y-auto scroll-slim p-4 space-y-2">
                <div className="text-[12.5px] text-[var(--tx-faint)] px-1 pb-1">{__t("Выберите чат, чтобы посмотреть запланированные сообщения:")}</div>
                {db.listChats(user.id).map((c) => (
                  <button key={c.id} onClick={() => setScheduledChatId(c.id)}
                    className="w-full text-left glass rounded-2xl px-4 py-3 cursor-pointer hover:bg-[var(--g-hover)] control-motion">
                    <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{c.title}</span>
                    <span className="block text-[12px] text-[var(--tx-faint)] mt-0.5">{c.type === "channel" ? __t("Канал") : c.type === "group" ? __t("Группа") : __t("Личный чат")}</span>
                  </button>
                ))}
                {chatId && !db.listChats(user.id).some((c) => c.id === chatId) && (
                  <button onClick={() => setScheduledChatId(chatId)}
                    className="w-full text-left glass rounded-2xl px-4 py-3 cursor-pointer">
                    <span className="block font-bold text-[14px] text-[var(--tx)]">{__t("Текущий открытый чат")}</span>
                  </button>
                )}
              </div>
            </div>
          )
        )}
      </div>
    )}
    <MemoryStorageModal open={memoryModalOpen} onClose={() => setMemoryModalOpen(false)} />
    {pinModalOpen && user && (
      <ModalPortal>
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4" style={MODAL_BACKDROP} onClick={() => { if (!pinBusy) setPinModalOpen(false); }}>
          <div
            role="dialog" aria-modal="true" aria-label={__t("Закреплённый трек")}
            className="glass-panel rounded-[24px] w-full max-w-[420px] max-h-[85dvh] flex flex-col p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="font-display font-bold text-[17px] text-[var(--tx)]">{__t("Закреплённый трек")}</div>
              <button type="button" onClick={() => setPinModalOpen(false)} aria-label={__t("Закрыть выбор закреплённого трека")} className="p-2 rounded-lg text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer">
                <IconClose size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto scroll-slim max-h-[45dvh] space-y-1.5">
              {myTracks.length === 0 ? (
                <div className="text-[13px] text-[var(--tx-faint)] py-6 text-center">{__t("У вас пока нет добавленных треков")}</div>
              ) : myTracks.map((t) => (
                <div key={t.id} className="glass-flat rounded-xl px-3 py-2.5 flex items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold text-[13.5px] text-[var(--tx)] truncate">{t.title}</span>
                    {t.artist && <span className="block text-[11.5px] text-[var(--tx-faint)] truncate">{t.artist}</span>}
                  </span>
                  {t.pinned ? (
                    <GlassButton variant="soft" size="sm" disabled={pinBusy} aria-label={__t("Открепить трек: ") + t.title} onClick={() => void toggleTrackPin(t)}>{__t("Открепить")}</GlassButton>
                  ) : (
                    <GlassButton variant="ghost" size="sm" disabled={pinBusy} aria-label={__t("Выбрать закреплённым: ") + t.title} onClick={() => void toggleTrackPin(t)}>{__t("Закрепить")}</GlassButton>
                  )}
                </div>
              ))}
            </div>
            <input
              ref={pinFileRef}
              type="file"
              accept="audio/*"
              aria-label={__t("Аудиофайл для закрепления")}
              className="hidden"
              onChange={(e) => void uploadAndPinTrack(e.target.files?.[0])}
            />
            <GlassButton variant="primary" className="w-full mt-3" disabled={pinBusy} onClick={() => pinFileRef.current?.click()}>
              {pinBusy ? <Spinner size={16} /> : __t("Загрузить с устройства и закрепить")}
            </GlassButton>
          </div>
        </div>
      </ModalPortal>
    )}
    {pinChannelOpen && (
      <ModalShell onClose={() => setPinChannelOpen(false)} width={420}>
        <div className="font-display font-bold text-[16px] text-[var(--tx)] mb-1 flex items-center gap-2"><IconMegaphone size={18} /> {__t("Закреплённый канал")}</div>
        <p className="text-[12.5px] text-[var(--tx-dim)] mb-3 leading-relaxed">
          {__t("Закрепить можно только свой публичный канал. Он появится в вашем профиле отдельной карточкой.")}
        </p>
        {myPublicChannels.length === 0 ? (
          <p className="text-[13px] text-[var(--tx-faint)] py-4 text-center">{__t("У вас пока нет публичных каналов, где вы владелец.")}</p>
        ) : (
          <div className="space-y-1.5 max-h-[50dvh] overflow-y-auto scroll-slim">
            {myPublicChannels.map((c) => (
              <button key={c.id} type="button" onClick={() => void selectPinnedChannel(c.id)}
                className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left control-motion cursor-pointer ${pinnedChannelId === c.id ? "glass-soft !border-[var(--acc)]" : "glass-soft hover:border-[var(--g-border-hi)]"}`}>
                <Avatar name={c.title} avatar={c.avatar} size={36} />
                <span className="flex-1 min-w-0 font-bold text-[13.5px] text-[var(--tx)] truncate">{c.title}</span>
                {pinnedChannelId === c.id && <IconCheck size={16} className="text-[var(--acc)] shrink-0" />}
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-2 mt-4">
          {pinnedChannelId && (
            <GlassButton variant="soft" className="flex-1" onClick={() => void selectPinnedChannel(null)}>{__t("Открепить")}</GlassButton>
          )}
          <GlassButton variant="ghost" className="flex-1" onClick={() => setPinChannelOpen(false)}>{__t("Закрыть")}</GlassButton>
        </div>
      </ModalShell>
    )}
    </>
  );
}

export default function SettingsScreen() {
  return (
    <ErrorBoundary name="SettingsScreen" fallback={
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="glass-deep rounded-[var(--radius-panel)] p-8 max-w-[400px] text-center">
          <div className="font-display font-bold text-[20px] text-[var(--tx)]">{__t("Ошибка в настройках")}</div>
          <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">
            {__t("Не удалось загрузить настройки. Попробуйте перезагрузить приложение.")}</p>
          <GlassButton variant="primary" className="mt-5" onClick={() => window.location.reload()}>
            {__t("Перезагрузить")}</GlassButton>
        </div>
      </div>
    }>
      <SettingsScreenInner />
    </ErrorBoundary>
  );
}
