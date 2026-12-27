import { AnimatePresence, motion } from "framer-motion";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { GlassButton, IconAtSign, IconBell, IconCheck, IconClose, IconFileText, IconMessageCircle, IconPhone, IconUsers, IconSmile, IconShield, IconTrash, useEscapeClose } from "./ui";
import { useI18n } from "../lib/i18n";

import { translate as __t } from "../lib/i18n";

interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  payload: string | Record<string, unknown> | null;
  read: number;
  created_at: number;
}

interface NotificationBellProps {
  count: number;
  notifications: Notification[];
  hasMoreServer?: boolean;
  onLoadMore?: () => Promise<void>;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onOpenChat: (chatId: string) => void;
  onOpenProfile?: (userId: string, username?: string) => void;
}

function getNotificationIcon(type: string) {
  switch (type) {
    case 'message': return <IconMessageCircle size={16} sw={2} />;
    case 'reaction': return <IconSmile size={16} sw={2} />;
    case 'mention': return <IconAtSign size={16} sw={2} />;
    case 'call': return <IconPhone size={16} sw={2} />;
    case 'admin': return <IconShield size={16} sw={2} />;
    case 'contact': return <IconUsers size={16} sw={2} />;
    default: return <IconBell size={16} sw={2} />;
  }
}

function formatTime(ts: number) {
  const diff = Date.now() - ts;
  if (diff < 60000) return __t("только что");
  if (diff < 3600000) return __t("{0} мин назад", { 0: Math.floor(diff / 60000) });
  if (diff < 86400000) return __t("{0} ч назад", { 0: Math.floor(diff / 3600000) });
  const d = new Date(ts);
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
}

function parsePayload(payload: string | Record<string, unknown> | null) {
  if (payload && typeof payload === "object") return payload;
  try {
    return payload ? JSON.parse(payload) : {};
  } catch {
    return {};
  }
}

export function NotificationBell({
  count,
  notifications,
  hasMoreServer = false,
  onLoadMore,
  onMarkRead,
  onMarkAllRead,
  onDelete,
  onClearAll,
  onOpenChat,
  onOpenProfile,
}: NotificationBellProps) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(50);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);

  // Close on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
          bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Close on Escape
  useEscapeClose(open, () => setOpen(false));

  // Pagination: локально показываем по 50, при исчерпании — догружаем с сервера
  const [loadingMore, setLoadingMore] = useState(false);
  const visibleNotifications = useMemo(() => notifications.slice(0, visibleCount), [notifications, visibleCount]);
  const hasLocalMore = notifications.length > visibleCount;
  const hasMore = hasLocalMore || hasMoreServer;
  const loadMore = () => {
    if (hasLocalMore) { setVisibleCount((prev) => prev + 50); return; }
    if (!hasMoreServer || !onLoadMore || loadingMore) return;
    setLoadingMore(true);
    setVisibleCount((prev) => prev + 50);
    void onLoadMore().finally(() => setLoadingMore(false));
  };

  // Group only the currently visible slice so "Load more" actually reveals older items.
  const grouped = useMemo(() => {
    const groups: Record<string, Notification[]> = {};
    for (const n of visibleNotifications) {
      const d = new Date(n.created_at);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push(n);
    }
    return groups;
  }, [visibleNotifications]);

  const dateLabel = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    
    if (date.toDateString() === today.toDateString()) return t('Сегодня');
    if (date.toDateString() === yesterday.toDateString()) return t('Вчера');
    return date.toLocaleDateString(lang === 'en' ? 'en-US' : 'ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  };

  if (!open && count === 0 && notifications.length === 0) {
    return (
      <button ref={bellRef} className="relative p-2 rounded-xl glass-soft hover:bg-[var(--g-hover)] control-motion" onClick={() => setOpen(true)} aria-label={t("Уведомления")}>
        <IconBell size={22} sw={2} className="text-[var(--tx-dim)]" />
      </button>
    );
  }

  return (
    <>
      <button ref={bellRef} className="relative p-2 rounded-xl glass-soft hover:bg-[var(--g-hover)] control-motion" onClick={() => setOpen(!open)} aria-label={t("Уведомления")} aria-expanded={open}>
        <IconBell size={22} sw={2} className="text-[var(--tx)]" />
        {count > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full bg-[var(--acc)] text-[11px] font-bold flex items-center justify-center text-[var(--acc-ink)] px-1.5">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div ref={dropdownRef} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
            className="fixed right-4 top-[64px] z-[60] w-[min(360px,calc(100vw-2rem))] max-h-[80dvh] glass-deep rounded-[var(--radius-panel)] overflow-hidden flex flex-col"
>
            
            {/* Header */}
            <div className="p-4 border-b border-[var(--g-border)]">
              <div className="font-display font-semibold text-[16px] text-[var(--tx)] mb-2.5">{t("Уведомления")}</div>
              <div className="flex flex-wrap items-center gap-2">
                {notifications.some(n => !n.read) && (
                  <GlassButton variant="ghost" size="sm" className="flex-1 min-w-[128px] justify-center whitespace-nowrap" onClick={onMarkAllRead}>
                    <IconCheck size={14} sw={2.5} />
                    <span>{t("Прочитать всё")}</span>
                  </GlassButton>
                )}
                {notifications.length > 0 && (
                  <GlassButton variant="danger" size="sm" className="flex-1 min-w-[110px] justify-center whitespace-nowrap" onClick={onClearAll}>
                    <IconTrash size={14} sw={2.5} />
                    <span>{t("Очистить")}</span>
                  </GlassButton>
                )}
              </div>
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto p-2" style={{ scrollbarWidth: 'thin' }}>
              {Object.keys(grouped).length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center px-6 py-12">
                  <IconBell size={48} sw={1.5} className="text-[var(--tx-faint)] mb-3" />
                  <p className="text-[var(--tx-dim)] text-[14px]">{t("Уведомлений пока нет")}</p>
                  <p className="text-[var(--tx-faint)] text-[12px] mt-1">{t("Здесь появятся сообщения, реакции, звонки и другие события")}</p>
                </div>
              ) : (
                <>
                  {Object.entries(grouped).map(([dateKey, items]) => (
                    <div key={dateKey} className="mb-4">
                      <div className="px-2 py-1 text-[11px] font-semibold text-[var(--tx-faint)]">
                        {dateLabel(dateKey)}
                      </div>
                      {items.map((n) => {
                        const payload = parsePayload(n.payload);
                        return (
                          <motion.div
                            key={n.id}
                            initial={{ opacity: 0, x: -10 }}
                            animate={{ opacity: 1, x: 0 }}
                            className={`relative flex items-start gap-3 p-3 rounded-2xl control-motion cursor-pointer ${
                              !n.read ? 'bg-[var(--g-hover)] border border-[var(--g-border-hi)]' : 'hover:bg-[var(--g-hover)]'
                            }`}
                            onMouseEnter={() => setHoveredId(n.id)}
                            onMouseLeave={() => setHoveredId(null)}
                            onClick={() => {
                              if (!n.read) onMarkRead(n.id);
                              if (payload.chatId) { setOpen(false); onOpenChat(String(payload.chatId)); }
                              else if (payload.userId || payload.username) {
                                setOpen(false);
                                onOpenProfile?.(String(payload.userId || ""), payload.username ? String(payload.username) : undefined);
                              }
                            }}
                          >
                            <div className={`flex-shrink-0 w-9 h-9 rounded-xl flex items-center justify-center ${
                              !n.read ? 'bg-[var(--g-hover)] text-[var(--acc)]' : 'bg-[var(--g-hover)] text-[var(--tx-dim)]'
                            }`}>
                              {getNotificationIcon(n.type)}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex-1 min-w-0">
                                  <p className={`font-semibold text-[13.5px] ${!n.read ? 'text-[var(--tx)]' : 'text-[var(--tx-dim)]'}`}>
                                    {n.title}
                                  </p>
                                  {n.body && (
                                    <p className={`text-[12.5px] ${!n.read ? 'text-[var(--tx-dim)]' : 'text-[var(--tx-faint)]'} mt-0.5 truncate`}>
                                      {n.body}
                                    </p>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 flex-shrink-0">
                                  <span className="text-[11px] text-[var(--tx-faint)] whitespace-nowrap">{formatTime(n.created_at)}</span>
                                  {!n.read && (
                                    <div className="w-2 h-2 rounded-full bg-[var(--acc)]" />
                                  )}
                                </div>
                              </div>
                              {payload.chatId && (
                                <GlassButton variant="ghost" size="sm" className="mt-2" onClick={(e) => {
                                  e.stopPropagation();
                                  if (!n.read) onMarkRead(n.id);
                                  setOpen(false);
                                  onOpenChat(String(payload.chatId));
                                }}>
                                  {t("Открыть чат")}
                                </GlassButton>
                              )}
                              {!payload.chatId && (payload.userId || payload.username) && (
                                <GlassButton variant="ghost" size="sm" className="mt-2" onClick={(e) => {
                                  e.stopPropagation();
                                  if (!n.read) onMarkRead(n.id);
                                  setOpen(false);
                                  onOpenProfile?.(String(payload.userId || ""), payload.username ? String(payload.username) : undefined);
                                }}>
                                  {t("Открыть профиль")}
                                </GlassButton>
                              )}
                            </div>
                            {/* Hover actions */}
                            <AnimatePresence>
                              {hoveredId === n.id && (
                                <motion.div initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                                  {!n.read && (
                                    <button onClick={(e) => { e.stopPropagation(); onMarkRead(n.id); }}
                                      className="p-1.5 rounded-xl glass-soft hover:bg-[var(--g-hover)] control-motion" aria-label={t("Отметить прочитанным")}>
                                      <IconCheck size={14} sw={2.5} className="text-[var(--acc)]" />
                                    </button>
                                  )}
                                  <button onClick={(e) => { e.stopPropagation(); onDelete(n.id); }}
                                    className="p-1.5 rounded-xl glass-soft hover:bg-[var(--g-hover)] control-motion" aria-label={t("Удалить")}>
                                    <IconClose size={14} sw={2.5} className="text-[var(--danger)]" />
                                  </button>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        );
                      })}
                    </div>
                  ))}
                  {hasMore && (
                    <div className="pt-4 text-center">
                      <GlassButton variant="ghost" size="sm" onClick={loadMore} disabled={loadingMore}>
                        {loadingMore ? t("Загрузка…") : hasLocalMore ? `${t("Загрузить ещё")} (${notifications.length - visibleCount})` : t("Загрузить ещё")}
                      </GlassButton>
                    </div>
                  )}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}