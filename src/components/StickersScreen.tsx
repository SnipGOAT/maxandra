import { useEffect, useState } from "react";
import * as db from "../lib/db";
import * as net from "../lib/net";
import { useApp } from "../state/store";
import { IconBack, IconClose, IconPlus, IconSticker, IconTrash, IconBan } from "./ui";

/* Экран управления стикерами: пакеты, установка/удаление, избранное, недавние. */
export default function StickersScreen({ onClose }: { onClose: () => void }) {
  const { user, chatId, pushToast } = useApp();
  const [packs, setPacks] = useState<db.StickerPackRow[]>([]);
  const [installed, setInstalled] = useState<string[]>([]);
  const [selectedPack, setSelectedPack] = useState<string | null>(null);
  const [packStickers, setPackStickers] = useState<db.StickerRow[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [pRes, iRes] = await Promise.all([net.apiStickerPacks(), net.apiInstalledStickerPacks()]);
        if (!mounted) return;
        setPacks((Array.isArray(pRes?.packs) ? pRes.packs : []) as db.StickerPackRow[]);
        setInstalled((Array.isArray(iRes?.packs) ? iRes.packs : []).map((p: any) => p.id));
      } catch { /* ignored */ } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!selectedPack) return;
    let mounted = true;
    (async () => {
      try {
        const sRes = await net.apiStickerPackStickers(selectedPack);
        if (!mounted) return;
        setPackStickers((Array.isArray(sRes?.stickers) ? sRes.stickers : []) as db.StickerRow[]);
      } catch { /* ignored */ }
    })();
    return () => { mounted = false; };
  }, [selectedPack]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const fRes = await net.apiFavoriteStickers();
        if (!mounted) return;
        setFavorites((Array.isArray(fRes?.stickers) ? fRes.stickers : []).map((s: any) => s.id));
      } catch { /* ignored */ }
    })();
    return () => { mounted = false; };
  }, []);

  const isInstalled = (packId: string) => installed.includes(packId);
  const isFavorite = (stickerId: string) => favorites.includes(stickerId);

  const togglePack = async (packId: string) => {
    if (isInstalled(packId)) {
      await net.apiUninstallStickerPack(packId);
      setInstalled(installed.filter((id) => id !== packId));
    } else {
      await net.apiInstallStickerPack(packId);
      setInstalled([...installed, packId]);
    }
  };

  const toggleFavorite = async (stickerId: string) => {
    if (isFavorite(stickerId)) {
      await net.apiRemoveFavoriteSticker(stickerId);
      setFavorites(favorites.filter((id) => id !== stickerId));
    } else {
      await net.apiAddFavoriteSticker(stickerId);
      setFavorites([...favorites, stickerId]);
    }
  };

  const sendSticker = async (sticker: db.StickerRow) => {
    await net.apiAddRecentSticker(sticker.id).catch(() => {});
    if (user && chatId) {
      db.sendMessage({ chatId, senderId: user.id, senderName: user.name, kind: "sticker", text: sticker.emoji || "✨" });
      onClose();
    } else {
      pushToast("info", "Откройте чат", "Стикер можно отправить только в открытом чате");
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)]">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">Стикеры</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Пакеты стикеров */}
        <div className="space-y-3">
          <div className="flex items-center gap-2 px-2">
            <IconSticker size={18} className="text-[var(--tx-dim)]" />
            <span className="text-[13px] font-medium text-[var(--tx-dim)]">Пакеты стикеров</span>
          </div>
          <div className="grid grid-cols-4 gap-3">
            {packs.map((pack) => (
              <div
                key={pack.id}
                onClick={() => setSelectedPack(pack.id)}
                className="glass-flat p-3 rounded-xl cursor-pointer hover:border-[var(--acc)] transition-colors border border-transparent"
              >
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-8 h-8 rounded-full bg-[var(--acc)] flex items-center justify-center">
                    <IconSticker size={14} className="text-white" />
                  </div>
                  <span className="text-[12px] font-medium text-[var(--tx)]">{pack.title}</span>
                </div>
                <div className="text-[11px] text-[var(--tx-dim)]">
                  {isInstalled(pack.id) ? "Установлен" : "Нажмите, чтобы установить"}
                </div>
                <button
                  onClick={(e) => { e.stopPropagation(); togglePack(pack.id); }}
                  className="absolute top-2 right-2 glass-flat p-1.5 rounded hover:bg-red/10"
                >
                  {isInstalled(pack.id) ? "✕" : "+"}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Выбранный пакет: стикеры */}
        {selectedPack && packStickers.length > 0 && (
          <div className="space-y-3 pt-4 border-t border-[var(--g-border)]">
            <div className="flex items-center justify-between px-2">
              <span className="text-[13px] font-medium text-[var(--tx-dim)]">Стикеры в пакете</span>
              <button
                onClick={() => setSelectedPack(null)}
                className="glass px-2 py-1 rounded text-[12px] hover:bg-[var(--g-hover)]"
              >
                Назад к пакетам
              </button>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {packStickers.map((sticker) => (
                <div
                  key={sticker.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => void sendSticker(sticker)}
                  onKeyDown={(e) => { if (e.key === "Enter") void sendSticker(sticker); }}
                  className="relative glass-flat p-2 rounded-lg cursor-pointer hover:bg-[var(--g-hover)] border border-transparent hover:border-[var(--acc)]"
                >
                  <div className="w-10 h-10 rounded-lg bg-[var(--g-panel)] flex items-center justify-center overflow-hidden">
                    <span className="text-[24px]">{sticker.emoji}</span>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); void toggleFavorite(sticker.id); }}
                    aria-label={isFavorite(sticker.id) ? "Убрать из избранного" : "В избранное"}
                    className="absolute -top-1 -right-1 glass-flat p-1 rounded-full hover:bg-red/10"
                  >
                    {isFavorite(sticker.id) ? "★" : "☆"}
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
