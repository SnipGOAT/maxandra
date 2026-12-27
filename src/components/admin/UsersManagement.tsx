import { useEffect, useRef, useState } from "react";
import * as net from "../../lib/net";
import { useApp } from "../../state/store";
import { useRoute } from "../../lib/router";
import {
  AdminBadge,
  AdminButton,
  AdminCard,
  AdminEmpty,
  AdminError,
  AdminLoading,
  AdminPageHeader,
  AdminTable,
  adminDate,
  adminNum,
} from "./AdminUI";
import { IconBan, IconClose, IconEye, IconLockOpen, IconRefreshCw, IconSearch, IconShield, IconTrash } from "../ui";

import { translate as __t } from "../../lib/i18n";

interface AdminUser {
  id: string;
  name: string;
  username: string;
  avatar: string | null;
  status?: string;
  created_at: number;
  last_seen?: number;
  is_admin: number;
  banned_until?: number | null;
  email?: string | null;
  email_verified?: number;
}

interface UsersResponse {
  users?: AdminUser[];
  total?: number;
  page?: number;
  pages?: number;
}

interface UserDetailResponse {
  user?: AdminUser & { failed_logins?: number; locked_until?: number };
  sessions?: Array<{ id?: string; device?: string; ua?: string; ip?: string; created_at: number }>;
  stats?: { messages?: number; chats?: number };
  audit?: Array<{ id: string; action: string; created_at: number; details?: string }>;
}

export function AdminUsers() {
  const { pushToast } = useApp();
  const route = useRoute();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [search, setSearch] = useState("");
  const [filterAdmin, setFilterAdmin] = useState("");
  const [filterBanned, setFilterBanned] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<AdminUser | null>(null);
  const [detail, setDetail] = useState<UserDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const detailSeqRef = useRef(0);

  const load = async (targetPage = page) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(targetPage), limit: "25" });
      if (search.trim()) params.set("search", search.trim());
      if (filterAdmin) params.set("is_admin", filterAdmin);
      if (filterBanned) params.set("banned", filterBanned);
      const data = await net.adminGet<UsersResponse>(`/users?${params}`);
      setUsers(data.users || []);
      setTotal(data.total || 0);
      setPages(Math.max(1, data.pages || 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : __t("Не удалось загрузить пользователей"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    const t = window.setTimeout(() => void load(1), 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, filterAdmin, filterBanned]);

  useEffect(() => {
    void load(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const openDetail = async (user: AdminUser) => {
    const seq = ++detailSeqRef.current;
    setSelected(user);
    setDetail(null);
    setDetailLoading(true);
    try {
      const data = await net.adminGet<UserDetailResponse>(`/users/${encodeURIComponent(user.id)}`);
      if (seq !== detailSeqRef.current) return;
      setDetail(data);
      if (data.user) setSelected(data.user);
    } catch (err) {
      if (seq !== detailSeqRef.current) return;
      pushToast("error", __t("Не удалось открыть профиль"), err instanceof Error ? err.message : "");
    } finally {
      if (seq === detailSeqRef.current) setDetailLoading(false);
    }
  };

  /* Прямой переход /admin/users/:id открывает карточку пользователя. */
  useEffect(() => {
    if (route.name !== "adminUserDetail") return;
    let cancelled = false;
    detailSeqRef.current += 1;
    setDetailLoading(true);
    net.adminGet<UserDetailResponse>(`/users/${encodeURIComponent(route.userId)}`)
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        if (data.user) setSelected(data.user);
      })
      .catch((err) => pushToast("error", __t("Пользователь не найден"), err instanceof Error ? err.message : ""))
      .finally(() => { if (!cancelled) setDetailLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  const toggleBan = async (user: AdminUser) => {
    const banned = isBanned(user);
    if (!banned && !window.confirm(__t("Заблокировать @{0}? Все сессии будут завершены.", { 0: user.username }))) return;
    try {
      const res = await net.adminPost<{ banned_until?: number }>(`/users/${user.id}/ban`, {});
      setSelected((s) => (s && s.id === user.id ? { ...s, banned_until: res.banned_until ?? 0 } : s));
      pushToast("success", banned ? __t("Пользователь разблокирован") : __t("Пользователь заблокирован"));
      await load();
      if (selected?.id === user.id) void openDetail(user);
    } catch (err) {
      pushToast("error", __t("Ошибка блокировки"), err instanceof Error ? err.message : "");
    }
  };

  const toggleAdmin = async (user: AdminUser) => {
    if (!window.confirm(__t("{0} права администратора @{1}?", { 0: user.is_admin === 1 ? __t("Снять") : __t("Выдать"), 1: user.username }))) return;
    try {
      const res = await net.adminPost<{ is_admin?: number }>(`/users/${user.id}/admin`, {});
      setSelected((s) => (s && s.id === user.id ? { ...s, is_admin: res.is_admin ?? 0 } : s));
      pushToast("success", user.is_admin === 1 ? __t("Права администратора сняты") : __t("Права администратора выданы"));
      await load();
      if (selected?.id === user.id) void openDetail(user);
    } catch (err) {
      pushToast("error", __t("Ошибка смены роли"), err instanceof Error ? err.message : "");
    }
  };

  const revokeSessions = async (user: AdminUser) => {
    if (!window.confirm(__t("Завершить все сессии @{0}?", { 0: user.username }))) return;
    try {
      await net.adminPost(`/users/${user.id}/sessions/revoke`, {});
      pushToast("success", __t("Все сессии завершены"));
      void openDetail(user);
    } catch (err) {
      pushToast("error", __t("Ошибка завершения сессий"), err instanceof Error ? err.message : "");
    }
  };

  const removeUser = async (user: AdminUser) => {
    if (!window.confirm(__t("Удалить @{0} навсегда? Будут удалены чаты и сообщения.", { 0: user.username }))) return;
    try {
      await net.adminPost(`/users/${user.id}/delete`, {});
      pushToast("success", __t("Пользователь удалён"));
      setSelected(null);
      await load();
    } catch (err) {
      pushToast("error", __t("Ошибка удаления"), err instanceof Error ? err.message : "");
    }
  };

  return (
    <div className="space-y-4 max-w-[1200px]">
      <AdminPageHeader
        title={__t("Пользователи")}
        description={__t("Поиск аккаунтов, блокировка, выдача прав, завершение сессий и удаление.")}
        actions={
          <AdminButton onClick={() => void load()}>
            <IconRefreshCw size={15} />
            {__t("Обновить")}</AdminButton>
        }
      />

      <AdminCard>
        <div className="flex flex-col md:flex-row gap-2 md:items-center">
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--tx-faint)]">
              <IconSearch size={16} />
            </span>
            <input
              className="field pl-9"
              placeholder={__t("Поиск по имени, логину или ID")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select className="field md:w-[170px]" value={filterAdmin} onChange={(e) => setFilterAdmin(e.target.value)}>
            <option value="">{__t("Все роли")}</option>
            <option value="1">{__t("Только админы")}</option>
            <option value="0">{__t("Обычные")}</option>
          </select>
          <select className="field md:w-[180px]" value={filterBanned} onChange={(e) => setFilterBanned(e.target.value)}>
            <option value="">{__t("Все статусы")}</option>
            <option value="1">{__t("Заблокированные")}</option>
            <option value="0">{__t("Активные")}</option>
          </select>
        </div>

        <div className="mt-3 text-[11px] text-[var(--tx-faint)]">
          {`${__t("Найдено:")} `}<span className="font-bold text-[var(--tx-dim)]">{adminNum(total)}</span>
        </div>

        {error && <div className="mt-3"><AdminError text={error} onRetry={() => void load()} /></div>}
        {loading ? (
          <AdminLoading />
        ) : users.length === 0 ? (
          <AdminEmpty text={__t("Пользователи не найдены.")} />
        ) : (
          <div className="mt-2">
            <AdminTable head={[__t("Пользователь"), __t("Роль"), __t("Статус"), __t("Регистрация"), __t("Действия")]}>
              {users.map((u) => {
                const banned = isBanned(u);
                return (
                  <tr key={u.id} className="border-b border-[var(--g-border)] last:border-0 hover:bg-[var(--g-hover)]">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-[var(--g-hover)] flex items-center justify-center text-[11px] font-bold text-[var(--tx-dim)] shrink-0">
                          {u.name.slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-bold text-[var(--tx)] truncate">{u.name}</div>
                          <div className="text-[10.5px] text-[var(--tx-faint)] truncate">@{u.username}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {u.is_admin === 1 ? <AdminBadge tone="info">{__t("админ")}</AdminBadge> : <AdminBadge>{__t("пользователь")}</AdminBadge>}
                    </td>
                    <td className="px-3 py-2.5">
                      {banned ? <AdminBadge tone="danger">{__t("заблокирован")}</AdminBadge> : <AdminBadge tone="success">{__t("активен")}</AdminBadge>}
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-[var(--tx-dim)]">{adminDate(u.created_at)}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        <AdminButton variant="ghost" onClick={() => void openDetail(u)} title={__t("Детали")}>
                          <IconEye size={14} />
                          {__t("Детали")}</AdminButton>
                        <AdminButton variant={banned ? "secondary" : "danger"} onClick={() => void toggleBan(u)}>
                          {banned ? <IconLockOpen size={14} /> : <IconBan size={14} />}
                          {banned ? __t("Разблокировать") : __t("Блок")}
                        </AdminButton>
                        <AdminButton variant="ghost" onClick={() => void toggleAdmin(u)} title={__t("Права администратора")}>
                          <IconShield size={14} />
                        </AdminButton>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </AdminTable>

            <div className="flex items-center justify-between mt-3">
              <span className="text-[11px] text-[var(--tx-faint)]">{`${__t("Страница")} `}{page} {`${__t("из")} `}{pages}</span>
              <div className="flex gap-2">
                <AdminButton disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>{__t("Назад")}</AdminButton>
                <AdminButton disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))}>{__t("Вперёд")}</AdminButton>
              </div>
            </div>
          </div>
        )}
      </AdminCard>

      {selected && (
        <UserDrawer
          user={selected}
          detail={detail}
          loading={detailLoading}
          onClose={() => { setSelected(null); setDetail(null); }}
          onBan={() => void toggleBan(selected)}
          onAdmin={() => void toggleAdmin(selected)}
          onRevoke={() => void revokeSessions(selected)}
          onDelete={() => void removeUser(selected)}
        />
      )}
    </div>
  );
}

function UserDrawer({
  user,
  detail,
  loading,
  onClose,
  onBan,
  onAdmin,
  onRevoke,
  onDelete,
}: {
  user: AdminUser;
  detail: UserDetailResponse | null;
  loading: boolean;
  onClose: () => void;
  onBan: () => void;
  onAdmin: () => void;
  onRevoke: () => void;
  onDelete: () => void;
}) {
  const banned = isBanned(user);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[rgba(0,0,0,0.55)]" onClick={onClose}>
      <div className="glass-panel rounded-[var(--radius-panel)] w-full max-w-[640px] max-h-[85dvh] overflow-y-auto scroll-slim p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display font-bold text-[19px] text-[var(--tx)] truncate">{user.name}</h2>
            <p className="text-[12px] text-[var(--tx-dim)]">@{user.username} · ID {user.id}</p>
          </div>
          <button onClick={onClose} className="text-[var(--tx-dim)] hover:text-[var(--tx)] cursor-pointer" aria-label={__t("Закрыть")}>
            <IconClose size={20} />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 mt-3">
          {user.is_admin === 1 ? <AdminBadge tone="info">{__t("администратор")}</AdminBadge> : <AdminBadge>{__t("пользователь")}</AdminBadge>}
          {banned ? <AdminBadge tone="danger">{__t("заблокирован")}</AdminBadge> : <AdminBadge tone="success">{__t("активен")}</AdminBadge>}
          {user.email ? <AdminBadge tone={user.email_verified === 1 ? "success" : "warning"}>{user.email_verified === 1 ? __t("email подтверждён") : __t("email не подтверждён")}</AdminBadge> : null}
        </div>

        {loading ? (
          <AdminLoading text={__t("Загружаем сессии и историю…")} />
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 mt-4">
              <SmallStat label={__t("Сообщений")} value={adminNum(detail?.stats?.messages)} />
              <SmallStat label={__t("Чатов")} value={adminNum(detail?.stats?.chats)} />
              <SmallStat label={__t("Блокировка")} value={detail?.user?.banned_until && Number(detail.user.banned_until) > Date.now() ? __t("аккаунт заблокирован") : detail?.user?.locked_until ? adminDate(detail.user.locked_until) : __t("нет")} />
            </div>

            <h3 className="text-[12px] font-bold text-[var(--tx-faint)] mt-5">{__t("Сессии и устройства")}</h3>
            {(detail?.sessions || []).length === 0 ? (
              <p className="text-[12px] text-[var(--tx-dim)] mt-2">{__t("Активных сессий нет.")}</p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {detail!.sessions!.map((s, i) => (
                  <li key={s.id || i} className="rounded-xl border border-[var(--g-border)] px-3 py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[12px] font-bold text-[var(--tx)] truncate">{s.device || s.ua || __t("Устройство")}</div>
                      <div className="text-[10.5px] text-[var(--tx-faint)] truncate">{s.ip || __t("IP неизвестен")} · {adminDate(s.created_at)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <h3 className="text-[12px] font-bold text-[var(--tx-faint)] mt-5">{__t("Последние действия с аккаунтом")}</h3>
            {(detail?.audit || []).length === 0 ? (
              <p className="text-[12px] text-[var(--tx-dim)] mt-2">{__t("История пуста.")}</p>
            ) : (
              <ul className="mt-2 space-y-1">
                {detail!.audit!.slice(0, 12).map((a) => (
                  <li key={a.id} className="text-[11.5px] text-[var(--tx-dim)] flex justify-between gap-3">
                    <span className="truncate">{a.action}</span>
                    <span className="text-[var(--tx-faint)] shrink-0">{adminDate(a.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-[var(--g-border)]">
          <AdminButton variant={banned ? "secondary" : "danger"} onClick={onBan}>
            {banned ? <IconLockOpen size={14} /> : <IconBan size={14} />}
            {banned ? __t("Разблокировать") : __t("Заблокировать")}
          </AdminButton>
          <AdminButton onClick={onAdmin}>
            <IconShield size={14} />
            {user.is_admin === 1 ? __t("Снять админа") : __t("Сделать админом")}
          </AdminButton>
          <AdminButton onClick={onRevoke}>{__t("Завершить сессии")}</AdminButton>
          <AdminButton variant="danger" onClick={onDelete}>
            <IconTrash size={14} />
            {__t("Удалить аккаунт")}</AdminButton>
        </div>
      </div>
    </div>
  );
}

function SmallStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[var(--g-border)] p-2.5">
      <div className="text-[10px] text-[var(--tx-faint)] font-bold">{label}</div>
      <div className="text-[14px] font-bold text-[var(--tx)] mt-0.5 truncate">{value}</div>
    </div>
  );
}

function isBanned(user: AdminUser): boolean {
  return !!user.banned_until && Number(user.banned_until) > Date.now();
}
