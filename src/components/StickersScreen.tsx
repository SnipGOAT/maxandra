import { useState } from "react";
import * as db from "../lib/db";
import { STICKER_PACKS, isPackInstalled, setPackInstalled, favoriteStickers, toggleFavoriteSticker, packStickers, addRecentSticker } from "../lib/stickers";
import { useApp } from "../state/store";
import { IconBack, IconSticker } from "./ui";

/* Экран стикеров: встроенные наборы эмодзи (работают без сервера), избранное, отправка в открытый чат. */
export default function StickersScreen({ onClose }: { onClose: () => void }) {
  const { user, chatId, pushToast } = useApp();
  const [, force] = useState(0);
  const [selectedPack, setSelectedPack] = useState<string | null>(null);

  const togglePack = (packId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setPackInstalled(packId, !isPackInstalled(packId));
    force((v) => v + 1);
  };

  const sendSticker = (emoji: string) => {
    addRecentSticker(emoji);
    if (user && chatId) {
      db.sendMessage({ chatId, senderId: user.id, senderName: user.name, kind: "sticker", text: emoji });
      onClose();
    } else {
      pushToast("info", "Откройте чат", "Стикер можно отправить только в открытом чате");
    }
  };

  const favorites = favoriteStickers();
  const pack = selectedPack ? STICKER_PACKS.find((p) => p.id === selectedPack) : null;

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)]">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">Стикеры</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="space-y-3">
          <div className="flex items-center gap-2 px-2">
            <IconSticker size={18} className="text-[var(--tx-dim)]" />
            <span className="text-[13px] font-medium text-[var(--tx-dim)]">Наборы стикеров</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {STICKER_PACKS.map((p) => (
              <div
                key={p.id}
                onClick={() => setSelectedPack(p.id)}
                className="relative glass-flat p-3 rounded-xl cursor-pointer hover:border-[var(--acc)] control-motion border border-transparent"
              >
                <div className="flex items-center gap-2 mb-2 pr-7">
                  <div className="w-8 h-8 rounded-full bg-[var(--acc)] flex items-center justify-center text-[16px]">
                    {p.emoji}
                  </div>
                  <span className="text-[12px] font-medium text-[var(--tx)] truncate">{p.title}</span>
                </div>
                <div className="text-[11px] text-[var(--tx-dim)]">
                  {isPackInstalled(p.id) ? "Установлен" : "Нажмите, чтобы установить"}
                </div>
                <button
                  onClick={(e) => togglePack(p.id, e)}
                  aria-label={isPackInstalled(p.id) ? "Убрать набор" : "Установить набор"}
                  className="absolute top-2 right-2 glass-flat w-6 h-6 rounded flex items-center justify-center hover:bg-[var(--g-hover)] text-[13px]"
                >
                  {isPackInstalled(p.id) ? "✕" : "+"}
                </button>
              </div>
            ))}
          </div>
        </div>

        {pack && (
          <div className="space-y-3 pt-4 border-t border-[var(--g-border)]">
            <div className="flex items-center justify-between px-2">
              <span className="text-[13px] font-medium text-[var(--tx-dim)]">Стикеры в наборе «{pack.title}»</span>
              <button
                onClick={() => setSelectedPack(null)}
                className="glass px-2 py-1 rounded text-[12px] hover:bg-[var(--g-hover)]"
              >
                Назад
              </button>
            </div>
            <div className="grid grid-cols-5 sm:grid-cols-8 gap-2">
              {packStickers(pack.id).map((emoji) => (
                <div
                  key={emoji}
                  role="button"
                  tabIndex={0}
                  onClick={() => sendSticker(emoji)}
                  onKeyDown={(e) => { if (e.key === "Enter") sendSticker(emoji); }}
                  className="relative glass-flat p-2 rounded-lg cursor-pointer hover:bg-[var(--g-hover)] border border-transparent hover:border-[var(--acc)]"
                >
                  <div className="w-10 h-10 mx-auto rounded-lg bg-[var(--g-panel)] flex items-center justify-center">
                    <span className="text-[26px]">{emoji}</span>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); toggleFavoriteSticker(emoji); force((v) => v + 1); }}
                    aria-label={favorites.includes(emoji) ? "Убрать из избранного" : "В избранное"}
                    className="absolute -top-1 -right-1 glass-flat p-1 rounded-full hover:bg-[var(--g-hover)] text-[11px]"
                  >
                    {favorites.includes(emoji) ? "★" : "☆"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
