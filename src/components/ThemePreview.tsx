import type { ThemeId } from "../lib/db";
import { IconCheck } from "./ui";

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
  return (
    <button
      type="button"
      onClick={() => onSelect(option.id)}
      aria-label={option.label}
      aria-pressed={active}
      className={`theme-card liquid-hit control-motion ${compact ? "theme-card--compact" : ""} ${active ? "is-active" : ""}`}
    >
      <span className="theme-card-preview" data-theme-preview={option.id} aria-hidden="true">
        <span className="theme-card-bubble theme-card-bubble--b" />
        <span className="theme-card-bubble theme-card-bubble--a" />
      </span>
      <span className="theme-card-meta">
        <span className="theme-card-label">{option.label}</span>
        {!compact && <span className="theme-card-desc">{option.description}</span>}
      </span>
      {active && (
        <span className="theme-card-check" aria-hidden="true">
          <IconCheck size={12} sw={3} />
        </span>
      )}
    </button>
  );
}
