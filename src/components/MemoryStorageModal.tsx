import { useEffect, useState } from "react";
import { useApp } from "../state/store";
import {
  clearNativeCacheCategories,
  cacheCategoryPercent,
  formatStorageSize,
  getNativeCacheStats,
  type CacheCategoryKey,
  type NativeCacheStats,
} from "../lib/nativeCache";
import { GlassButton, IconBack, MODAL_BACKDROP, ModalPortal, Spinner, useEscapeClose } from "./ui";

import { translate as __t } from "../lib/i18n";

const CATEGORY_META: Array<{ key: CacheCategoryKey; label: string; color: string }> = [
  { key: "images", label: "Изображения", color: "#4DA6FF" },
  { key: "stickers", label: "Стикеры", color: "#38D1B9" },
  { key: "gifs", label: "GIF", color: "#B39AE8" },
  { key: "other", label: "Другое", color: "#F0B35B" },
];

const ALL_SELECTED: Record<CacheCategoryKey, boolean> = {
  images: true,
  stickers: true,
  gifs: true,
  other: true,
};

const RING_RADIUS = 68;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export default function MemoryStorageModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pushToast } = useApp();
  const [stats, setStats] = useState<NativeCacheStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Record<CacheCategoryKey, boolean>>({ ...ALL_SELECTED });

  useEscapeClose(open, onClose);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setSelected({ ...ALL_SELECTED });
    setLoading(true);
    getNativeCacheStats()
      .then((next) => { if (alive) setStats(next); })
      .catch((e) => {
        if (alive) pushToast("error", __t("Не удалось загрузить память"), e instanceof Error ? e.message : undefined);
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [open, pushToast]);

  if (!open) return null;

  const totalBytes = stats?.totalBytes ?? 0;
  const selectedBytes = CATEGORY_META.reduce(
    (sum, meta) => sum + (selected[meta.key] ? (stats?.categories[meta.key]?.bytes ?? 0) : 0),
    0,
  );
  const totalLabel = formatStorageSize(totalBytes);
  const [amountPart, unitPart] = totalLabel.split(" ");

  const segments: Array<{ key: CacheCategoryKey; color: string; dash: number; offset: number }> = [];
  let cursor = 0;
  for (const meta of CATEGORY_META) {
    const bytes = stats?.categories[meta.key]?.bytes ?? 0;
    const rawLen = totalBytes > 0 ? (bytes / totalBytes) * RING_CIRCUMFERENCE : 0;
    const dash = rawLen > 6 ? rawLen - 3 : rawLen;
    segments.push({ key: meta.key, color: meta.color, dash, offset: -cursor });
    cursor += rawLen;
  }

  const toggleCategory = (key: CacheCategoryKey) => {
    if (busy) return;
    setSelected((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleClear = async () => {
    if (busy || loading) return;
    const keys = CATEGORY_META.map((m) => m.key).filter((k) => selected[k]);
    if (keys.length === 0) return;
    setBusy(true);
    try {
      const res = await clearNativeCacheCategories(keys);
      setStats(res.stats);
      pushToast("success", __t("Память очищена"), __t("Освобождено {0}", { 0: formatStorageSize(res.freedBytes) }));
    } catch (e) {
      pushToast("error", __t("Не удалось очистить память"), e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[85] flex items-center justify-center p-3 sm:p-6"
        style={MODAL_BACKDROP}
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={__t("Память устройства")}
          className="glass-panel rounded-[24px] w-full max-w-[430px] max-h-[90dvh] overflow-y-auto scroll-slim flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-4 pt-4 pb-2 flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label={__t("Закрыть память устройства")}
              title={__t("Закрыть")}
              className="glass-flat rounded-xl p-2 text-[var(--tx-dim)] hover:text-[var(--tx)] shrink-0 cursor-pointer"
            >
              <IconBack size={20} />
            </button>
            <div className="font-display font-bold text-[18px] text-[var(--tx)]">{__t("Память устройства")}</div>
          </div>

          <div className="flex flex-col items-center px-5 pt-3 pb-4">
            <div className="relative w-[176px] h-[176px]">
              <svg viewBox="0 0 180 180" width={176} height={176} aria-label={__t("Диаграмма памяти")}>
                <circle
                  cx={90}
                  cy={90}
                  r={68}
                  fill="none"
                  stroke="var(--g-border)"
                  strokeWidth={20}
                  opacity={0.45}
                />
                {segments.map((seg) => (
                  <circle
                    key={seg.key}
                    data-cat={seg.key}
                    cx={90}
                    cy={90}
                    r={RING_RADIUS}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={20}
                    strokeLinecap="butt"
                    strokeDasharray={`${seg.dash} ${RING_CIRCUMFERENCE - seg.dash}`}
                    strokeDashoffset={seg.offset}
                    transform="rotate(-90 90 90)"
                  />
                ))}
                {!loading && (
                  <>
                    <text
                      x={90}
                      y={88}
                      textAnchor="middle"
                      fontSize={amountPart.length > 7 ? 18 : 22}
                      fontWeight="700"
                      fill="var(--tx)"
                    >
                      {amountPart}
                    </text>
                    <text x={90} y={108} textAnchor="middle" fontSize={12} fill="var(--tx-faint)">
                      {unitPart || __t("МБ")}
                    </text>
                  </>
                )}
              </svg>
              {loading && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none text-[var(--acc)]">
                  <Spinner size={28} />
                </div>
              )}
            </div>
            <div className="mt-3 text-center text-[13px] text-[var(--tx-dim)]">
              {__t("Медиа и файлы в кэше занимают")}{" "}
              <span className="font-bold text-[var(--tx)]">{formatStorageSize(totalBytes)}</span>
            </div>
          </div>

          <div className="px-3 pb-3 flex flex-col gap-1">
            {CATEGORY_META.map((meta) => {
              const cat = stats?.categories[meta.key] ?? { bytes: 0, count: 0 };
              const checked = selected[meta.key];
              return (
                <div
                  key={meta.key}
                  data-cat-row={meta.key}
                  onClick={() => toggleCategory(meta.key)}
                  className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 cursor-pointer hover:bg-[var(--g-hover)] ${checked ? "" : "opacity-60"}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleCategory(meta.key)}
                    aria-label={__t("Выбрать категорию: {0}", { 0: __t(meta.label) })}
                    className="w-5 h-5 accent-[var(--acc)] shrink-0 cursor-pointer"
                  />
                  <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: meta.color }} />
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-[14.5px] text-[var(--tx)]">{__t(meta.label)}</div>
                    <div className="text-[12.5px] text-[var(--tx-faint)]">
                      {cacheCategoryPercent(cat.bytes, totalBytes)}%
                    </div>
                  </div>
                  <span className="font-bold text-[14px] text-[var(--tx)] shrink-0" data-cat-bytes={meta.key}>
                    {formatStorageSize(cat.bytes)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="px-5 pt-1 pb-5 flex flex-col gap-3">
            <GlassButton
              variant="primary"
              size="lg"
              className="w-full justify-center"
              disabled={busy || loading || selectedBytes <= 0}
              onClick={() => void handleClear()}
            >
              {busy && <Spinner size={16} />}
              {__t("Очистить всё {0}", { 0: formatStorageSize(selectedBytes) })}
            </GlassButton>
            <p className="text-[12px] leading-relaxed text-center text-[var(--tx-faint)]">
              {__t("Медиафайлы и стикеры остаются в облаке и скачаются заново при открытии. Переписка, аккаунт и настройки не удаляются.")}</p>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
