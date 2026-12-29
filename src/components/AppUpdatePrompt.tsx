import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { ModalShell } from "./ChatParts";
import { GlassButton, IconCheck } from "./ui";
import { useApp } from "../state/store";
import { useI18n } from "../lib/i18n";
import {
  canInstallAndroidUpdate,
  cancelAppUpdateDownload,
  checkForAppUpdate,
  clearDeclinedUpdateVersion,
  clearSkippedUpdateVersion,
  detectNativePlatform,
  downloadAppUpdate,
  getDeclinedUpdateVersion,
  getSkippedUpdateVersion,
  installAppUpdate,
  isUpdateCancelledError,
  notifyUpdateAvailable,
  setDeclinedUpdateVersion,
  skipUpdateVersion,
  type AppUpdateInfo,
} from "../lib/appUpdate";

/**
 * Предложение обновления нативного приложения.
 *  - автоматическая проверка при входе (если включён тумблер автообновления)
 *    и автозагрузка с возможностью отказаться (баннер-предупреждение);
 *  - ручная проверка по событию maxandra:check-update (кнопка в Настройках);
 *  - переход из уведомления об обновлении (maxandra:update-open) запускает загрузку;
 *  - на вебе компонента нет: detectNativePlatform() == null, проверок нет.
 */
export default function AppUpdatePrompt() {
  const { settings, pushToast } = useApp();
  const { t } = useI18n();
  const autoUpdate = settings.prefs.autoUpdate !== false;
  const [info, setInfo] = useState<AppUpdateInfo | null>(null);
  const [busy, setBusyRaw] = useState<"idle" | "downloading" | "installing">("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);
  const [autoStart, setAutoStart] = useState(false);
  const [permissionWait, setPermissionWait] = useState(false);
  const checkedRef = useRef(false);
  const infoRef = useRef<AppUpdateInfo | null>(null);
  infoRef.current = info;
  const busyRef = useRef(busy);
  /* Синхронно обновляем ref вместе со state: защищает от двойного старта
     загрузки в одном тике до перерисовки. */
  const setBusy = (v: "idle" | "downloading" | "installing") => { busyRef.current = v; setBusyRaw(v); };
  const permissionWaitRef = useRef(false);
  permissionWaitRef.current = permissionWait;
  const runIdRef = useRef(0);
  const autoTimerRef = useRef<number | null>(null);

  const startDownload = async (target: AppUpdateInfo) => {
    if (busyRef.current !== "idle") return;
    const runId = ++runIdRef.current;
    setError(null);
    setPermissionWait(false);
    setBusy("downloading");
    setProgress(0);
    try {
      await downloadAppUpdate(target, (f) => {
        if (runIdRef.current !== runId) return;
        setProgress(f);
        if (f >= 1) setBusy("installing");
      });
      if (runIdRef.current !== runId) return;
      setBusy("installing");
      await installAppUpdate(target);
      if (runIdRef.current !== runId) return;
      if (target.platform === "android") {
        pushToast("success", t("Загрузка завершена"), t("Подтвердите установку в системном окне Android"));
      }
      try { clearDeclinedUpdateVersion(); clearSkippedUpdateVersion(); } catch { /* noop */ }
      setInfo(null);
      setDeclined(false);
      setBusy("idle");
    } catch (e) {
      if (runIdRef.current !== runId || isUpdateCancelledError(e)) {
        if (runIdRef.current === runId) { setBusy("idle"); setProgress(0); }
        return;
      }
      setBusy("idle");
      setProgress(0);
      const code = (e as { code?: string } | null)?.code;
      if (code === "INSTALL_PERMISSION") {
        setPermissionWait(true);
        setError(e instanceof Error ? e.message : t("Разрешите установку из неизвестных источников для MAXandra в настройках Android — установка продолжится автоматически."));
      } else {
        setError(e instanceof Error ? e.message : t("Не удалось установить обновление. Попробуйте позже."));
      }
    }
  };

  const decline = () => {
    runIdRef.current++;
    setAutoStart(false);
    if (autoTimerRef.current !== null) { window.clearTimeout(autoTimerRef.current); autoTimerRef.current = null; }
    setDeclined(true);
    setPermissionWait(false);
    setError(null);
    setProgress(0);
    if (infoRef.current) setDeclinedUpdateVersion(infoRef.current.latestVersion);
    if (busyRef.current !== "idle") {
      setBusy("idle");
      void cancelAppUpdateDownload();
    }
  };

  const showDeclinedBanner = (found: AppUpdateInfo) => {
    setDeclinedUpdateVersion(found.latestVersion);
    setInfo(found);
    setDeclined(true);
  };

  /* Автопроверка при входе в приложение (один раз за запуск, с небольшой задержкой) */
  useEffect(() => {
    if (checkedRef.current || !autoUpdate) return;
    if (!detectNativePlatform()) return;
    checkedRef.current = true;
    const timer = setTimeout(async () => {
      const found = await checkForAppUpdate();
      if (!found) return;
      if (getSkippedUpdateVersion() === found.latestVersion) return;
      void notifyUpdateAvailable(found);
      if (getDeclinedUpdateVersion() === found.latestVersion) {
        showDeclinedBanner(found);
        return;
      }
      setInfo(found);
      setDeclined(false);
      setAutoStart(true);
    }, 2500);
    return () => clearTimeout(timer);
  }, [autoUpdate]);

  /* Периодическая проверка и при возврате в приложение (после выхода нового релиза
     обновление подхватывается без перезапуска; в закрытом приложении приходит пуш). */
  useEffect(() => {
    if (!autoUpdate || !detectNativePlatform()) return;
    let stopped = false;
    let lastCheckAt = 0;
    const checkInBackground = async (force = false) => {
      if (stopped || busyRef.current !== "idle" || infoRef.current) return;
      const now = Date.now();
      if (!force && now - lastCheckAt < 3 * 60 * 1000) return;
      lastCheckAt = now;
      const found = await checkForAppUpdate();
      if (stopped || !found || infoRef.current) return;
      if (getSkippedUpdateVersion() === found.latestVersion) return;
      void notifyUpdateAvailable(found);
      if (getDeclinedUpdateVersion() === found.latestVersion) {
        showDeclinedBanner(found);
        return;
      }
      setInfo(found);
      setDeclined(false);
      setAutoStart(true);
    };
    const onAppState = (ev: Event) => {
      const active = (ev as CustomEvent<{ active?: boolean }>).detail?.active;
      if (active !== false) void checkInBackground(true);
    };
    const onVisibility = () => { if (!document.hidden) void checkInBackground(); };
    const iv = window.setInterval(() => { void checkInBackground(); }, 15 * 60 * 1000);
    window.addEventListener("maxandra:app-state", onAppState);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      window.clearInterval(iv);
      window.removeEventListener("maxandra:app-state", onAppState);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoUpdate]);

  /* Автоматическая загрузка после короткой паузы (можно успеть отказаться) */
  useEffect(() => {
    if (!autoStart || !info || declined || busy !== "idle" || permissionWait) return;
    const target = info;
    if (autoTimerRef.current !== null) window.clearTimeout(autoTimerRef.current);
    autoTimerRef.current = window.setTimeout(() => {
      autoTimerRef.current = null;
      if (busyRef.current !== "idle") return;
      setAutoStart(false);
      void startDownload(target);
    }, 1200);
    return () => {
      if (autoTimerRef.current !== null) { window.clearTimeout(autoTimerRef.current); autoTimerRef.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, info, declined, busy, permissionWait]);

  /* Ручная проверка из Настроек — игнорирует тумблер и «пропущенную версию» */
  useEffect(() => {
    const onManual = async () => {
      if (!detectNativePlatform()) {
        pushToast("info", t("Обновления приложения"), t("Веб-версия обновляется автоматически — ничего скачивать не нужно"));
        return;
      }
      clearSkippedUpdateVersion();
      clearDeclinedUpdateVersion();
      let found: Awaited<ReturnType<typeof checkForAppUpdate>> = null;
      try {
        found = await checkForAppUpdate({ throwOnError: true });
      } catch (e) {
        pushToast("error", t("Не удалось проверить обновления"), e instanceof Error ? e.message : t("Проверьте соединение"));
        return;
      }
      if (!found) {
        pushToast("success", t("Обновлений нет"), t("Установлена последняя версия приложения"));
        return;
      }
      setError(null);
      setDeclined(false);
      setAutoStart(false);
      setInfo(found);
      void notifyUpdateAvailable(found);
    };
    window.addEventListener("maxandra:check-update", onManual);

    /* Клик по системному уведомлению об обновлении: открыть и начать загрузку */
    const openFromNotification = async () => {
      try { localStorage.removeItem("maxandra.pendingUpdateVersion"); } catch { /* noop */ }
      if (!detectNativePlatform()) return;
      clearSkippedUpdateVersion();
      clearDeclinedUpdateVersion();
      const current = infoRef.current;
      if (current) {
        setError(null);
        setDeclined(false);
        setInfo(current);
        setAutoStart(true);
        return;
      }
      const found = await checkForAppUpdate();
      if (!found) return;
      setError(null);
      setDeclined(false);
      setInfo(found);
      setAutoStart(true);
    };
    const onUpdateOpen = () => { void openFromNotification(); };
    window.addEventListener("maxandra:update-open", onUpdateOpen);
    /* Холодный старт по тапу на пуш об обновлении: событие могло прийти до монтирования. */
    try {
      if (localStorage.getItem("maxandra.pendingUpdateVersion")) void openFromNotification();
    } catch { /* noop */ }
    return () => {
      window.removeEventListener("maxandra:check-update", onManual);
      window.removeEventListener("maxandra:update-open", onUpdateOpen);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Возврат из настроек Android «Неизвестные источники»: если разрешение выдано,
     продолжаем установку автоматически (APK уже в кэше, повторно не качаем). */
  useEffect(() => {
    if (!permissionWait || !info) return;
    let checking = false;
    const tryResume = async () => {
      if (checking || document.visibilityState === "hidden") return;
      if (!infoRef.current || busyRef.current !== "idle" || !permissionWaitRef.current) return;
      checking = true;
      try {
        const granted = await canInstallAndroidUpdate();
        if (!granted) return;
        const runId = ++runIdRef.current;
        setBusy("installing");
        setError(null);
        await installAppUpdate(infoRef.current);
        if (runIdRef.current !== runId) return;
        pushToast("success", t("Загрузка завершена"), t("Подтвердите установку в системном окне Android"));
        try { clearDeclinedUpdateVersion(); clearSkippedUpdateVersion(); } catch { /* noop */ }
        setPermissionWait(false);
        setInfo(null);
        setBusy("idle");
      } catch (e) {
        const code = (e as { code?: string } | null)?.code;
        if (code !== "INSTALL_PERMISSION") {
          setPermissionWait(false);
          setBusy("idle");
          setError(e instanceof Error ? e.message : t("Не удалось установить обновление. Попробуйте позже."));
        } else {
          setBusy("idle");
        }
      } finally {
        checking = false;
      }
    };
    document.addEventListener("visibilitychange", tryResume);
    window.addEventListener("focus", tryResume);
    return () => {
      document.removeEventListener("visibilitychange", tryResume);
      window.removeEventListener("focus", tryResume);
    };
  }, [permissionWait, info, pushToast, t]);

  const close = () => {
    if (busy !== "idle") return;
    setInfo(null);
    setError(null);
    setProgress(0);
    setPermissionWait(false);
  };

  const install = () => {
    if (!info || busy !== "idle") return;
    setDeclined(false);
    void startDownload(info);
  };

  const skipVersion = () => {
    if (info) skipUpdateVersion(info.latestVersion);
    setAutoStart(false);
    if (busyRef.current !== "idle") {
      runIdRef.current++;
      setBusy("idle");
      void cancelAppUpdateDownload();
    }
    setInfo(null);
    setDeclined(false);
    setError(null);
    setProgress(0);
    setPermissionWait(false);
  };

  const installFromBanner = () => {
    if (!info) return;
    clearDeclinedUpdateVersion();
    setDeclined(false);
    install();
  };

  return (
    <>
      <AnimatePresence>
        {info && !declined && (
          <ModalShell onClose={close} width={420}>
            <div className="flex items-center gap-3 mb-2">
              <span className="glass-soft rounded-2xl p-2.5 text-[var(--acc-2)] shrink-0"><IconCheck size={20} /></span>
              <div className="min-w-0">
                <div className="font-display font-bold text-[17px] text-[var(--tx)] truncate">{t("Доступно обновление")}</div>
                <div className="text-[12.5px] text-[var(--tx-dim)] truncate">
                  MAXandra {info.currentVersion || "…"} → {info.latestVersion}
                </div>
              </div>
            </div>

            {info.notes.trim() && (
              <div className="glass-soft rounded-2xl p-3 my-3 max-h-[38dvh] overflow-y-auto scroll-slim">
                <div className="text-[12px] font-bold text-[var(--tx)] mb-1">{t("Что нового")}</div>
                <p className="text-[12.5px] leading-relaxed text-[var(--tx-dim)] whitespace-pre-wrap break-words">{info.notes}</p>
              </div>
            )}

            {busy !== "idle" && (
              <div className="my-3">
                <div className="h-2 rounded-full glass-soft overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full w-full origin-left rounded-full bg-[var(--acc)] control-motion" style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }} />
                </div>
                <div className="text-[12px] text-[var(--tx-dim)] mt-1.5">
                  {busy === "downloading" ? t("Скачивание… {p}%", { p: Math.round(progress * 100) }) : t("Установка обновления… приложение перезапустится")}
                </div>
              </div>
            )}

            {error && (
              <div className="glass-soft rounded-2xl p-3 my-3 text-[12.5px] leading-relaxed text-[var(--tx)]" role="alert">{error}</div>
            )}

            <div className="flex gap-2 mt-4">
              {busy === "downloading" ? (
                <GlassButton variant="soft" className="flex-1" onClick={decline}>
                  {t("Отказаться от скачивания")}
                </GlassButton>
              ) : (
                <GlassButton variant="soft" className="flex-1" onClick={close} disabled={busy !== "idle"}>
                  {t("Позже")}
                </GlassButton>
              )}
              <GlassButton variant="primary" className="flex-1" onClick={install} disabled={busy !== "idle"}>
                {busy === "downloading" ? t("Скачивание… {p}%", { p: Math.round(progress * 100) }) : busy === "installing" ? t("Установка…") : info.platform === "ios" ? t("Открыть загрузку") : t("Установить")}
              </GlassButton>
            </div>
            <button
              type="button"
              onClick={skipVersion}
              disabled={busy === "installing"}
              className="w-full mt-2 text-[12px] font-semibold text-[var(--tx-faint)] hover:text-[var(--tx-dim)] cursor-pointer disabled:opacity-40"
            >
              {t("Не предлагать эту версию")}
            </button>
            {info.platform === "android" && (
              <p className="text-[11.5px] text-[var(--tx-faint)] mt-2 leading-relaxed">
                {t("Android может попросить разрешение на установку из этого приложения — это стандартный шаг безопасности.")}
              </p>
            )}
          </ModalShell>
        )}
      </AnimatePresence>
      {info && declined && (
        <div data-update-declined-banner
          className="fixed left-3 right-3 bottom-[calc(84px+env(safe-area-inset-bottom))] md:left-auto md:right-4 md:bottom-4 md:max-w-[420px] z-[70] glass-panel rounded-[var(--radius-panel)] p-4 shadow-lg"
          role="alert">
          <div className="font-display font-bold text-[15px] text-[var(--tx)]">{t("Обновление отменено")}</div>
          <p className="text-[12.5px] text-[var(--tx-dim)] mt-1 leading-relaxed">
            {t("Вы отказались от обновления. Новые функции и исправления могут не работать, пока вы не установите новую версию.")}
          </p>
          <div className="flex gap-2 mt-3">
            <GlassButton variant="primary" size="sm" className="flex-1" onClick={installFromBanner} disabled={busy !== "idle"}>
              {t("Установить")}
            </GlassButton>
            <GlassButton variant="soft" size="sm" onClick={close} disabled={busy !== "idle"}>
              {t("Позже")}
            </GlassButton>
          </div>
        </div>
      )}
    </>
  );
}
