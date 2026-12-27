import { useEffect, useMemo, useState } from "react";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { IconBack, IconFolder, IconPlus, IconTrash } from "./ui";

import { translate as __t } from "../lib/i18n";

interface FolderWithChats extends db.ChatFolderRow { chat_ids?: string[] }

/* Экран папок чатов: создание, удаление, добавление/удаление чатов. */
export default function ChatFoldersScreen({ onClose, userId }: { onClose: () => void; userId: string }) {
  const [folders, setFolders] = useState<FolderWithChats[]>([]);
  const [loading, setLoading] = useState(true);
  const [newFolderTitle, setNewFolderTitle] = useState("");
  const [addPick, setAddPick] = useState<Record<string, string>>({});

  const notifyChanged = () => { try { window.dispatchEvent(new CustomEvent("maxandra:folders-changed")); } catch { /* noop */ } };

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await net.apiChatFolders();
        if (!mounted) return;
        setFolders((Array.isArray(res?.folders) ? res.folders : []) as FolderWithChats[]);
      } catch { /* ignored */ } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [userId]);

  const myChats = useMemo(() => db.listChats(userId), [userId]);
  const chatTitle = (id: string) => {
    const c = myChats.find((x) => x.id === id);
    if (!c) return id;
    return c.type === "direct" ? (c.other ? db.displayName(c.other) : __t("Избранное")) : (c.title || __t("Чат"));
  };

  const createFolder = async () => {
    const title = newFolderTitle.trim();
    if (!title) return;
    const id = "folder_" + Date.now() + Math.random().toString(36).slice(2, 6);
    try {
      await net.apiCreateChatFolder({ id, title, emoji: "📁" });
      setNewFolderTitle("");
      setFolders((prev) => [...prev, { id, user_id: userId, title, emoji: "📁", created_at: Date.now(), chat_ids: [] }]);
      notifyChanged();
    } catch { /* ошибка сети — папка не создана */ }
  };

  const deleteFolder = async (id: string) => {
    try {
      await net.apiDeleteChatFolder(id);
      setFolders((prev) => prev.filter((f) => f.id !== id));
      notifyChanged();
    } catch { /* ошибка сети — оставляем папку в списке */ }
  };

  const addChat = async (folderId: string) => {
    const chatId = addPick[folderId];
    if (!chatId) return;
    try {
      await net.apiAddChatToFolder(folderId, chatId);
      setFolders((prev) => prev.map((f) => f.id === folderId && !(f.chat_ids || []).includes(chatId)
        ? { ...f, chat_ids: [...(f.chat_ids || []), chatId] } : f));
      setAddPick((prev) => ({ ...prev, [folderId]: "" }));
      notifyChanged();
    } catch { /* ошибка сети — не меняем локальный список */ }
  };

  const removeChat = async (folderId: string, chatId: string) => {
    try {
      await net.apiRemoveChatFromFolder(folderId, chatId);
      setFolders((prev) => prev.map((f) => f.id === folderId
        ? { ...f, chat_ids: (f.chat_ids || []).filter((c) => c !== chatId) } : f));
      notifyChanged();
    } catch { /* ошибка сети — не меняем локальный список */ }
  };

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} aria-label={__t("Назад в настройки")} title={__t("Назад в настройки")} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)] cursor-pointer">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">{__t("Папки чатов")}</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Создание новой папки */}
        <div className="glass p-4 rounded-xl border border-[var(--g-border)]">
          <div className="flex gap-3">
            <input
              value={newFolderTitle}
              onChange={(e) => setNewFolderTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void createFolder(); }}
              placeholder={__t("Название папки…")}
              className="flex-1 bg-[var(--g-panel)] border border-[var(--g-border)] rounded-lg px-3 py-2 text-[13px] text-[var(--tx)] focus:outline-none focus:border-[var(--acc)]"
            />
            <button onClick={() => void createFolder()} className="glass px-3 py-2 rounded-lg text-[13px] font-medium hover:bg-[var(--g-hover)]">
              {__t("Создать")}</button>
          </div>
          <div className="text-[11px] text-[var(--tx-dim)] mt-1">
            {__t("Организуйте чаты по папкам — в списке чатов появятся вкладки папок.")}</div>
        </div>

        {/* Существующие папки */}
        <div className="space-y-3">
          {loading ? (
            <div className="text-[12px] text-[var(--tx-dim)]">{__t("Загрузка…")}</div>
          ) : folders.length === 0 ? (
            <div className="text-[12px] text-[var(--tx-dim)]">{__t("Нет папок")}</div>
          ) : (
            folders.map((folder) => {
              const inFolder = folder.chat_ids || [];
              const available = myChats.filter((c) => !inFolder.includes(c.id));
              return (
                <div key={folder.id} className="glass p-3 rounded-xl border border-[var(--g-border)] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-[var(--g-panel)] flex items-center justify-center shrink-0">
                        <span className="text-[20px]">{folder.emoji}</span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] font-medium text-[var(--tx)] truncate">{folder.title}</div>
                        <div className="text-[11px] text-[var(--tx-dim)]">{`${__t("Чатов в папке:")} `}{inFolder.length}</div>
                      </div>
                    </div>
                    <button
                      onClick={() => void deleteFolder(folder.id)}
                      aria-label={__t("Удалить папку")}
                      className="glass p-1.5 rounded hover:bg-[var(--g-hover)] text-[var(--tx-dim)] shrink-0"
                    >
                      <IconTrash size={16} />
                    </button>
                  </div>
                  {inFolder.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {inFolder.map((cid) => (
                        <span key={cid} className="glass-flat rounded-full pl-2.5 pr-1 py-1 text-[12px] text-[var(--tx)] inline-flex items-center gap-1 max-w-full">
                          <span className="truncate">{chatTitle(cid)}</span>
                          <button onClick={() => void removeChat(folder.id, cid)} aria-label={__t("Убрать чат из папки")}
                            className="w-4 h-4 rounded-full hover:bg-[var(--g-hover)] text-[11px] leading-none shrink-0">✕</button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <select
                      value={addPick[folder.id] || ""}
                      onChange={(e) => setAddPick({ ...addPick, [folder.id]: e.target.value })}
                      className="flex-1 min-w-0 bg-[var(--g-panel)] border border-[var(--g-border)] rounded-lg px-2 py-1.5 text-[12.5px] text-[var(--tx)]"
                    >
                      <option value="">{__t("Добавить чат…")}</option>
                      {available.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.type === "direct" ? (c.other ? db.displayName(c.other) : __t("Избранное")) : (c.title || __t("Чат"))}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => void addChat(folder.id)}
                      disabled={!addPick[folder.id]}
                      className="glass px-3 py-1.5 rounded-lg text-[12.5px] font-medium hover:bg-[var(--g-hover)] disabled:opacity-40 inline-flex items-center gap-1"
                    >
                      <IconPlus size={14} /> {__t("Добавить")}</button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
