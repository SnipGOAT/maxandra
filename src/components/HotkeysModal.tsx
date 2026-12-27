import { useEffect, useMemo, useState } from "react";
import { useApp } from "../state/store";
import { ModalShell } from "./ChatParts";
import { GlassButton } from "./ui";
import { DEFAULT_HOTKEYS, HOTKEY_ACTIONS, comboMatches, eventToCombo, normalizeHotkeys, prettyCombo, type HotkeyAction } from "../lib/hotkeys";

import { translate as __t } from "../lib/i18n";

/** Справка по горячим клавишам (открывается по Ctrl+/ или из настроек). */
export function HotkeysHelpModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings } = useApp();
  const enabled = settings.prefs.hotkeysEnabled !== false;
  const map = normalizeHotkeys(settings.prefs.hotkeys);
  if (!open) return null;
  return (
    <ModalShell onClose={onClose} width={430}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="font-display font-bold text-[17px] text-[var(--tx)]">{__t("Горячие клавиши")}</div>
        <span className="text-[11px] font-bold text-[var(--tx-faint)]">{enabled ? __t("Включены") : __t("Выключены в настройках")}</span>
      </div>
      <p className="text-[12.5px] text-[var(--tx-dim)] mb-3 leading-relaxed">
        {__t("Работают на компьютере с физической клавиатурой. Изменить комбинации или выключить их можно в разделе «Настройки → Горячие клавиши».")}</p>
      <div className="glass-flat rounded-2xl overflow-hidden">
        {HOTKEY_ACTIONS.map(({ action, label, description }, i) => (
          <div key={action} className={`flex items-center gap-3 px-3.5 py-2.5 ${i ? "border-t border-[var(--g-border)]" : ""}`}>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-bold text-[var(--tx)]">{__t(label)}</span>
              <span className="block text-[11.5px] text-[var(--tx-faint)] leading-snug">{__t(description)}</span>
            </span>
            <kbd className="shrink-0 rounded-lg px-2 py-1 text-[11.5px] font-bold text-[var(--acc)] bg-[var(--g-hover)] border border-[var(--g-border)]">{prettyCombo(map[action])}</kbd>
          </div>
        ))}
      </div>
      <div className="mt-3 text-[12px] text-[var(--tx-faint)] leading-relaxed">
        <div><kbd className="font-bold text-[var(--tx-dim)]">Enter</kbd> {`${__t("— отправить сообщение (настраивается в «Чаты»),")} `}<kbd className="font-bold text-[var(--tx-dim)]">Shift + Enter</kbd> {__t("— перенос строки.")}</div>
        <div><kbd className="font-bold text-[var(--tx-dim)]">Esc</kbd> {`${__t("— закрыть окно, меню или поиск.")} `}<kbd className="font-bold text-[var(--tx-dim)]">{__t("ПКМ")}</kbd> {__t("— контекстное меню сообщения или чата.")}</div>
      </div>
    </ModalShell>
  );
}

/** Редактор горячих клавиш: запись новой комбинации, сброс, вкл/выкл. */
export function HotkeysSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, updateSettings } = useApp();
  const saved = useMemo(() => normalizeHotkeys(settings.prefs.hotkeys), [settings.prefs.hotkeys]);
  const [map, setMap] = useState(saved);
  const [recording, setRecording] = useState<HotkeyAction | null>(null);
  const [hint, setHint] = useState("");
  const enabled = settings.prefs.hotkeysEnabled !== false;

  useEffect(() => { if (open) { setMap(saved); setRecording(null); setHint(""); } }, [open, saved]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (recording) { e.preventDefault(); e.stopPropagation(); setRecording(null); setHint(""); }
        return;
      }
      if (!recording) return;
      e.preventDefault();
      e.stopPropagation();
      const combo = eventToCombo(e);
      if (!combo) return;
      const hasMod = combo.includes("+");
      const isFn = /^F\d{1,2}$/.test(combo);
      if (!hasMod && !isFn) {
        setHint(__t("Добавьте Ctrl, Alt или Shift к клавише (или используйте F1–F12)."));
        return;
      }
      setMap((prev) => {
        const next = { ...prev };
        const old = next[recording];
        for (const { action } of HOTKEY_ACTIONS) if (action !== recording && next[action].toLowerCase() === combo.toLowerCase()) next[action] = old;
        next[recording] = combo;
        return next;
      });
      setRecording(null);
      setHint("");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, recording]);

  if (!open) return null;
  const save = () => {
    updateSettings({ ...settings, prefs: { ...settings.prefs, hotkeys: map } });
    onClose();
  };
  return (
    <ModalShell onClose={() => { setRecording(null); onClose(); }} width={440}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="font-display font-bold text-[17px] text-[var(--tx)]">{__t("Настройка горячих клавиш")}</div>
      </div>
      <p className="text-[12.5px] text-[var(--tx-dim)] mb-3 leading-relaxed">
        {__t("Нажмите «Изменить» и введите новую комбинацию. Клавиши работают в любой раскладке (учитывается физическая клавиша).")}</p>
      <div className="glass-flat rounded-2xl overflow-hidden mb-3">
        {HOTKEY_ACTIONS.map(({ action, label }, i) => (
          <div key={action} className={`flex items-center gap-2.5 px-3.5 py-2.5 ${i ? "border-t border-[var(--g-border)]" : ""}`}>
            <span className="min-w-0 flex-1 text-[13px] font-bold text-[var(--tx)]">{__t(label)}</span>
            <kbd className={`shrink-0 rounded-lg px-2 py-1 text-[11.5px] font-bold border ${recording === action ? "border-[var(--acc)] text-[var(--acc)] bg-[var(--g-hover)]" : "border-[var(--g-border)] text-[var(--tx-dim)] bg-[var(--g-hover)]"}`}>
              {recording === action ? __t("Нажмите клавиши…") : prettyCombo(map[action])}
            </kbd>
            <GlassButton variant="soft" size="sm" onClick={() => { setRecording(recording === action ? null : action); setHint(""); }}>
              {recording === action ? __t("Отмена") : __t("Изменить")}
            </GlassButton>
          </div>
        ))}
      </div>
      {hint && <div className="text-[12px] font-semibold text-[var(--danger)] mb-2">{hint}</div>}
      {!enabled && <div className="text-[12px] font-semibold text-[var(--warning)] mb-2">{__t("Горячие клавиши сейчас выключены — включите переключатель в разделе «Горячие клавиши».")}</div>}
      <div className="flex flex-wrap gap-2">
        <GlassButton variant="primary" size="md" className="flex-1" onClick={save}>{__t("Сохранить")}</GlassButton>
        <GlassButton variant="soft" size="md" onClick={() => { setMap({ ...DEFAULT_HOTKEYS }); setRecording(null); setHint(""); }}>{__t("Сбросить")}</GlassButton>
      </div>
    </ModalShell>
  );
}

/** Быстрая проверка конфликтов для тестов/отладки. */
export function hotkeyMatchesEventForAction(combo: string, e: KeyboardEvent): boolean {
  return comboMatches(e, combo);
}
