import { useEffect, useState } from "react";
import * as net from "../../lib/net";
import { useApp } from "../../state/store";
import {
  AdminButton,
  AdminCard,
  AdminError,
  AdminLoading,
  AdminPageHeader,
} from "./AdminUI";
import { IconCheck, IconRefreshCw } from "../ui";

import { translate as __t } from "../../lib/i18n";

interface AdminSettingsShape {
  spam_messages_per_minute: number;
  spam_window_ms: number;
  reports_for_autoban: number;
  max_joins_per_hour: number;
  phishing_domains: string;
}

const FIELDS: Array<{ key: keyof AdminSettingsShape; label: string; hint: string; min?: number }> = [
  { key: "spam_messages_per_minute", label: "Сообщений до инцидента", hint: "Сколько сообщений за окно считается спамом", min: 2 },
  { key: "spam_window_ms", label: "Окно проверки, мс", hint: "Промежуток, в котором считаются сообщения", min: 10000 },
  { key: "reports_for_autoban", label: "Жалоб до тревоги", hint: "Число открытых жалоб на чат для инцидента", min: 2 },
  { key: "max_joins_per_hour", label: "Вступлений в час", hint: "Порог массовых приглашений", min: 5 },
];

export function AdminSettings() {
  const { pushToast } = useApp();
  const [settings, setSettings] = useState<AdminSettingsShape | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [backups, setBackups] = useState<Array<{ file: string; size: number; created: string }>>([]);
  const [backupBusy, setBackupBusy] = useState(false);

  const loadBackups = async () => {
    try {
      const b = await net.adminGet<{ backups?: Array<{ file: string; size: number; created: string }> }>("/backups");
      setBackups(Array.isArray(b.backups) ? b.backups : []);
    } catch { /* раздел бэкапов недоступен — не ломаем настройки */ }
  };
  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await net.adminGet<{ settings?: AdminSettingsShape }>("/settings");
      setSettings(data.settings || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : __t("Не удалось загрузить настройки"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    void loadBackups();
  }, []);

  const createBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const r = await net.adminPost<{ ok?: boolean; file?: string }>("/backup", {});
      pushToast("success", __t("Резервная копия создана"), r.file || "");
      await loadBackups();
    } catch (err) {
      pushToast("error", __t("Не удалось создать бэкап"), err instanceof Error ? err.message : "");
    } finally { setBackupBusy(false); }
  };
  const downloadBackup = async (file: string) => {
    try {
      const token = net.getToken() || "";
      const base = (net.getApiBase() || window.location.origin).replace(/\/$/, "");
      const res = await fetch(`${base}/api/admin/backups/${encodeURIComponent(file)}/download`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) throw new Error(__t("Ошибка сервера ({0})", { 0: res.status }));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = file;
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      pushToast("success", __t("Скачивание началось"), file);
    } catch (err) {
      pushToast("error", __t("Не удалось скачать бэкап"), err instanceof Error ? err.message : "");
    }
  };

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const data = await net.adminPost<{ settings?: AdminSettingsShape }>("/settings", settings as unknown as Record<string, unknown>);
      if (data.settings) setSettings(data.settings);
      pushToast("success", __t("Настройки сохранены"), __t("Новые пороги применяются сразу"));
    } catch (err) {
      pushToast("error", __t("Ошибка сохранения"), err instanceof Error ? err.message : "");
    } finally {
      setSaving(false);
    }
  };

  if (loading && !settings) return <AdminLoading text={__t("Загружаем настройки…")} />;

  return (
    <div className="space-y-4 max-w-[900px]">
      <AdminPageHeader
        title={__t("Настройки")}
        description={__t("Пороги анти-спама и авто-действий. Изменения применяются без перезапуска сервера.")}
        actions={
          <>
            <AdminButton onClick={() => void load()}>
              <IconRefreshCw size={15} />
              {__t("Обновить")}</AdminButton>
            <AdminButton variant="primary" onClick={() => void save()} disabled={saving || !settings}>
              <IconCheck size={15} />
              {saving ? __t("Сохраняем…") : __t("Сохранить")}
            </AdminButton>
          </>
        }
      />

      {error && <AdminError text={error} onRetry={() => void load()} />}

      {settings && (
        <>
          <AdminCard title={__t("Анти-спам и авто-модерация")} hint={__t("Разумные значения по умолчанию; слишком низкие пороги могут блокировать обычных пользователей")}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {FIELDS.map((f) => (
                <label key={f.key} className="block">
                  <span className="block text-[11px] font-bold text-[var(--tx-dim)] mb-1">{__t(f.label)}</span>
                  <input
                    type="number"
                    min={f.min}
                    className="field"
                    value={Number(settings[f.key])}
                    onChange={(e) => setSettings({ ...settings, [f.key]: Number(e.target.value) } as AdminSettingsShape)}
                  />
                  <span className="block text-[10px] text-[var(--tx-faint)] mt-1">{__t(f.hint)}</span>
                </label>
              ))}
            </div>
          </AdminCard>

          <AdminCard title={__t("Фишинговая защита")} hint={__t("Домены через запятую: ссылки на них будут помечаться критическим инцидентом")}>
            <textarea
              className="field min-h-[92px]"
              value={settings.phishing_domains}
              onChange={(e) => setSettings({ ...settings, phishing_domains: e.target.value })}
              placeholder="example-scam.tk,bit.ly/prize"
            />
          </AdminCard>
          <AdminCard title={__t("Резервная копия базы данных")} hint={__t("База данных хранится в постоянном /data; ежедневный бэкап создаётся в 03:00, последние 7 копий хранятся. Копию можно скачать и сохранить вне сервера.")}>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <AdminButton variant="primary" onClick={() => void createBackup()} disabled={backupBusy}>
                {backupBusy ? __t("Создаём…") : __t("Создать бэкап")}
              </AdminButton>
              <AdminButton onClick={() => void loadBackups()}>{__t("Обновить список")}</AdminButton>
            </div>
            {backups.length === 0 ? (
              <p className="text-[12.5px] text-[var(--tx-dim)]">{__t("Резервных копий пока нет.")}</p>
            ) : (
              <div className="space-y-1.5">
                {backups.map((b) => (
                  <div key={b.file} className="flex flex-wrap items-center gap-2 rounded-xl glass-soft px-3 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-bold text-[var(--tx)] truncate">{b.file}</span>
                      <span className="block text-[11px] text-[var(--tx-faint)]">
                        {new Date(b.created).toLocaleString()} · {Math.max(0.1, b.size / 1024 / 1024).toFixed(2)} {__t("МБ")}
                      </span>
                    </span>
                    <AdminButton onClick={() => void downloadBackup(b.file)}>{__t("Скачать")}</AdminButton>
                  </div>
                ))}
              </div>
            )}
          </AdminCard>
        </>
      )}
    </div>
  );
}
