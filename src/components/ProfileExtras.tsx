import { useEffect, useState } from "react";
import * as net from "../lib/net";
import * as router from "../lib/router";
import { Avatar, Spinner } from "./ui";
import { translate as __t } from "../lib/i18n";

/** История аватаров профиля: у владельца — выбор основного, у других — просмотр
 *  (если владелец разрешил показывать все аватарки). */
export function AvatarHistoryStrip({ userId, own, onPick, onView, refreshKey = 0 }: {
  userId: string;
  own: boolean;
  onPick?: (avatar: string) => void;
  onView?: (avatar: string) => void;
  refreshKey?: number;
}) {
  const [avatars, setAvatars] = useState<Array<{ id: string; avatar: string; created_at: number }>>([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!net.isServer() || !userId) { setAvatars([]); return; }
    let alive = true;
    setLoading(true);
    void net.apiUserAvatars(userId).then((r) => {
      if (alive) setAvatars(Array.isArray(r.avatars) ? r.avatars : []);
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [userId, refreshKey]);
  if (!avatars.length && !loading) return null;
  return (
    <div className="w-full mt-2" data-avatar-history>
      <div className="text-[11.5px] font-bold text-[var(--tx-faint)] mb-1.5 text-left">
        {own ? __t("Прошлые аватары — нажмите, чтобы выбрать основным") : __t("Аватары профиля")}
      </div>
      <div className="flex items-center gap-2 overflow-x-auto scroll-slim pb-1">
        {loading && !avatars.length && <Spinner size={18} />}
        {avatars.map((a) => (
          <button key={a.id} type="button"
            onClick={() => { if (own) onPick?.(a.avatar); else onView?.(a.avatar); }}
            title={own ? __t("Сделать основным аватаром") : __t("Открыть фото")}
            aria-label={own ? __t("Выбрать этот аватар основным") : __t("Аватар из истории")}
            className="shrink-0 rounded-full p-0.5 glass-soft hover:border-[var(--acc)] control-motion cursor-pointer">
            <img src={a.avatar} alt="" className="w-11 h-11 rounded-full object-cover block" />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Закреплённый публичный канал в профиле (с учётом приватности). */
export function PinnedChannelCard({ userId, refreshKey = 0 }: { userId: string; refreshKey?: number }) {
  const [channel, setChannel] = useState<net.PinnedChannelInfo | null>(null);
  useEffect(() => {
    if (!net.isServer() || !userId) { setChannel(null); return; }
    let alive = true;
    void net.apiUserPinnedChannel(userId).then((r) => {
      if (alive) setChannel(r.pinnedChannel && r.pinnedChannel.privacy === "public" ? r.pinnedChannel : null);
    }).catch(() => { if (alive) setChannel(null); });
    return () => { alive = false; };
  }, [userId, refreshKey]);
  if (!channel) return null;
  const open = () => {
    if (channel.slug) router.navigate("/channel/" + encodeURIComponent(channel.slug));
    else router.navigate("/chat/" + encodeURIComponent(channel.id));
  };
  return (
    <button type="button" onClick={open} data-pinned-channel={channel.id}
      className="w-full text-left glass rounded-[var(--radius-panel)] p-3.5 flex items-center gap-3 hover:border-[var(--g-border-hi)] control-motion cursor-pointer">
      <Avatar name={channel.title} avatar={channel.avatar} size={52} />
      <span className="min-w-0 flex-1">
        <span className="block text-[11.5px] font-bold text-[var(--acc)]">
          {__t("Канал · {0} {1}", { 0: channel.members, 1: channel.members === 1 ? __t("подписчик") : channel.members < 5 ? __t("подписчика") : __t("подписчиков") })}
        </span>
        <span className="block font-display font-bold text-[15px] text-[var(--tx)] truncate">{channel.title}</span>
        {channel.description && <span className="block text-[12px] text-[var(--tx-dim)] truncate mt-0.5">{channel.description}</span>}
      </span>
      <span className="shrink-0 text-[var(--tx-faint)] text-[18px]">›</span>
    </button>
  );
}
