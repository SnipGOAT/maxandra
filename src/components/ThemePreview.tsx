import type { ThemeId } from "../lib/db";
import { IconCheck } from "./ui";
import { useI18n } from "../lib/i18n";

export const THEME_OPTIONS: Array<{ id: ThemeId; label: string; description: string }> = [
  { id: "midnight", label: "Полночь", description: "Сапфировое стекло логотипа" },
  { id: "light", label: "Светлая", description: "Морозная белизна" },
  { id: "emerald", label: "Изумруд", description: "Хвойная ночь" },
  { id: "sunset", label: "Закат", description: "Тёплый янтарь" },
  { id: "amethyst", label: "Аметист", description: "Зимние сумерки" },
  { id: "auto", label: "Как в системе", description: "Следовать настройке ОС" },
];

export function ThemePreview({
  option,
  active,
  compact = false,
  onSelect,
}: {
  option: (typeof THEME_OPTIONS)[number];
  active: boolean;
  compact?: boolean;
  onSelect: (id: ThemeId) => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={() => onSelect(option.id)}
      aria-label={t(option.label)}
      aria-pressed={active}
      className={`theme-card liquid-hit control-motion ${compact ? "theme-card--compact" : ""} ${active ? "is-active" : ""}`}
    >
      <span className="theme-card-preview" data-theme-preview={option.id} aria-hidden="true">
        <span className="theme-card-bubble theme-card-bubble--b" />
        <span className="theme-card-bubble theme-card-bubble--a" />
      </span>
      <span className="theme-card-meta">
        <span className="theme-card-label">{t(option.label)}</span>
        {!compact && <span className="theme-card-desc">{t(option.description)}</span>}
      </span>
      {active && (
        <span className="theme-card-check" aria-hidden="true">
          <IconCheck size={12} sw={3} />
        </span>
      )}
    </button>
  );
}
