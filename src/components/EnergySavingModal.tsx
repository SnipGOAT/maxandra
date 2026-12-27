import { useState } from "react";
import type { ReactNode } from "react";
import {
  DEFAULT_ENERGY_SAVING,
  normalizeEnergySaving,
  type EnergySavingKey,
  type EnergySavingPrefs,
} from "../lib/energySaving";
import { IconCheck, IconChevronDown, IconCirclePlay, IconClose, IconMessageCircle, IconPhone, IconSmile, IconSticker, MODAL_BACKDROP, ModalPortal, useEscapeClose } from "./ui";

import { translate as __t } from "../lib/i18n";

function EnergySwitch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`liquid-toggle control-motion relative shrink-0 rounded-full cursor-pointer ${checked ? "is-on" : ""}`}
    >
      <span className="liquid-toggle-knob toggle-knob" />
    </button>
  );
}

interface EnergyGroup {
  id: "stickers" | "emoji" | "chat";
  title: string;
  icon: ReactNode;
  items: Array<{ key: EnergySavingKey; label: string }>;
}

const GROUP_ICONS: Record<EnergyGroup["id"], ReactNode> = {
  stickers: <IconSticker size={21} sw={1.7} />,
  emoji: <IconSmile size={21} sw={1.7} />,
  chat: <IconMessageCircle size={21} sw={1.7} />,
};

const GROUPS: EnergyGroup[] = [
  {
    id: "stickers",
    title: "Анимация стикеров",
    icon: GROUP_ICONS.stickers,
    items: [
      { key: "stickersPanel", label: "Автозапуск в панели" },
      { key: "stickersChat", label: "Автозапуск в чатах" },
    ],
  },
  {
    id: "emoji",
    title: "Анимация эмодзи",
    icon: GROUP_ICONS.emoji,
    items: [
      { key: "emojiPanel", label: "Автозапуск в панели" },
      { key: "emojiReactions", label: "Автозапуск в меню реакций" },
      { key: "emojiMessages", label: "Автозапуск в сообщениях" },
      { key: "emojiStatuses", label: "Автозапуск в статусах" },
    ],
  },
  {
    id: "chat",
    title: "Анимации в чатах",
    icon: GROUP_ICONS.chat,
    items: [
      { key: "chatWallpapers", label: "Вращение обоев" },
      { key: "chatSpoiler", label: "Анимация спойлера" },
      { key: "chatMessageEffects", label: "Эффекты сообщений" },
      { key: "chatAnimatedAvatars", label: "Анимированные аватары" },
    ],
  },
];

const SINGLES: Array<{ key: EnergySavingKey; label: string; icon: ReactNode }> = [
  {
    key: "calls",
    label: "Анимации звонков",
    icon: <IconPhone size={21} sw={1.7} />,
  },
  {
    key: "interfaceAnimations",
    label: "Анимации интерфейса",
    icon: <IconCirclePlay size={21} sw={1.7} />,
  },
];

export default function EnergySavingModal({ initial, onSave, onClose }: {
  initial?: Partial<EnergySavingPrefs> | null;
  onSave: (next: EnergySavingPrefs) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<EnergySavingPrefs>(() => normalizeEnergySaving(initial ?? DEFAULT_ENERGY_SAVING));
  const [expanded, setExpanded] = useState<Record<EnergyGroup["id"], boolean>>({ stickers: true, emoji: true, chat: true });
  useEscapeClose(true, onClose);

  const setKey = (key: EnergySavingKey, value: boolean) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };
  const setGroup = (group: EnergyGroup, value: boolean) => {
    setDraft((prev) => {
      const next = { ...prev };
      for (const item of group.items) next[item.key] = value;
      return next;
    });
  };

  const allOff = Object.values(draft).every((v) => !v);
  const toggleAll = () => {
    const next = { ...draft };
    for (const key of Object.keys(next) as EnergySavingKey[]) next[key] = allOff;
    setDraft(next);
  };

  return (
    <ModalPortal>
      <div
        className="screen-fade fixed inset-0 z-[85] flex items-end sm:items-center justify-center sm:p-4"
        style={MODAL_BACKDROP}
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="energy-saving-title"
          onClick={(e) => e.stopPropagation()}
          className="energy-modal glass-panel rounded-t-[24px] sm:rounded-[var(--radius-panel)] w-full sm:max-w-[430px] max-h-[94dvh] sm:max-h-[92dvh] flex flex-col overflow-hidden"
        >
          <div className="flex-1 min-h-0 overflow-y-auto scroll-slim px-3.5 pt-4 pb-2">
            <div className="flex items-center justify-between gap-3 px-1.5">
              <h2 id="energy-saving-title" className="font-display font-bold text-[19px] text-[var(--tx)]">{__t("Энергосбережение")}</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label={__t("Закрыть настройку энергосбережения")}
                className="sm:hidden p-2 -mr-1 rounded-full text-[var(--tx-dim)] hover:text-[var(--tx)] control-motion cursor-pointer"
              >
                <IconClose size={18} />
              </button>
            </div>
            <div className="px-1.5 mt-3 flex items-center justify-between gap-3">
              <span className="text-[13px] font-bold text-[var(--acc)]">{__t("Параметры энергосбережения")}</span>
              <button
                type="button"
                onClick={toggleAll}
                className="text-[11.5px] font-bold text-[var(--tx-dim)] hover:text-[var(--acc)] px-2 py-1 rounded-lg hover:bg-[var(--g-hover)] control-motion cursor-pointer"
              >
                {allOff ? __t("Включить все") : __t("Выключить все")}
              </button>
            </div>

            <div className="mt-1.5 space-y-0.5">
              {GROUPS.map((group) => {
                const onCount = group.items.filter((item) => draft[item.key]).length;
                const allOn = onCount === group.items.length;
                const isOpen = expanded[group.id];
                return (
                  <div key={group.id}>
                    <div className={`flex items-center gap-1 rounded-xl control-motion ${isOpen ? "bg-[var(--g-hover)]" : ""}`}>
                      <button
                        type="button"
                        onClick={() => setExpanded((prev) => ({ ...prev, [group.id]: !prev[group.id] }))}
                        aria-expanded={isOpen}
                        aria-label={__t("{0}: включено {1} из {2}. {3}", { 0: __t(group.title), 1: onCount, 2: group.items.length, 3: isOpen ? __t("Свернуть") : __t("Развернуть") })}
                        className="flex-1 min-w-0 flex items-center gap-2.5 px-2 py-2.5 text-left cursor-pointer rounded-xl"
                      >
                        <span className="text-[var(--tx-dim)] shrink-0">{group.icon}</span>
                        <span className="text-[14px] font-semibold text-[var(--tx)] truncate">{__t(group.title)}</span>
                        <span className="text-[12px] font-bold text-[var(--tx-dim)] tabular-nums shrink-0">{onCount}/{group.items.length}</span>
                        <IconChevronDown size={16} className={`shrink-0 text-[var(--tx-dim)] control-motion ${isOpen ? "rotate-180" : ""}`} />
                      </button>
                      <EnergySwitch
                        checked={allOn}
                        onChange={(v) => setGroup(group, v)}
                        label={__t("{0}: все анимации", { 0: __t(group.title) })}
                      />
                      <span className="w-1.5 shrink-0" />
                    </div>
                    {isOpen && (
                      <div className="py-0.5">
                        {group.items.map((item) => {
                          const on = draft[item.key];
                          return (
                            <button
                              key={item.key}
                              type="button"
                              role="checkbox"
                              aria-checked={on}
                              onClick={() => setKey(item.key, !on)}
                              className="w-full flex items-center gap-3 pl-[46px] pr-3 py-2 text-left rounded-xl hover:bg-[var(--g-hover)] control-motion cursor-pointer"
                            >
                              <span
                                className={`w-[23px] h-[23px] rounded-full flex items-center justify-center shrink-0 border ${on ? "bg-[var(--acc)] border-transparent text-[var(--acc-ink)]" : "border-[var(--g-border-hi)] text-transparent"}`}
                                aria-hidden="true"
                              >
                                <IconCheck size={14} sw={2.8} />
                              </span>
                              <span className={`text-[14px] ${on ? "text-[var(--tx)]" : "text-[var(--tx-dim)]"}`}>{__t(item.label)}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {SINGLES.map((row) => (
                <div key={row.key} className="flex items-center gap-2.5 px-2 py-2">
                  <span className="text-[var(--tx-dim)] shrink-0">{row.icon}</span>
                  <span className="flex-1 min-w-0 text-[14px] font-semibold text-[var(--tx)]">{__t(row.label)}</span>
                  <EnergySwitch
                    checked={draft[row.key]}
                    onChange={(v) => setKey(row.key, v)}
                    label={__t(row.label)}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="shrink-0 flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--g-border)]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-[14px] font-bold text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer"
            >
              {__t("Отмена")}</button>
            <button
              type="button"
              onClick={() => onSave(normalizeEnergySaving(draft))}
              className="px-4 py-2 rounded-xl text-[14px] font-bold text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer"
            >
              {__t("Сохранить")}</button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
