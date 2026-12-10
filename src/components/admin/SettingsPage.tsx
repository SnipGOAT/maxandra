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

interface AdminSettingsShape {
  spam_messages_per_minute: number;
  spam_window_ms: number;
  auto_mute_minutes: number;
  auto_ban_hours: number;
  reports_for_autoban: number;
  max_joins_per_hour: number;
  phishing_domains: string;
}

const FIELDS: Array<{ key: keyof AdminSettingsShape; label: string; hint: string; min?: number }> = [
  { key: "spam_messages_per_minute", label: "Сообщений до инцидента", hint: "Сколько сообщений за окно считается спамом", min: 2 },
  { key: "spam_window_ms", label: "Окно проверки, мс", hint: "Промежуток, в котором считаются сообщения", min: 10000 },
  { key: "auto_mute_minutes", label: "Рекомендуемый мут, мин", hint: "Подсказка модератору при ограничении отправки", min: 1 },
  { key: "auto_ban_hours", label: "Рекомендуемый бан, ч", hint: "Подсказка при блокировке нарушителя", min: 1 },
  { key: "reports_for_autoban", label: "Жалоб до тревоги", hint: "Число открытых жалоб на чат для инцидента", min: 2 },
  { key: "max_joins_per_hour", label: "Вступлений в час", hint: "Порог массовых приглашений", min: 5 },
];

export function AdminSettings() {
  const { pushToast } = useApp();
  const [settings, setSettings] = useState<AdminSettingsShape | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await net.adminGet<{ settings?: AdminSettingsShape }>("/settings");
      setSettings(data.settings || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить настройки");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const data = await net.adminPost<{ settings?: AdminSettingsShape }>("/settings", settings as unknown as Record<string, unknown>);
      if (data.settings) setSettings(data.settings);
      pushToast("success", "Настройки сохранены", "Новые пороги применяются сразу");
    } catch (err) {
      pushToast("error", "Ошибка сохранения", err instanceof Error ? err.message : "");
    } finally {
      setSaving(false);
    }
  };

  if (loading && !settings) return <AdminLoading text="Загружаем настройки…" />;

  return (
    <div className="space-y-4 max-w-[900px]">
      <AdminPageHeader
        title="Настройки"
        description="Пороги анти-спама и авто-действий. Изменения применяются без перезапуска сервера."
        actions={
          <>
            <AdminButton onClick={() => void load()}>
              <IconRefreshCw size={15} />
              Обновить
            </AdminButton>
            <AdminButton variant="primary" onClick={() => void save()} disabled={saving || !settings}>
              <IconCheck size={15} />
              {saving ? "Сохраняем…" : "Сохранить"}
            </AdminButton>
          </>
        }
      />

      {error && <AdminError text={error} onRetry={() => void load()} />}

      {settings && (
        <>
          <AdminCard title="Анти-спам и авто-модерация" hint="Разумные значения по умолчанию; слишком низкие пороги могут блокировать обычных пользователей">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {FIELDS.map((f) => (
                <label key={f.key} className="block">
                  <span className="block text-[11px] font-bold text-[var(--tx-dim)] mb-1">{f.label}</span>
                  <input
                    type="number"
                    min={f.min}
                    className="field"
                    value={Number(settings[f.key])}
                    onChange={(e) => setSettings({ ...settings, [f.key]: Number(e.target.value) } as AdminSettingsShape)}
                  />
                  <span className="block text-[10px] text-[var(--tx-faint)] mt-1">{f.hint}</span>
                </label>
              ))}
            </div>
          </AdminCard>

          <AdminCard title="Фишинговая защита" hint="Домены через запятую: ссылки на них будут помечаться критическим инцидентом">
            <textarea
              className="field min-h-[92px]"
              value={settings.phishing_domains}
              onChange={(e) => setSettings({ ...settings, phishing_domains: e.target.value })}
              placeholder="example-scam.tk,bit.ly/prize"
            />
          </AdminCard>
        </>
      )}
    </div>
  );
}
