/* Нативное меню верхнего уровня для desktop-приложения (Tauri Windows/macOS/Linux):
   Файл, Правка, Вид, Помощь + настройки/перезагрузка/поиск. Веб-версия не затрагивается. */
const isTauri = () => typeof window !== "undefined" && (("__TAURI_INTERNALS__" in window) || ("__TAURI__" in window));

let initialized = false;
let menuPromise: Promise<void> | null = null;
// Держим ссылки, чтобы JS-ресурсы меню не собрал GC.
const keepAlive: unknown[] = [];

const emit = (name: string) => { try { window.dispatchEvent(new Event(name)); } catch { /* noop */ } };
const quitApp = () => {
  void import("@tauri-apps/plugin-process").then((m) => m.exit(0)).catch(() => {
    void import("@tauri-apps/api/window").then((m) => m.getCurrentWindow().close()).catch(() => undefined);
  });
};

async function buildMenu(): Promise<void> {
  const { Menu, Submenu, MenuItem, PredefinedMenuItem } = await import("@tauri-apps/api/menu");
  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "");
  const sep = async () => PredefinedMenuItem.new({ item: "Separator" });

  const about = await PredefinedMenuItem.new({ item: { About: null }, text: "О программе MAXandra" });
  const settings = await MenuItem.new({ id: "settings", text: "Настройки…", accelerator: "CmdOrCtrl+,", action: () => emit("maxandra:menu-settings") });
  const newChat = await MenuItem.new({ id: "new-chat", text: "Новый чат", accelerator: "Alt+N", action: () => emit("maxandra:menu-new-chat") });
  const search = await MenuItem.new({ id: "search", text: "Глобальный поиск", accelerator: "CmdOrCtrl+K", action: () => emit("maxandra:open-search") });
  const chatSearch = await MenuItem.new({ id: "chat-search", text: "Поиск в чате", accelerator: "CmdOrCtrl+F", action: () => emit("maxandra:chat-search") });
  const reload = await MenuItem.new({ id: "reload", text: "Перезагрузить мессенджер", accelerator: "CmdOrCtrl+R", action: () => emit("maxandra:menu-reload") });
  const hotkeys = await MenuItem.new({ id: "hotkeys", text: "Горячие клавиши", accelerator: "CmdOrCtrl+/", action: () => emit("maxandra:menu-hotkeys") });
  const updates = await MenuItem.new({ id: "updates", text: "Проверить обновления", action: () => emit("maxandra:check-update") });
  const quit = await MenuItem.new({ id: "quit", text: "Выйти из MAXandra", action: quitApp });

  const appItems = [about, await sep(), settings, await sep()];
  if (isMac) {
    const hide = await PredefinedMenuItem.new({ item: "Hide", text: "Скрыть MAXandra" });
    const hideOthers = await PredefinedMenuItem.new({ item: "HideOthers", text: "Скрыть остальные" });
    const showAll = await PredefinedMenuItem.new({ item: "ShowAll", text: "Показать все" });
    appItems.push(hide, hideOthers, showAll, await sep());
  }
  appItems.push(quit);
  const appMenu = await Submenu.new({ text: "MAXandra", items: appItems });

  const fileMenu = await Submenu.new({ text: "Файл", items: [newChat] });

  const editItems = [];
  if (isMac) {
    const undo = await PredefinedMenuItem.new({ item: "Undo", text: "Отменить" });
    const redo = await PredefinedMenuItem.new({ item: "Redo", text: "Повторить" });
    editItems.push(undo, redo, await sep());
  }
  const cut = await PredefinedMenuItem.new({ item: "Cut", text: "Вырезать" });
  const copy = await PredefinedMenuItem.new({ item: "Copy", text: "Копировать" });
  const paste = await PredefinedMenuItem.new({ item: "Paste", text: "Вставить" });
  const selectAll = await PredefinedMenuItem.new({ item: "SelectAll", text: "Выделить всё" });
  editItems.push(cut, copy, paste, selectAll);
  const editMenu = await Submenu.new({ text: "Правка", items: editItems });

  const viewMenu = await Submenu.new({ text: "Вид", items: [search, chatSearch, await sep(), reload] });
  const helpMenu = await Submenu.new({ text: "Помощь", items: [hotkeys, updates] });

  const menu = await Menu.new({ items: [appMenu, fileMenu, editMenu, viewMenu, helpMenu] });
  keepAlive.push(menu, appMenu, fileMenu, editMenu, viewMenu, helpMenu);
  if (isMac) {
    const prev = await menu.setAsAppMenu();
    if (prev) keepAlive.push(prev);
  } else {
    const prev = await menu.setAsWindowMenu();
    if (prev) keepAlive.push(prev);
  }
}

/** Вызывать один раз при старте desktop-приложения; в браузере/на мобильном — no-op. */
export function initNativeAppMenu(): Promise<void> {
  if (!isTauri() || initialized) return menuPromise ?? Promise.resolve();
  initialized = true;
  menuPromise = buildMenu().catch((err) => {
    console.warn("[native-menu] init failed:", err);
  });
  return menuPromise;
}
