export type HotkeyAction = "search" | "newChat" | "settings" | "nextChat" | "prevChat" | "focusComposer" | "chatSearch" | "help" | "reload";

export const HOTKEY_ACTIONS: Array<{ action: HotkeyAction; label: string; description: string }> = [
  { action: "search", label: "Глобальный поиск", description: "Люди, чаты, группы, каналы и сообщения" },
  { action: "newChat", label: "Новый чат", description: "Открыть окно создания чата, группы или канала" },
  { action: "nextChat", label: "Следующий чат", description: "Перейти к следующему диалогу в списке" },
  { action: "prevChat", label: "Предыдущий чат", description: "Перейти к предыдущему диалогу в списке" },
  { action: "focusComposer", label: "Поле сообщения", description: "Фокус на поле ввода текущего чата" },
  { action: "chatSearch", label: "Поиск в чате", description: "Поиск по сообщениям открытого диалога" },
  { action: "settings", label: "Настройки", description: "Открыть раздел настроек" },
  { action: "help", label: "Справка по клавишам", description: "Показать эту таблицу горячих клавиш" },
  { action: "reload", label: "Перезагрузить мессенджер", description: "Перезагрузить приложение (на телефоне — свайп вниз у верхнего края)" },
];

export const DEFAULT_HOTKEYS: Record<HotkeyAction, string> = {
  search: "Ctrl+K",
  newChat: "Alt+N",
  nextChat: "Alt+ArrowDown",
  prevChat: "Alt+ArrowUp",
  focusComposer: "Alt+M",
  chatSearch: "Ctrl+F",
  settings: "Alt+S",
  help: "Ctrl+/",
  reload: "Ctrl+R",
};

export function normalizeHotkeys(input: unknown): Record<HotkeyAction, string> {
  const src = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const out = { ...DEFAULT_HOTKEYS };
  for (const { action } of HOTKEY_ACTIONS) {
    const value = src[action];
    if (typeof value === "string" && value.trim() && value.length <= 48) out[action] = value.trim();
  }
  return out;
}

/** Комбинация из события клавиатуры в стабильном формате «Ctrl+Alt+Key»
    (использует e.code, поэтому работает и на русской раскладке). */
export function eventToCombo(e: KeyboardEvent): string | null {
  if (["Control", "Alt", "Shift", "Meta", "OS", "CapsLock"].includes(e.key)) return null;
  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Meta");
  const code = e.code || "";
  let key = "";
  if (code.startsWith("Key")) key = code.slice(3);
  else if (code.startsWith("Digit")) key = code.slice(5);
  else if (code === "Slash") key = "/";
  else if (code === "Comma") key = ",";
  else if (code === "Period") key = ".";
  else if (code === "Semicolon") key = ";";
  else if (code === "Quote") key = "'";
  else if (code === "BracketLeft") key = "[";
  else if (code === "BracketRight") key = "]";
  else if (code === "Backslash") key = "\\";
  else if (code === "Backquote") key = "`";
  else if (code === "Minus") key = "-";
  else if (code === "Equal") key = "=";
  else if (code === "Space") key = "Space";
  else if (code === "Enter") key = "Enter";
  else if (code === "Escape") key = "Escape";
  else if (code === "Tab") key = "Tab";
  else if (code.startsWith("Arrow")) key = code;
  else if (/^F\d{1,2}$/.test(code)) key = code;
  else if (e.key && e.key.length === 1) key = e.key.toUpperCase();
  if (!key) return null;
  return [...mods, key].join("+");
}

export function comboMatches(e: KeyboardEvent, combo: string): boolean {
  const actual = eventToCombo(e);
  return !!actual && actual.toLowerCase() === combo.trim().toLowerCase();
}

/** Красивый вывод комбинации для интерфейса (⌘ на macOS не подменяем — бинды общие). */
export function prettyCombo(combo: string): string {
  return combo.split("+").join(" + ");
}

export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable;
}
