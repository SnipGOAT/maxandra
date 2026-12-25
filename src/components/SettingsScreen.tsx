import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode-generator";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { formatDayLabel, formatTime, fileToDataURL } from "../lib/utils";
import { BIRTH_DATE_DISPLAY_OPTIONS, formatBirthDate, isValidBirthDate } from "../lib/birthDate";
import { isNativeCacheManagementAvailable } from "../lib/nativeCache";
import { ENERGY_KEYS, normalizeEnergySaving } from "../lib/energySaving";
import MemoryStorageModal from "./MemoryStorageModal";
import EnergySavingModal from "./EnergySavingModal";
import { ModalShell } from "./ChatParts";
import SupportChat from "./SupportChat";
import { LegalDocumentModal, CookieSettingsModal, TERMS_OF_SERVICE, PRIVACY_POLICY } from "./LegalDocuments";
import { GlassButton, IconBell, IconCheck, IconClose, IconEdit, IconGlass, IconMoon, IconVolume, Spinner, Toggle, IconFileText, IconTrash, IconGear, IconMegaphone, ErrorBoundary, IconPhone, IconShield, IconSticker, IconFolder, IconBan, IconClock, IconBack, MODAL_BACKDROP, ModalPortal } from "./ui";
import { ThemePreview, THEME_OPTIONS } from "./ThemePreview";
import { HotkeysSettingsModal } from "./HotkeysModal";
import StickersScreen from "./StickersScreen";
import SecretChatsScreen from "./SecretChatsScreen";
import ChatFoldersScreen from "./ChatFoldersScreen";
import BlockedUsersScreen from "./BlockedUsersScreen";
import ScheduledScreen from "./ScheduledScreen";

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
      } catch { pushToast("error", "Не удалось загрузить сессии"); }
      finally { setLoading(false); }
    })();
  }, [open, cloud]);
  if (!open) return null;
  const revoke = async (id: string) => {
    try {
      const ok = await net.apiRevokeSession(id);
      if (!ok) { pushToast("error", "Сессию не удалось отозвать (сервер отклонил)"); return; }
      pushToast("success", "Сессия отозвана");
      setSessions((s) => s.filter((x) => x.id !== id));
    } catch { pushToast("error", "Не удалось отозвать"); }
  };
  const revokeAll = async () => {
    try {
      const ok = await net.apiRevokeOthers();
      if (!ok) { pushToast("error", "Не удалось отозвать все сессии"); return; }
      pushToast("success", "Все сессии отозваны");
      setSessions([]);
    } catch { pushToast("error", "Не удалось отозвать все"); }
  };
  return (
    <ModalShell onClose={onClose} width={480}>
      {loading ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : (
        <div className="space-y-2 p-2">
          {sessions.map((s) => (
            <div key={s.id} className="flex items-center justify-between glass-flat rounded-xl p-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="glass-flat rounded-xl p-2 text-[var(--acc)] shrink-0"><IconFileText size={18} /></div>
                <div className="min-w-0">
                  <div className="font-bold text-[14px] text-[var(--tx)] truncate">
                    {s.device || "Неизвестное устройство"}
                    {s.current && <span className="ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-bold align-middle" style={{ background: "var(--acc)", color: "var(--acc-ink)" }}>текущая</span>}
                  </div>
                  <div className="text-[12px] text-[var(--tx-faint)] truncate">
                    {s.app ? `${s.app} · ` : ""}{new Date(s.created_at).toLocaleString("ru-RU")}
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
        setError("Не удалось проверить статус 2FA — проверьте соединение");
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
      setError(e instanceof Error ? e.message : "Не удалось подготовить 2FA");
    } finally {
      setBusy(false);
    }
  };

  const confirmEnable = async () => {
    if (!secret) return;
    if (!enablePassword) { setError("Введите пароль аккаунта"); return; }
    if (!/^\d{6}$/.test(code)) { setError("Введите 6-значный код из приложения"); return; }
    setBusy(true);
    setError(null);
    try {
      await net.authTOTPEnable(secret, code, enablePassword);
      setEnabled(true);
      setSecret(null);
      setCode("");
      setEnablePassword("");
      pushToast("success", "Двухфакторная аутентификация включена");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Неверный код или пароль");
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    if (!disablePassword) { setError("Введите пароль для отключения 2FA"); return; }
    setBusy(true);
    setError(null);
    try {
      await net.authTOTPDisable(disablePassword);
      setEnabled(false);
      setConfirmingDisable(false);
      setDisablePassword("");
      pushToast("success", "Двухфакторная аутентификация выключена");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось выключить 2FA");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} width={440}>
      <div className="p-5">
        <div className="font-display font-bold text-[18px] text-[var(--tx)] mb-1">Двухфакторная аутентификация</div>
        <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mb-4">
          После входа приложение будет запрашивать одноразовый код из приложения-аутентификатора (Google Authenticator, Authy и др.).
        </p>

        {enabled === null ? (
          <div className="flex h-24 items-center justify-center"><Spinner /></div>
        ) : enabled ? (
          <>
            <div className="glass-soft rounded-2xl p-3.5 mb-4 flex items-start gap-3">
              <span className="text-[var(--acc)] mt-0.5"><IconCheck size={19} sw={2.5} /></span>
              <span className="text-[13px] text-[var(--tx)] leading-relaxed">
                <b>2FA включена.</b> При следующем входе потребуется код из приложения-аутентификатора.
              </span>
            </div>
            {confirmingDisable ? (
              <>
                <input className="field mb-3" type="password" placeholder="Пароль для отключения 2FA" value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !busy && disablePassword) void disable(); }}
                  autoComplete="current-password" autoFocus />
                {error && (
                  <div className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold notice-error">
                    {error}
                  </div>
                )}
                <div className="flex gap-2">
                  <GlassButton variant="soft" className="flex-1" onClick={() => { setConfirmingDisable(false); setDisablePassword(""); setError(null); }} disabled={busy}>Отмена</GlassButton>
                  <GlassButton variant="danger" className="flex-1" onClick={() => void disable()} disabled={busy || !disablePassword}>
                    {busy ? <Spinner size={16} /> : "Выключить 2FA"}
                  </GlassButton>
                </div>
              </>
            ) : (
              <GlassButton variant="danger" className="w-full" onClick={() => setConfirmingDisable(true)}>
                Выключить двухфакторную аутентификацию
              </GlassButton>
            )}
          </>
        ) : secret ? (
          <>
            <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mb-3">
              Отсканируйте QR-код приложением-аутентификатором (Google Authenticator, Authy и др.) — или введите секрет вручную, затем укажите 6-значный код:
            </p>
            {qrSvg && (
              <div className="flex justify-center mb-3">
                <div className="bg-white rounded-2xl p-3 [&>svg]:w-[176px] [&>svg]:h-[176px] [&>svg]:block" dangerouslySetInnerHTML={{ __html: qrSvg }} aria-label="QR-код для 2FA" />
              </div>
            )}
            <div className="glass-soft rounded-2xl p-3.5 mb-3 text-center">
              <span className="font-mono font-bold text-[15px]r text-[var(--tx)] break-all">{secret}</span>
            </div>
            <input className="field mb-3" type="password" placeholder="Пароль аккаунта" value={enablePassword}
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
              <GlassButton variant="soft" className="flex-1" onClick={() => { setSecret(null); setQrUrl(null); setCode(""); setError(null); }}>Отмена</GlassButton>
              <GlassButton variant="primary" className="flex-1" onClick={() => void confirmEnable()} disabled={busy || code.length !== 6}>
                {busy ? <Spinner size={16} /> : "Включить 2FA"}
              </GlassButton>
            </div>
          </>
        ) : (
          <>
            <div className="glass-soft rounded-2xl p-3.5 mb-4 flex items-start gap-3">
              <span className="text-[var(--tx-dim)] mt-0.5"><IconShield size={19} /></span>
              <span className="text-[13px] text-[var(--tx-dim)] leading-relaxed">
                <b className="text-[var(--tx)]">2FA выключена.</b> Включение добавит второй уровень защиты входа по одноразовому коду.
              </span>
            </div>
            {error && (
              <div className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold notice-error">
                {error}
              </div>
            )}
            <GlassButton variant="primary" className="w-full" onClick={() => void startSetup()} disabled={busy}>
              {busy ? <Spinner size={16} /> : "Включить двухфакторную аутентификацию"}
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
    if (!password) { setError("Введите пароль для подтверждения"); return; }
    setBusy(true);
    setError(null);
    try {
      await net.apiDeleteAccount(password);
      pushToast("info", "Аккаунт удалён");
      logout();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось удалить аккаунт");
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} width={440}>
      <div className="p-5">
        <div className="font-display font-bold text-[18px] text-[var(--danger)] mb-1">Удалить аккаунт?</div>
        <p className="text-[13px] text-[var(--tx-dim)] leading-relaxed mb-4">
          Действие <b className="text-[var(--tx)]">необратимо</b>: аккаунт, все сообщения, медиа и настройки будут удалены без возможности восстановления. Введите пароль, чтобы подтвердить.
        </p>
        <input className="field mb-3" type="password" placeholder="Пароль аккаунта" value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !busy) void confirm(); }}
          autoComplete="current-password" autoFocus />
        {error && (
          <div className="rounded-xl px-3.5 py-2.5 mb-3 text-[13px] font-semibold notice-error">
            {error}
          </div>
        )}
        <div className="flex gap-2">
          <GlassButton variant="soft" className="flex-1" onClick={onClose} disabled={busy}>Отмена</GlassButton>
          <GlassButton variant="danger" className="flex-1" onClick={() => void confirm()} disabled={busy || !password}>
            {busy ? <Spinner size={16} /> : "Удалить навсегда"}
          </GlassButton>
        </div>
      </div>
    </ModalShell>
  );
}

type SettingsSubView = "stickers" | "secret" | "folders" | "blocked" | "scheduled" | null;

function SettingsScreenInner() {
  const { settings, updateSettings, cloud, user, isAdmin, pushToast, setPhoneNumber, saveProfile, chatId, tick } = useApp();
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
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const flushFontDraft = useCallback((v: number) => {
    if (fontTimerRef.current) { window.clearTimeout(fontTimerRef.current); fontTimerRef.current = null; }
    setFontDraft(null);
    updateSettings({ ...settingsRef.current, prefs: { ...prefsRef.current, fontScale: v } });
  }, [updateSettings]);
  const onFontChange = (v: number) => {
    setFontDraft(v);
    /* Предпросмотр: переменная живёт на .app-root (там её CSS-дефолт), не на html */
    ((document.querySelector(".app-root") as HTMLElement | null) ?? document.documentElement).style.setProperty("--font-scale", String(v));
    if (fontTimerRef.current) window.clearTimeout(fontTimerRef.current);
    fontTimerRef.current = window.setTimeout(() => flushFontDraft(v), 250);
  };
  useEffect(() => () => {
    if (fontTimerRef.current) window.clearTimeout(fontTimerRef.current);
  }, []);
  useEffect(() => {
    if (!phoneModalOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setPhoneModalOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phoneModalOpen]);
  useEffect(() => {
    if (!birthOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setBirthOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [birthOpen]);

  useEffect(() => {
    if (!pinModalOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !pinBusy) setPinModalOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pinModalOpen, pinBusy]);

  useEffect(() => {
    if (!user) return;
    const row = db.getUser(user.id);
    setStoriesAudience(row?.profile_stories_audience ?? "all");
    setSavedStoriesVisible(Number(row?.profile_saved_stories ?? 1) !== 0);
  }, [user, tick]);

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
      if (t.pinned) pushToast("success", "Трек откреплён");
      else pushToast("success", "Закреплённый трек обновлён", t.title);
      setPinModalOpen(false);
    } catch (e) {
      pushToast("error", "Не удалось обновить закреплённый трек", e instanceof Error ? e.message : undefined);
    } finally {
      setPinBusy(false);
    }
  };

  const uploadAndPinTrack = async (f: File | undefined) => {
    if (!f || pinBusy || !user) return;
    const okMime = f.type.startsWith("audio/") || /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba|webm)$/i.test(f.name || "");
    if (!okMime) { pushToast("error", "Можно выбрать только аудиофайл"); return; }
    if (f.size <= 0 || f.size > 20 * 1024 * 1024) { pushToast("error", "Аудиофайл до 20 МБ"); return; }
    setPinBusy(true);
    try {
      const dataUrl = await fileToDataURL(f);
      const fileId = await net.uploadFile(f.name || "track.mp3", f.type || "audio/mpeg", dataUrl);
      const title = (f.name || "Трек").replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim().slice(0, 120) || "Трек";
      await net.apiAddMusic(fileId, title, "", { pin: true });
      setMyTracks(await net.apiUserMusic(user.id));
      window.dispatchEvent(new Event("maxandra:music-changed"));
      pushToast("success", "Трек загружен и закреплён", title);
      setPinModalOpen(false);
    } catch (e) {
      pushToast("error", "Не удалось загрузить трек", e instanceof Error ? e.message : undefined);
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
    if (v && !isValidBirthDate(v)) { setBirthError("Укажите корректную дату рождения (не в будущем)"); return; }
    if (!user) return;
    setBirthBusy(true); setBirthError(null);
    try {
      await saveProfile({ birthDate: v || null });
      const saved = db.getUser(user.id)?.birth_date ?? null;
      if (saved !== (v || null)) { setBirthError("Не удалось сохранить дату рождения"); return; }
      setBirthOpen(false);
    } catch (e) {
      setBirthError(e instanceof Error ? e.message : "Не удалось сохранить дату рождения");
    } finally { setBirthBusy(false); }
  };
  const termsAccepted = userConsent?.terms_accepted === 1;
  const privacyAccepted = userConsent?.privacy_accepted === 1;
  const legalVersion = userConsent?.legal_version || "—";
  const legalAcceptedAt = userConsent?.legal_accepted_at ? new Date(userConsent.legal_accepted_at).toLocaleDateString("ru-RU") : "—";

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
      if (!res.ok) throw new Error(`Ошибка сервера (${res.status})`);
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
      pushToast("success", "Экспорт данных сохранён");
    } catch (e) {
      pushToast("error", "Не удалось экспортировать данные", e instanceof Error ? e.message : undefined);
    }
  };

  /* Под-экраны раздела «Управление»: основной контейнер остаётся смонтированным (hidden), чтобы не терять scrollTop. */
  const backFromSub = () => { setSubView(null); setScheduledChatId(null); };

  return (
    <>
    <div className={`relative h-full overflow-y-auto scroll-slim${subView && user ? " hidden" : ""}`}>
      <div className="space-y-5 p-4 pt-2">
        <div className="glass-flat rounded-2xl px-3 py-2">
          <div className="font-display font-bold text-[24px] text-[var(--tx)]">Настройки</div>
          <div className="text-[13px] text-[var(--tx-dim)] mt-0.5">Оформление, чаты, уведомления, приватность, устройства</div>
        </div>

        <Section title="Оформление">
          <div className="px-4 py-4 border-b border-[var(--g-border)]">
            <div className="flex items-start gap-3.5">
              <span className="glass-flat rounded-xl p-2.5 text-[var(--acc)] shrink-0">
                <svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>
              </span>
              <span className="min-w-0">
                <span className="block font-bold text-[14px] text-[var(--tx)]">Тема</span>
                <span className="block text-[12px] text-[var(--tx-faint)] mt-0.5">Цветовая схема и настроение стекла</span>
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
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2.25a10 10 0 1 0 10 10 10 10 0 0 0-10-10z" /></svg>}
            title="Эффект стекла"
            sub="Живое размытие панелей; на слабом устройстве заменяется плотным стеклом"
            last={true}
          >
            <Toggle checked={settings.glass > 0} onChange={(v) => updateSettings({ ...settings, glass: v ? 100 : 0 })} label="Эффект стекла" />
          </SettingRow>
        </Section>

        <Section title="Чаты">
          {/* Вертикальная строка: заголовок сверху, слайдер и превью ниже на всю ширину —
              в горизонтальной компоновке SettingRow на узкой панели текст налезал на слайдер */}
          <div className="px-4 py-3.5 border-b border-[var(--g-border)]">
            <div className="flex items-center gap-3.5">
              <span className="glass-flat rounded-xl p-2.5 text-[var(--acc)] shrink-0"><svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 18 9 6h1l5 12M6 14h7M15 18l3.5-8h1L23 18M16.5 15.5h5" /></svg></span>
              <span className="font-bold text-[14px] text-[var(--tx)]">Размер шрифта</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 min-w-0 mt-2.5">
              <span className="text-[12px] text-[var(--tx-faint)]">Мелкий</span>
              <input type="range" min="0.8" max="1.4" step="0.05" aria-label="Размер шрифта"
                value={fontDraft ?? prefs.fontScale ?? 1}
                onChange={(e) => onFontChange(parseFloat(e.target.value))}
                onPointerUp={(e) => { if (fontDraft !== null) flushFontDraft(parseFloat((e.target as HTMLInputElement).value)); }}
                onBlur={() => { if (fontDraft !== null) flushFontDraft(fontDraft); }}
                className="flex-1 min-w-[110px] accent-[var(--acc)]" />
              <span className="text-[12px] text-[var(--tx-faint)]">Крупный</span>
            </div>
            {/* Живая превью-строка: масштаб виден сразу, без ухода в чат */}
            <p className="text-[var(--tx-dim)] leading-snug mt-2" style={{ fontSize: "calc(14.5px * var(--font-scale, 1))" }}>
              Пример текста сообщения
            </p>
          </div>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" /></svg>}
            title="Уведомления"
            sub="Всплывающие push-уведомления о новых сообщениях"
            last={false}
          >
            <Toggle checked={settings.notifications} onChange={(v) => updateSettings({ ...settings, notifications: v })} label="Уведомления" />
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M11 5 6 9H3v6h3l5 4V5z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></svg>}
            title="Звук уведомлений"
            sub="Звуковой сигнал при входящем сообщении"
            last={false}
          >
            <Toggle checked={settings.sound} onChange={(v) => updateSettings({ ...settings, sound: v })} label="Звук уведомлений" />
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" /></svg>}
            title="Текст в уведомлениях"
            sub="Показывать превью текста сообщения в push (иначе — «Новое сообщение»)"
            last={false}
          >
            <Toggle checked={prefs.notifPreview} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, notifPreview: v } })} label="Текст в уведомлениях" />
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>}
            title="Отчёты о прочтении"
            sub="Сообщать собеседникам, когда вы прочитали их сообщения"
            last={false}
          >
            <Toggle checked={prefs.readReceipts} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, readReceipts: v } })} label="Отчёты о прочтении" />
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>}
            title="Автообновление приложения"
            sub="Проверять новые версии при входе и предлагать установку (только в приложении для компьютера/Android/iOS; веб-версия обновляется сама)"
            last={false}
          >
            <Toggle checked={prefs.autoUpdate !== false} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, autoUpdate: v } })} label="Автообновление приложения" />
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>}
            title="Проверить обновления"
            sub="Найти новую версию приложения прямо сейчас"
            last={false}
          >
            <GlassButton variant="soft" size="sm" onClick={() => window.dispatchEvent(new Event("maxandra:check-update"))}>Проверить</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg>}
            title="Enter — отправить сообщение"
            sub="Если выключено, Enter будет начинать новую строку"
            last={false}
          >
            <Toggle checked={prefs.enterSend} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, enterSend: v } })} label="Enter — отправить сообщение" />
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M12 18h.01" /></svg>}
            title="Вибрация"
            sub="Вибрация телефона при входящих сообщениях и звонках"
            last={false}
          >
            <Toggle checked={prefs.vibration} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, vibration: v } })} label="Вибрация" />
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1" /></svg>}
            title="Скорость анимации"
            sub="Переходы, гирлянда, снежинки и движение интерфейса"
            last={true}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {(["off", "calm", "lively"] as const).map((v) => {
                const mode = prefs.bgMotion === "off" || prefs.reducedMotion ? "off" : prefs.bgMotion;
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateSettings({ ...settings, prefs: { ...prefs, bgMotion: v, reducedMotion: v === "off" } })}
                    aria-pressed={mode === v}
                    className={`liquid-segment control-motion ${mode === v ? "is-active" : "glass-soft"}`}
                  >
                    {v === "off" ? "Выкл" : v === "calm" ? "Спокойная" : "Живая"}
                  </button>
                );
              })}
            </div>
          </SettingRow>
        </Section>

        <LazySection title="Энергосбережение" delay={110} estimate={160}>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="8" width="17" height="9" rx="2.5" /><path d="M22 11v3" /><path d="M5.5 11.2h4" /></svg>}
            title="Энергосбережение"
            sub={(() => {
              const e = normalizeEnergySaving(prefs.energySaving);
              const off = ENERGY_KEYS.filter((k) => !e[k]).length;
              return off ? `Отключено анимаций: ${off} из ${ENERGY_KEYS.length}` : `Все анимации включены (${ENERGY_KEYS.length}) — настройте под устройство`;
            })()}
            last={true}
          >
            <GlassButton variant="soft" size="sm" onClick={() => setEnergyOpen(true)}>Настроить</GlassButton>
          </SettingRow>
        </LazySection>

        <Section title="Горячие клавиши">
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M7 13h.01M11 13h.01M15 13h.01M18 13h.01M7 16h10" /></svg>}
            title="Горячие клавиши"
            sub={`Ctrl+K — поиск, Ctrl+/ — справка. ${prefs.hotkeysEnabled !== false ? "Включены" : "Выключены"}; комбинации можно изменить.`}
            last={true}
          >
            <Toggle checked={prefs.hotkeysEnabled !== false}
              onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, hotkeysEnabled: v } })}
              label="Горячие клавиши" />
            <GlassButton variant="soft" size="sm" onClick={() => setHotkeysOpen(true)}>Настроить</GlassButton>
          </SettingRow>
        </Section>

        <LazySection title="Управление" delay={90} estimate={560}>
          {([
            { view: "stickers" as const, icon: <IconSticker size={19} />, title: "Стикеры", sub: "Управление наборами стикеров" },
            { view: "secret" as const, icon: <IconShield size={19} />, title: "Чаты с автоудалением", sub: "Сообщения удаляются автоматически (не E2E)" },
            { view: "folders" as const, icon: <IconFolder size={19} />, title: "Папки чатов", sub: "Организация чатов по папкам" },
            { view: "scheduled" as const, icon: <IconClock size={19} />, title: "Отложенные сообщения", sub: "Запланированные сообщения по чатам" },
            { view: "blocked" as const, icon: <IconBan size={19} />, title: "Заблокированные пользователи", sub: "Список заблокированных аккаунтов" },
          ]).map((row, i, arr) => (
            <SettingRow key={row.view} icon={row.icon} title={row.title} sub={row.sub} last={i === arr.length - 1}>
              <GlassButton variant="soft" size="sm" onClick={() => setSubView(row.view)}>Открыть</GlassButton>
            </SettingRow>
          ))}
        </LazySection>

        <LazySection title="Приватность и безопасность" delay={170} estimate={900}>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z" /><path d="M12 6v6l4 2" /></svg>}
            title="Скрывать «был(а) в сети»"
            sub={prefs.hideLastSeen ? "Собеседники видят «был(а) недавно» вместо точного времени" : "Кто видит время вашего выхода из сети"}
            last={false}
          >
            <Toggle checked={prefs.hideLastSeen} onChange={(v) => updateSettings({ ...settings, prefs: { ...prefs, hideLastSeen: v } })} label="Скрывать «был(а) в сети»" />
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></svg>}
            title="Удалить аккаунт"
            sub="Необратимо удалить все данные"
            last={false}
          >
            <GlassButton variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>Удалить</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 12h12" /></svg>}
            title="Двухфакторная аутентификация (2FA)"
            sub="Дополнительная защита входа одноразовым кодом"
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setTwoFactorOpen(true)}>Настроить</GlassButton>
          </SettingRow>
          <SettingRow
            icon={<IconPhone size={18} />}
            title="Номер телефона"
            sub={user?.phone ? `Указан: ${user.phone} · для поиска контактов` : "Не указан — контакты смогут найти вас по номеру"}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => {
              setPhone(user?.phone ?? "");
              setPhoneError(null);
              setPhoneModalOpen(true);
            }}>
              {user?.phone ? "Изменить" : "Добавить"}
            </GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /><path d="M12 14v4M10 16h4" /></svg>}
            title="Дата рождения"
            sub={myBirth ? `Указана: ${formatBirthDate(myBirth, "full") || myBirth}` : "Не указана — добавьте, чтобы показать в профиле"}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" onClick={openBirthModal}>
              {myBirth ? "Изменить" : "Указать"}
            </GlassButton>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" /><circle cx="12" cy="12" r="2.6" /></svg>}
            title="Отображение даты рождения"
            sub="Как дата рождения показывается в вашем профиле"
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
                  {label}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.5" /></svg>}
            title="Истории в профиле"
            sub="Кому видны истории в вашем профиле и сохранённые истории"
            last={false}
          >
            <div className="flex flex-wrap items-center gap-1.5 justify-end">
              {([["all", "Все"], ["friends", "Друзья"], ["none", "Никто"]] as const).map(([v, label]) => (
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
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h12v18l-6-4-6 4V3Z" /></svg>}
            title="Сохранённые истории в профиле"
            sub="Показывать другим людям сохранённые вами истории в разделе профиля"
            last={false}
          >
            <div className="flex flex-wrap items-center gap-1.5 justify-end">
              <button
                type="button"
                aria-pressed={savedStoriesVisible}
                onClick={() => void changeSavedStoriesVisible(true)}
                className={`liquid-segment control-motion ${savedStoriesVisible ? "is-active" : "glass-soft"}`}
              >
                Показывать
              </button>
              <button
                type="button"
                aria-pressed={!savedStoriesVisible}
                onClick={() => void changeSavedStoriesVisible(false)}
                className={`liquid-segment control-motion ${!savedStoriesVisible ? "is-active" : "glass-soft"}`}
              >
                Скрывать
              </button>
            </div>
          </SettingRow>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>}
            title="Закреплённый трек"
            sub={(() => {
              const pinned = myTracks.find((t) => t.pinned);
              return pinned ? (pinned.artist ? `${pinned.title} — ${pinned.artist}` : pinned.title) : "Не выбран";
            })()}
            last={false}
          >
            <GlassButton variant="ghost" size="sm" aria-label="Изменить закреплённый трек" onClick={() => setPinModalOpen(true)}>
              {myTracks.some((t) => t.pinned) ? "Изменить" : "Выбрать"}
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
            sub="Применяется по умолчанию к новым чатам; в каждом чате можно изменить"
            last={false}
          >
            <div className="flex items-center gap-1.5 flex-wrap justify-end">
              {([
                [0, "Выкл"],
                [86400, "24 ч"],
                [604800, "7 дн"],
                [2592000, "30 дн"],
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
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 12h12" /></svg>}
            title="Настройки Cookies"
            sub="Управление согласием на cookies"
            last={true}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => setShowCookieSettings(true)}>Открыть</GlassButton>
          </SettingRow>
        </LazySection>

        <LazySection title="Устройства" delay={250} estimate={170}>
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
        </LazySection>

        <LazySection title="Данные и трафик" delay={330} estimate={440}>
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3 3v18h18V3H3z" /><path d="M3 13h18v-8H3v8z" /></svg>}
            title="Автоскачивание медиа"
            sub="Когда автоматически скачивать фото, видео и файлы"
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
                  {v === "wifi" ? "Wi-Fi" : v === "mobile" ? "Всегда" : "Никогда"}
                </button>
              ))}
            </div>
          </SettingRow>
          {nativeMemoryManager && (
            <SettingRow
              icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3" /><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" /><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></svg>}
              title="Управление памятью"
              sub="Просмотр занятого места по категориям и выборочная очистка кэша."
              last={false}
            >
              <GlassButton variant="ghost" size="sm" onClick={() => setMemoryModalOpen(true)} aria-label="Открыть память устройства">
                Очистить
              </GlassButton>
            </SettingRow>
          )}
          <SettingRow
            icon={<svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>}
            title="Экспорт данных"
            sub="Скачать копию своих данных (профиль, чаты, сообщения) в JSON"
            last={true}
          >
            <GlassButton variant="ghost" size="sm" onClick={() => void handleExport()}>
              Скачать
            </GlassButton>
          </SettingRow>
        </LazySection>

        <LazySection title="Помощь и поддержка" delay={410} estimate={220}>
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
        </LazySection>
        <LegalDocumentModal title="Условия использования" content={TERMS_OF_SERVICE} onClose={() => setShowTerms(false)} open={showTerms} />
        <LegalDocumentModal title="Политика конфиденциальности" content={PRIVACY_POLICY} onClose={() => setShowPrivacy(false)} open={showPrivacy} />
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
              <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">Номер телефона</div>
              <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                Номер сохраняется на аккаунте и используется только для того, чтобы вас могли найти в поиске контактов. Подтверждение по SMS не требуется и вход по телефону не даёт.
              </p>
              <input className="field mb-3" placeholder="+7 900 123-45-67" value={phone}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^0-9+]/g, "");
                  setPhone(v.length > 0 && !v.startsWith("+") ? "+" + v : v);
                }}
                autoComplete="tel" autoFocus maxLength={20} />
              {phoneError && (
                <div className="rounded-xl px-3.5 py-2.5 mt-3 mb-3 text-[13px] font-semibold notice-error">
                  {phoneError}
                </div>
              )}
              <div className="flex gap-2">
                <GlassButton variant="soft" className="flex-1" onClick={() => setPhoneModalOpen(false)}>Отмена</GlassButton>
                {user?.phone && (
                  <GlassButton variant="danger" size="sm" onClick={async () => {
                    setPhoneBusy(true); setPhoneError(null);
                    try { await setPhoneNumber(""); setPhoneModalOpen(false); }
                    catch (e) { setPhoneError(e instanceof Error ? e.message : "Ошибка"); }
                    finally { setPhoneBusy(false); }
                  }} disabled={phoneBusy}>
                    Удалить
                  </GlassButton>
                )}
                <GlassButton variant="primary" className="flex-1" onClick={async () => {
                  if (!/^\+\d{7,15}$/.test(phone)) { setPhoneError("Введите номер в формате +79001234567"); return; }
                  setPhoneBusy(true); setPhoneError(null);
                  try {
                    await setPhoneNumber(phone);
                    setPhoneModalOpen(false);
                  } catch (e) { setPhoneError(e instanceof Error ? e.message : "Ошибка сохранения"); }
                  finally { setPhoneBusy(false); }
                }} disabled={phoneBusy}>
                  {phoneBusy ? <Spinner size={16} /> : "Сохранить"}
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
              role="dialog" aria-modal="true" aria-label="Дата рождения"
              className="glass-panel rounded-[var(--radius-panel)] p-6 w-full max-w-[400px]" onClick={(e) => e.stopPropagation()}>
              <div className="font-display font-bold text-[17px] text-[var(--tx)] mb-1">Дата рождения</div>
              <p className="text-[12.5px] text-[var(--tx-dim)] mb-4 leading-relaxed">
                Укажите дату рождения — она будет показываться в вашем профиле в выбранном ниже формате.
              </p>
              <input
                className="field mb-3"
                type="date"
                min="1900-01-01"
                max={new Date().toISOString().slice(0, 10)}
                value={birthValue}
                onChange={(e) => { setBirthValue(e.target.value); setBirthError(null); }}
                aria-label="Дата рождения"
                autoFocus
              />
              {birthError && (
                <div className="rounded-xl px-3.5 py-2.5 mt-1 mb-3 text-[13px] font-semibold notice-error">
                  {birthError}
                </div>
              )}
              <div className="flex gap-2">
                <GlassButton variant="soft" className="flex-1" onClick={() => setBirthOpen(false)}>Отмена</GlassButton>
                {myBirth && (
                  <GlassButton variant="danger" size="sm" onClick={() => { setBirthValue(""); setBirthError(null); }} disabled={birthBusy}>
                    Очистить
                  </GlassButton>
                )}
                <GlassButton variant="primary" className="flex-1" onClick={() => void saveBirth()} disabled={birthBusy}>
                  {birthBusy ? <Spinner size={16} /> : "Сохранить"}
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
                <button onClick={backFromSub} className="glass p-2 rounded-lg cursor-pointer" aria-label="Назад в настройки">
                  <IconBack size={20} />
                </button>
                <div className="font-medium text-[var(--tx)]">Отложенные сообщения</div>
              </header>
              <div className="flex-1 overflow-y-auto scroll-slim p-4 space-y-2">
                <div className="text-[12.5px] text-[var(--tx-faint)] px-1 pb-1">Выберите чат, чтобы посмотреть запланированные сообщения:</div>
                {db.listChats(user.id).map((c) => (
                  <button key={c.id} onClick={() => setScheduledChatId(c.id)}
                    className="w-full text-left glass rounded-2xl px-4 py-3 cursor-pointer hover:bg-[var(--g-hover)] control-motion">
                    <span className="block font-bold text-[14px] text-[var(--tx)] truncate">{c.title}</span>
                    <span className="block text-[12px] text-[var(--tx-faint)] mt-0.5">{c.type === "channel" ? "Канал" : c.type === "group" ? "Группа" : "Личный чат"}</span>
                  </button>
                ))}
                {chatId && !db.listChats(user.id).some((c) => c.id === chatId) && (
                  <button onClick={() => setScheduledChatId(chatId)}
                    className="w-full text-left glass rounded-2xl px-4 py-3 cursor-pointer">
                    <span className="block font-bold text-[14px] text-[var(--tx)]">Текущий открытый чат</span>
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
            role="dialog" aria-modal="true" aria-label="Закреплённый трек"
            className="glass-panel rounded-[24px] w-full max-w-[420px] max-h-[85dvh] flex flex-col p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="font-display font-bold text-[17px] text-[var(--tx)]">Закреплённый трек</div>
              <button type="button" onClick={() => setPinModalOpen(false)} aria-label="Закрыть выбор закреплённого трека" className="p-2 rounded-lg text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer">
                <IconClose size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto scroll-slim max-h-[45dvh] space-y-1.5">
              {myTracks.length === 0 ? (
                <div className="text-[13px] text-[var(--tx-faint)] py-6 text-center">У вас пока нет добавленных треков</div>
              ) : myTracks.map((t) => (
                <div key={t.id} className="glass-flat rounded-xl px-3 py-2.5 flex items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold text-[13.5px] text-[var(--tx)] truncate">{t.title}</span>
                    {t.artist && <span className="block text-[11.5px] text-[var(--tx-faint)] truncate">{t.artist}</span>}
                  </span>
                  {t.pinned ? (
                    <GlassButton variant="soft" size="sm" disabled={pinBusy} aria-label={"Открепить трек: " + t.title} onClick={() => void toggleTrackPin(t)}>Открепить</GlassButton>
                  ) : (
                    <GlassButton variant="ghost" size="sm" disabled={pinBusy} aria-label={"Выбрать закреплённым: " + t.title} onClick={() => void toggleTrackPin(t)}>Закрепить</GlassButton>
                  )}
                </div>
              ))}
            </div>
            <input
              ref={pinFileRef}
              type="file"
              accept="audio/*"
              aria-label="Аудиофайл для закрепления"
              className="hidden"
              onChange={(e) => void uploadAndPinTrack(e.target.files?.[0])}
            />
            <GlassButton variant="primary" className="w-full mt-3" disabled={pinBusy} onClick={() => pinFileRef.current?.click()}>
              {pinBusy ? <Spinner size={16} /> : "Загрузить с устройства и закрепить"}
            </GlassButton>
          </div>
        </div>
      </ModalPortal>
    )}
    </>
  );
}

export default function SettingsScreen() {
  return (
    <ErrorBoundary name="SettingsScreen" fallback={
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="glass-deep rounded-[var(--radius-panel)] p-8 max-w-[400px] text-center">
          <div className="font-display font-bold text-[20px] text-[var(--tx)]">Ошибка в настройках</div>
          <p className="text-[14px] text-[var(--tx-dim)] mt-2 leading-relaxed">
            Не удалось загрузить настройки. Попробуйте перезагрузить приложение.
          </p>
          <GlassButton variant="primary" className="mt-5" onClick={() => window.location.reload()}>
            Перезагрузить
          </GlassButton>
        </div>
      </div>
    }>
      <SettingsScreenInner />
    </ErrorBoundary>
  );
}
