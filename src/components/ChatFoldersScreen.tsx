import { useEffect, useState } from "react";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { IconBack, IconFolder, IconPlus, IconTrash } from "./ui";

/* Экран папок чатов: создание, редактирование, добавление/удаление чатов. */
export default function ChatFoldersScreen({ onClose, userId }: { onClose: () => void; userId: string }) {
  const [folders, setFolders] = useState<db.ChatFolderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [newFolderTitle, setNewFolderTitle] = useState("");

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await net.apiChatFolders();
        if (!mounted) return;
        setFolders((Array.isArray(res?.folders) ? res.folders : []) as db.ChatFolderRow[]);
      } catch { /* ignored */ } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [userId]);

  const createFolder = async () => {
    const title = newFolderTitle.trim();
    if (!title) return;
    const id = "folder_" + Date.now();
    await net.apiCreateChatFolder({ id, title, emoji: "📁" });
    setNewFolderTitle("");
    setFolders([...folders, { id, user_id: userId, title, emoji: "📁", created_at: Date.now() }]);
  };

  const deleteFolder = async (id: string) => {
    await net.apiDeleteChatFolder(id);
    setFolders(folders.filter((f) => f.id !== id));
  };

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)]">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">Папки чатов</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Создание новой папки */}
        <div className="glass p-4 rounded-xl border border-[var(--g-border)]">
          <div className="flex gap-3">
            <input
              value={newFolderTitle}
              onChange={(e) => setNewFolderTitle(e.target.value)}
              placeholder="Название папки…"
              className="flex-1 bg-[var(--g-panel)] border border-[var(--g-border)] rounded-lg px-3 py-2 text-[13px] text-[var(--tx)] focus:outline-none focus:border-[var(--acc)]"
            />
            <button onClick={createFolder} className="glass px-3 py-2 rounded-lg text-[13px] font-medium hover:bg-[var(--g-hover)]">
              Создать
            </button>
          </div>
          <div className="text-[11px] text-[var(--tx-dim)] mt-1">
            Организуйте чаты по папкам для быстрой навигации.
          </div>
        </div>

        {/* Существующие папки */}
        <div className="space-y-2">
          {folders.length === 0 ? (
            <div className="text-[12px] text-[var(--tx-dim)]">Нет папок</div>
          ) : (
            folders.map((folder) => (
              <div
                key={folder.id}
                className="glass p-3 rounded-xl flex items-center justify-between border border-[var(--g-border)]"
              >
                <div className="flex items-center gap-3 flex-1">
                  <div className="w-8 h-8 rounded-lg bg-[var(--g-panel)] flex items-center justify-center">
                    <span className="text-[20px]">{folder.emoji}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-medium text-[var(--tx)] truncate">{folder.title}</div>
                    <div className="text-[11px] text-[var(--tx-dim)]">Папка чатов</div>
                  </div>
                </div>
                <button
                  onClick={() => deleteFolder(folder.id)}
                  className="glass p-1.5 rounded hover:bg-red/10 text-[var(--tx-dim)]"
                >
                  <IconTrash size={16} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
