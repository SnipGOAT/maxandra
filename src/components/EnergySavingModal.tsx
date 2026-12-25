import { useState } from "react";
import type { ReactNode } from "react";
import {
  DEFAULT_ENERGY_SAVING,
  normalizeEnergySaving,
  type EnergySavingKey,
  type EnergySavingPrefs,
} from "../lib/energySaving";
import { IconCheck, IconClose, MODAL_BACKDROP, ModalPortal, useEscapeClose } from "./ui";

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
  stickers: (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.2" y="3.2" width="17.6" height="17.6" rx="4" /><circle cx="9" cy="10" r="1.1" fill="currentColor" stroke="none" /><circle cx="15" cy="10" r="1.1" fill="currentColor" stroke="none" /><path d="M8.5 14.2c1.8 2 5.2 2 7 0" />
    </svg>
  ),
  emoji: (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" /><circle cx="9" cy="10" r="1.1" fill="currentColor" stroke="none" /><circle cx="15" cy="10" r="1.1" fill="currentColor" stroke="none" /><path d="M8.3 14.3c1.9 2.3 5.5 2.3 7.4 0" />
    </svg>
  ),
  chat: (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 11.5a7.5 7.5 0 0 1-10.8 6.7L4 19.5l1.3-4.8A7.5 7.5 0 1 1 20 11.5Z" />
    </svg>
  ),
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
    icon: (
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21.5 16.6v2.7a2 2 0 0 1-2.2 2 19.6 19.6 0 0 1-8.5-3 19.3 19.3 0 0 1-6-6 19.6 19.6 0 0 1-3-8.6 2 2 0 0 1 2-2.2h2.7a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L7.6 10a16 16 0 0 0 6 6l1.1-1.1a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 2 1.7Z" />
      </svg>
    ),
  },
  {
    key: "interfaceAnimations",
    label: "Анимации интерфейса",
    icon: (
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" /><path d="m10 8.5 5 3.5-5 3.5Z" />
      </svg>
    ),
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
              <h2 id="energy-saving-title" className="font-display font-bold text-[19px] text-[var(--tx)]">Энергосбережение</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Закрыть настройку энергосбережения"
                className="sm:hidden p-2 -mr-1 rounded-full text-[var(--tx-dim)] hover:text-[var(--tx)] control-motion cursor-pointer"
              >
                <IconClose size={18} />
              </button>
            </div>
            <div className="px-1.5 mt-3 flex items-center justify-between gap-3">
              <span className="text-[13px] font-bold text-[var(--acc)]">Параметры энергосбережения</span>
              <button
                type="button"
                onClick={toggleAll}
                className="text-[11.5px] font-bold text-[var(--tx-dim)] hover:text-[var(--acc)] px-2 py-1 rounded-lg hover:bg-[var(--g-hover)] control-motion cursor-pointer"
              >
                {allOff ? "Включить все" : "Выключить все"}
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
                        aria-label={`${group.title}: включено ${onCount} из ${group.items.length}. ${isOpen ? "Свернуть" : "Развернуть"}`}
                        className="flex-1 min-w-0 flex items-center gap-2.5 px-2 py-2.5 text-left cursor-pointer rounded-xl"
                      >
                        <span className="text-[var(--tx-dim)] shrink-0">{group.icon}</span>
                        <span className="text-[14px] font-semibold text-[var(--tx)] truncate">{group.title}</span>
                        <span className="text-[12px] font-bold text-[var(--tx-dim)] tabular-nums shrink-0">{onCount}/{group.items.length}</span>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                          strokeLinecap="round" strokeLinejoin="round"
                          className={`shrink-0 text-[var(--tx-dim)] control-motion ${isOpen ? "rotate-180" : ""}`}>
                          <path d="m6 15 6-6 6 6" />
                        </svg>
                      </button>
                      <EnergySwitch
                        checked={allOn}
                        onChange={(v) => setGroup(group, v)}
                        label={`${group.title}: все анимации`}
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
                              <span className={`text-[14px] ${on ? "text-[var(--tx)]" : "text-[var(--tx-dim)]"}`}>{item.label}</span>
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
                  <span className="flex-1 min-w-0 text-[14px] font-semibold text-[var(--tx)]">{row.label}</span>
                  <EnergySwitch
                    checked={draft[row.key]}
                    onChange={(v) => setKey(row.key, v)}
                    label={row.label}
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
              Отмена
            </button>
            <button
              type="button"
              onClick={() => onSave(normalizeEnergySaving(draft))}
              className="px-4 py-2 rounded-xl text-[14px] font-bold text-[var(--acc)] hover:bg-[var(--g-hover)] control-motion cursor-pointer"
            >
              Сохранить
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
