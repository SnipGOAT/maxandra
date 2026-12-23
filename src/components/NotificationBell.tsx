import { AnimatePresence, motion } from "framer-motion";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { GlassButton, IconBell, IconClose, IconCheck, IconFileText, IconMessageCircle, IconPhone, IconUsers, IconSmile, IconShield, IconTrash } from "./ui";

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
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  onOpenChat: (chatId: string) => void;
}

function getNotificationIcon(type: string) {
  switch (type) {
    case 'message': return <IconMessageCircle size={16} sw={2} />;
    case 'reaction': return <IconSmile size={16} sw={2} />;
    case 'mention': return <IconAtSign size={16} sw={2} />;
    case 'call': return <IconPhone size={16} sw={2} />;
    case 'admin': return <IconShield size={16} sw={2} />;
    default: return <IconBell size={16} sw={2} />;
  }
}

function formatTime(ts: number) {
  const diff = Date.now() - ts;
  if (diff < 60000) return 'только что';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} мин назад`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} ч назад`;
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

// Need to add IconAtSign for mentions
function IconAtSign({ size = 22, sw = 1.8 }: { size?: number; sw?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="8.2" />
      <path d="M9.5 9.5c0-1.6 1.3-2.9 2.9-2.9s2.9 1.3 2.9 2.9-1.3 2.9-2.9 2.9-2.9-1.3-2.9-2.9Z" />
      <path d="M12 16.5c-2.5 0-4.5-2-4.5-4.5S9.5 7.5 12 7.5s4.5 2 4.5 4.5" />
    </svg>
  );
}

export function NotificationBell({
  count,
  notifications,
  onMarkRead,
  onMarkAllRead,
  onDelete,
  onClearAll,
  onOpenChat,
}: NotificationBellProps) {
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
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    if (open) {
      document.addEventListener('keydown', handleKeyDown);
      return () => document.removeEventListener('keydown', handleKeyDown);
    }
    return undefined;
  }, [open]);

  // Group notifications by date
  const grouped = useMemo(() => {
    const groups: Record<string, Notification[]> = {};
    for (const n of notifications) {
      const d = new Date(n.created_at);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push(n);
    }
    return groups;
  }, [notifications]);

  const dateLabel = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    
    if (date.toDateString() === today.toDateString()) return 'Сегодня';
    if (date.toDateString() === yesterday.toDateString()) return 'Вчера';
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  };

  // Pagination: show limited number of notifications, with "Load more"
  const visibleNotifications = useMemo(() => notifications.slice(0, visibleCount), [notifications, visibleCount]);
  const hasMore = notifications.length > visibleCount;
  const loadMore = () => setVisibleCount((prev) => prev + 50);

  if (!open && count === 0 && notifications.length === 0) {
    return (
      <button ref={bellRef} className="relative p-2 rounded-xl glass-soft hover:bg-[var(--g-hover)] control-motion" onClick={() => setOpen(true)} aria-label="Уведомления">
        <IconBell size={22} sw={2} className="text-[var(--tx-dim)]" />
      </button>
    );
  }

  return (
    <>
      <button ref={bellRef} className="relative p-2 rounded-xl glass-soft hover:bg-[var(--g-hover)] control-motion" onClick={() => setOpen(!open)} aria-label="Уведомления" aria-expanded={open}>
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
              <div className="font-display font-semibold text-[16px] text-[var(--tx)] mb-2.5">Уведомления</div>
              <div className="flex flex-wrap items-center gap-2">
                {notifications.some(n => !n.read) && (
                  <GlassButton variant="ghost" size="sm" className="flex-1 min-w-[128px] justify-center whitespace-nowrap" onClick={onMarkAllRead}>
                    <IconCheck size={14} sw={2.5} />
                    <span>Прочитать всё</span>
                  </GlassButton>
                )}
                {notifications.length > 0 && (
                  <GlassButton variant="danger" size="sm" className="flex-1 min-w-[110px] justify-center whitespace-nowrap" onClick={onClearAll}>
                    <IconTrash size={14} sw={2.5} />
                    <span>Очистить</span>
                  </GlassButton>
                )}
              </div>
            </div>

            {/* List */}
            <div className="flex-1 overflow-y-auto p-2" style={{ scrollbarWidth: 'thin' }}>
              {Object.keys(grouped).length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center px-6 py-12">
                  <IconBell size={48} sw={1.5} className="text-[var(--tx-faint)] mb-3" />
                  <p className="text-[var(--tx-dim)] text-[14px]">Уведомлений пока нет</p>
                  <p className="text-[var(--tx-faint)] text-[12px] mt-1">Здесь появятся сообщения, реакции, звонки и другие события</p>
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
                                  Открыть чат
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
                                      className="p-1.5 rounded-xl glass-soft hover:bg-[var(--g-hover)] control-motion" aria-label="Отметить прочитанным">
                                      <IconCheck size={14} sw={2.5} className="text-[var(--acc)]" />
                                    </button>
                                  )}
                                  <button onClick={(e) => { e.stopPropagation(); onDelete(n.id); }}
                                    className="p-1.5 rounded-xl glass-soft hover:bg-[var(--g-hover)] control-motion" aria-label="Удалить">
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
                      <GlassButton variant="ghost" size="sm" onClick={loadMore}>
                        Загрузить ещё ({notifications.length - visibleCount} осталось)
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