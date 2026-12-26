import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { ModalShell } from "./ChatParts";
import { GlassButton, IconCheck } from "./ui";
import { useApp } from "../state/store";
import {
  checkForAppUpdate,
  clearSkippedUpdateVersion,
  detectNativePlatform,
  downloadAndInstallAppUpdate,
  getSkippedUpdateVersion,
  notifyUpdateAvailable,
  skipUpdateVersion,
  type AppUpdateInfo,
} from "../lib/appUpdate";

/**
 * Предложение обновления нативного приложения.
 *  - автоматическая проверка при входе (если включён тумблер автообновления);
 *  - ручная проверка по событию maxandra:check-update (кнопка в Настройках);
 *  - на вебе компонента нет: detectNativePlatform() == null, проверок нет.
 */
export default function AppUpdatePrompt() {
  const { settings, pushToast } = useApp();
  const autoUpdate = settings.prefs.autoUpdate !== false;
  const [info, setInfo] = useState<AppUpdateInfo | null>(null);
  const [busy, setBusy] = useState<"idle" | "downloading" | "installing">("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const checkedRef = useRef(false);

  /* Автопроверка при входе в приложение (один раз за запуск, с небольшой задержкой) */
  useEffect(() => {
    if (checkedRef.current || !autoUpdate) return;
    if (!detectNativePlatform()) return;
    checkedRef.current = true;
    const t = setTimeout(async () => {
      const found = await checkForAppUpdate();
      if (!found) return;
      if (getSkippedUpdateVersion() === found.latestVersion) return;
      setInfo(found);
      void notifyUpdateAvailable(found);
    }, 2500);
    return () => clearTimeout(t);
  }, [autoUpdate]);

  /* Ручная проверка из Настроек — игнорирует тумблер и «пропущенную версию» */
  useEffect(() => {
    const onManual = async () => {
      if (!detectNativePlatform()) {
        pushToast("info", "Обновления приложения", "Веб-версия обновляется автоматически — ничего скачивать не нужно");
        return;
      }
      clearSkippedUpdateVersion();
      let found: Awaited<ReturnType<typeof checkForAppUpdate>> = null;
      try {
        found = await checkForAppUpdate({ throwOnError: true });
      } catch (e) {
        pushToast("error", "Не удалось проверить обновления", e instanceof Error ? e.message : "Проверьте соединение");
        return;
      }
      if (!found) {
        pushToast("success", "Обновлений нет", "Установлена последняя версия приложения");
        return;
      }
      setError(null);
      setInfo(found);
      void notifyUpdateAvailable(found);
    };
    window.addEventListener("maxandra:check-update", onManual);
    return () => window.removeEventListener("maxandra:check-update", onManual);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    if (busy !== "idle") return;
    setInfo(null);
    setError(null);
    setProgress(0);
  };

  const install = async () => {
    if (!info || busy !== "idle") return;
    setError(null);
    setBusy("downloading");
    setProgress(0);
    try {
      await downloadAndInstallAppUpdate(info, (f) => {
        setProgress(f);
        if (f >= 1) setBusy("installing");
      });
      setBusy("installing");
      if (info.platform === "android") {
        pushToast("success", "Загрузка завершена", "Подтвердите установку в системном окне Android");
      }
      setInfo(null);
      setBusy("idle");
    } catch (e) {
      setBusy("idle");
      setError(e instanceof Error ? e.message : "Не удалось установить обновление. Попробуйте позже.");
    } finally {
      setProgress(0);
    }
  };

  const skipVersion = () => {
    if (info) skipUpdateVersion(info.latestVersion);
    close();
  };

  return (
    <AnimatePresence>
      {info && (
        <ModalShell onClose={close} width={420}>
          <div className="flex items-center gap-3 mb-2">
            <span className="glass-soft rounded-2xl p-2.5 text-[var(--acc-2)] shrink-0"><IconCheck size={20} /></span>
            <div className="min-w-0">
              <div className="font-display font-bold text-[17px] text-[var(--tx)] truncate">Доступно обновление</div>
              <div className="text-[12.5px] text-[var(--tx-dim)] truncate">
                MAXandra {info.currentVersion || "…"} → {info.latestVersion}
              </div>
            </div>
          </div>

          {info.notes.trim() && (
            <div className="glass-soft rounded-2xl p-3 my-3 max-h-[38dvh] overflow-y-auto scroll-slim">
              <div className="text-[12px] font-bold text-[var(--tx)] mb-1">Что нового</div>
              <p className="text-[12.5px] leading-relaxed text-[var(--tx-dim)] whitespace-pre-wrap break-words">{info.notes}</p>
            </div>
          )}

          {busy !== "idle" && (
            <div className="my-3">
              <div className="h-2 rounded-full glass-soft overflow-hidden" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full w-full origin-left rounded-full bg-[var(--acc)] control-motion" style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }} />
              </div>
              <div className="text-[12px] text-[var(--tx-dim)] mt-1.5">
                {busy === "downloading" ? `Скачивание… ${Math.round(progress * 100)}%` : "Установка обновления… приложение перезапустится"}
              </div>
            </div>
          )}

          {error && (
            <div className="glass-soft rounded-2xl p-3 my-3 text-[12.5px] leading-relaxed text-[var(--tx)]" role="alert">{error}</div>
          )}

          <div className="flex gap-2 mt-4">
            <GlassButton variant="soft" className="flex-1" onClick={close} disabled={busy !== "idle"}>
              Позже
            </GlassButton>
            <GlassButton variant="primary" className="flex-1" onClick={install} disabled={busy !== "idle"}>
              {busy === "downloading" ? `Скачивание… ${Math.round(progress * 100)}%` : busy === "installing" ? "Установка…" : info.platform === "ios" ? "Открыть загрузку" : "Установить"}
            </GlassButton>
          </div>
          <button
            type="button"
            onClick={skipVersion}
            disabled={busy !== "idle"}
            className="w-full mt-2 text-[12px] font-semibold text-[var(--tx-faint)] hover:text-[var(--tx-dim)] cursor-pointer disabled:opacity-40"
          >
            Не предлагать эту версию
          </button>
          {info.platform === "android" && (
            <p className="text-[11.5px] text-[var(--tx-faint)] mt-2 leading-relaxed">
              Android может попросить разрешение на установку из этого приложения — это стандартный шаг безопасности.
            </p>
          )}
        </ModalShell>
      )}
    </AnimatePresence>
  );
}
