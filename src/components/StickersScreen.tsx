import { useEffect, useMemo, useState } from "react";
import * as db from "../lib/db";
import { STICKER_PACKS, isPackInstalled, setPackInstalled, favoriteStickers, toggleFavoriteSticker, packStickers, addRecentSticker, stickerImageSrc, stickerLottieSrc, stickerAnimationClass } from "../lib/stickers";
import { LottieSticker } from "./LottieSticker";
import { useApp } from "../state/store";
import { IconBack, IconSticker } from "./ui";

import { translate as __t } from "../lib/i18n";

/* Экран стикеров: встроенные наборы (эмодзи и SVG), избранное, отправка в выбранный чат. */
export default function StickersScreen({ onClose }: { onClose: () => void }) {
  const { user, chatId, tick, pushToast } = useApp();
  const [, force] = useState(0);
  const [selectedPack, setSelectedPack] = useState<string | null>(null);
  const chats = useMemo(() => (user ? db.listChats(user.id) : []), [user, tick]);
  const chatLabel = (c: db.ChatListItem) => c.type === "direct" ? (c.other ? db.displayName(c.other) : __t("Избранное")) : (c.title || __t("Чат"));
  const [targetChatId, setTargetChatId] = useState<string>(() => chatId || "");
  useEffect(() => {
    if (chatId) setTargetChatId(chatId);
    else if (!targetChatId && chats.length) setTargetChatId(chats[0].id);
  }, [chatId, chats, targetChatId]);

  const togglePack = (packId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setPackInstalled(packId, !isPackInstalled(packId));
    force((v) => v + 1);
  };

  const sendSticker = (emoji: string) => {
    addRecentSticker(emoji);
    const target = targetChatId || chatId;
    if (user && target) {
      db.sendMessage({ chatId: target, senderId: user.id, senderName: user.name, kind: "sticker", text: emoji });
      pushToast("success", __t("Стикер отправлен"));
    } else {
      pushToast("info", __t("Нет чата"), __t("Создайте чат, чтобы отправить стикер"));
    }
  };

  const favorites = favoriteStickers();
  const pack = selectedPack ? STICKER_PACKS.find((p) => p.id === selectedPack) : null;

  return (
    <div className="flex-1 flex flex-col bg-[var(--g-bg)]">
      <header className="flex items-center gap-3 px-5 py-4 border-b border-[var(--g-border)] glass-soft">
        <button onClick={onClose} aria-label={__t("Назад в настройки")} title={__t("Назад в настройки")} className="glass p-2 rounded-lg hover:bg-[var(--g-hover)] cursor-pointer">
          <IconBack size={20} />
        </button>
        <div className="flex-1"><div className="font-medium text-[var(--tx)]">{__t("Стикеры")}</div></div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <div className="px-2">
          <label className="block">
            <span className="block text-[12px] font-medium text-[var(--tx-dim)] mb-1.5">{__t("Отправить стикер в чат")}</span>
            {chats.length > 0 ? (
              <select className="field" value={targetChatId} onChange={(e) => setTargetChatId(e.target.value)}>
                {chats.map((c) => <option key={c.id} value={c.id}>{chatLabel(c)}</option>)}
              </select>
            ) : (
              <div className="text-[12px] text-[var(--tx-faint)]">{__t("У вас пока нет чатов — начните диалог в разделе «Чаты».")}</div>
            )}
          </label>
        </div>
        <div className="space-y-3">
          <div className="flex items-center gap-2 px-2">
            <IconSticker size={18} className="text-[var(--tx-dim)]" />
            <span className="text-[13px] font-medium text-[var(--tx-dim)]">{__t("Наборы стикеров")}</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {STICKER_PACKS.map((p) => (
              <div
                key={p.id}
                onClick={() => setSelectedPack(p.id)}
                className="relative glass-flat p-3 rounded-xl cursor-pointer hover:border-[var(--acc)] control-motion border border-transparent"
              >
                <div className="flex items-center gap-2 mb-2 pr-7 min-w-0">
                  <div className="w-8 h-8 rounded-full bg-[var(--acc)] flex items-center justify-center text-[16px] shrink-0">
                    {p.emoji}
                  </div>
                  <span className="text-[11.5px] leading-tight font-medium text-[var(--tx)] min-w-0 break-words">{__t(p.title)}</span>
                </div>
                <div className="text-[11px] text-[var(--tx-dim)]">
                  {isPackInstalled(p.id) ? __t("Установлен") : __t("Нажмите, чтобы установить")}
                </div>
                <button
                  onClick={(e) => togglePack(p.id, e)}
                  aria-label={isPackInstalled(p.id) ? __t("Убрать набор") : __t("Установить набор")}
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
              <span className="text-[13px] font-medium text-[var(--tx-dim)]">{__t("Стикеры в наборе «")}{__t(pack.title)}»</span>
              <button
                onClick={() => setSelectedPack(null)}
                className="glass px-2 py-1 rounded text-[12px] hover:bg-[var(--g-hover)]"
              >
                {__t("Назад")}</button>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {packStickers(pack.id).map((emoji) => (
                <div
                  key={emoji}
                  role="button"
                  tabIndex={0}
                  onClick={() => sendSticker(emoji)}
                  onKeyDown={(e) => { if (e.key === "Enter") sendSticker(emoji); }}
                  className="sticker-tile relative glass-flat p-2 rounded-lg cursor-pointer hover:bg-[var(--g-hover)] border border-transparent hover:border-[var(--acc)]"
                >
                  <div className="w-10 h-10 mx-auto rounded-lg bg-[var(--g-panel)] flex items-center justify-center">
                    {stickerLottieSrc(emoji)
                      ? <LottieSticker src={stickerLottieSrc(emoji)!} size={36} energyKey="stickersPanel" className="select-none pointer-events-none" />
                      : stickerImageSrc(emoji)
                        ? <img src={stickerImageSrc(emoji)!} alt={__t("Стикер")} className="w-9 h-9 object-contain select-none pointer-events-none" loading="lazy" decoding="async" draggable={false} />
                        : <span className="inline-block text-[26px]">{emoji}</span>}
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); toggleFavoriteSticker(emoji); force((v) => v + 1); }}
                    aria-label={favorites.includes(emoji) ? __t("Убрать из избранного") : __t("В избранное")}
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
