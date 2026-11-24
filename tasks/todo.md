# Task List: Advanced Admin System for MAXandra

## Phase 1: Foundation — Protected Admin Routes & Core Types

- [ ] **Task 1: Add "admin" tab rendering in Shell (App.tsx)**
  - **Description:** Добавить рендеринг AdminPanel при `tab === "admin"` в Shell компоненте. Добавить проверку `user.is_admin` — если false, показывать 403 страницу.
  - **Acceptance criteria:**
    - [ ] При клике на админ-таб у админа открывается AdminPanel
    - [ ] Обычный пользователь не видит админ-таб в навигации
    - [ ] При прямом переходе на `/admin` (через URL) у не-админа — 403 ошибка
  - **Dependencies:** None
  - **Files:** `src/App.tsx`, `src/components/AdminPanel.tsx`
  - **Estimated scope:** S

- [ ] **Task 2: Create AdminLayout wrapper with 403 protection**
  - **Description:** Компонент-обёртка для админ-страниц, проверяющий `isAdmin` из store. Если нет прав — редирект на чаты с тостом "Доступ запрещён".
  - **Acceptance criteria:**
    - [ ] AdminLayout оборачивает все админ-страницы
    - [ ] Не-админ получает редирект + тост
    - [ ] Админ видит контент
  - **Dependencies:** Task 1
  - **Files:** `src/components/AdminLayout.tsx` (new)
  - **Estimated scope:** S

- [ ] **Task 3: Extend AdminPanel to full-page component (not modal)**
  - **Description:** Преобразовать AdminPanel из модалки в полноценную страницу с сайдбаром навигации по разделам.
  - **Acceptance criteria:**
    - [ ] AdminPanel рендерится как страница, не модалка
    - [ ] Левое меню: Статистика, Пользователи, Чаты/Группы/Каналы, Поддержка, Безопасность, Аудит, Настройки
    - [ ] URL меняется при переключении разделов (например, `/admin/users`, `/admin/chats`)
  - **Dependencies:** Task 1
  - **Files:** `src/components/AdminPanel.tsx`, `src/components/AdminSidebar.tsx` (new)
  - **Estimated scope:** M

- [ ] **Task 4: Client-side admin API helpers expansion**
  - **Description:** Добавить в `net.ts` методы для всех новых эндпоинтов: chats management, security, audit logs.
  - **Acceptance criteria:**
    - [ ] `adminGet`, `adminPost` работают для всех новых путей
    - [ ] TypeScript типы для всех ответов
  - **Dependencies:** None
  - **Files:** `src/lib/net.ts`
  - **Estimated scope:** S

## Phase 2: User Management — Full Control

- [ ] **Task 5: Admin Users Page — enhanced table with actions**
  - **Description:** Страница `/admin/users` с таблицей: поиск, фильтры (роль, бан, онлайн, дата регистрации), пагинация. Действия: бан/разбан, сделать/снять админа, удалить пользователя, просмотр профиля, просмотр устройств/сессий, принудительный логаут.
  - **Dependencies:** Task 3, Task 4
  - **Files:** `src/components/admin/AdminUsersPage.tsx` (new), `server/index.js`
  - **Estimated scope:** M

- [ ] **Task 6: User Detail Modal — full info + devices**
  - **Description:** Клик на пользователя открывает модалку с: профилем, статистикой сообщений, списком устройств/сессий (IP, User-Agent, последняя активность), кнопкой "Завершить все сессии", историей банов/ролей.
  - **Dependencies:** Task 5
  - **Files:** `src/components/admin/UserDetailModal.tsx` (new)
  - **Estimated scope:** S

- [ ] **Task 7: Server endpoints for user management**
  - **Description:** Добавить в `server/index.js`: `GET /api/admin/users/:id`, `POST /api/admin/users/:id/sessions/revoke`, `DELETE /api/admin/users/:id`, `GET /api/admin/users/:id/audit`
  - **Dependencies:** Task 5
  - **Files:** `server/index.js`
  - **Estimated scope:** M

## Phase 3: Chat/Group/Channel Management

- [ ] **Task 8: Admin Chats Page — unified management**
  - **Description:** Страница `/admin/chats` с табами: "Все чаты", "Группы", "Каналы", "Подозрительные". Таблица с действиями: удалить, архивировать, изменить настройки, назначить модератора.
  - **Dependencies:** Task 3, Task 4
  - **Files:** `src/components/admin/AdminChatsPage.tsx` (new), `server/index.js`
  - **Estimated scope:** M

- [ ] **Task 9: Chat Detail Modal — messages + members management**
  - **Description:** Модалка чата: последние 100 сообщений (с поиском), список участников с ролями, кнопки: удалить сообщение, исключить участника, заморозка чата.
  - **Dependencies:** Task 8
  - **Files:** `src/components/admin/ChatDetailModal.tsx` (new)
  - **Estimated scope:** S

- [ ] **Task 10: Server endpoints for chat management**
  - **Description:** Добавить в `server/index.js`: `GET /api/admin/chats`, `GET /api/admin/chats/:id`, `POST /api/admin/chats/:id/delete`, `POST /api/admin/chats/:id/freeze`, `POST /api/admin/chats/:id/members/:userId/role`, `POST /api/admin/chats/:id/messages/:msgId/delete`
  - **Dependencies:** Task 8
  - **Files:** `server/index.js`
  - **Estimated scope:** M

## Phase 4: Security & Anti-Spam System

- [ ] **Task 11: Security Events Table & Detection Logic**
  - **Description:** Новая таблица `security_events`, крон каждые 5 мин для детекции аномалий: спам, брутфорс, аномальные логины, массовые инвайты.
  - **Dependencies:** Task 1 (schema)
  - **Files:** `server/index.js` (schema + cron), `src/lib/db.ts` (types)
  - **Estimated scope:** M

- [ ] **Task 12: Admin Security Page — monitoring dashboard**
  - **Description:** Страница `/admin/security` с карточками критических событий, таблицей событий, действиями, графиком за 24ч/7д/30д.
  - **Dependencies:** Task 11, Task 3
  - **Files:** `src/components/admin/AdminSecurityPage.tsx` (new), `server/index.js`
  - **Estimated scope:** M

- [ ] **Task 13: Spam/Scam Reporting System**
  - **Description:** Пользователи могут жаловаться на сообщения/пользователей/чаты. Таблица `spam_reports`. UI "Пожаловаться" в меню. Админ видит в Security Page.
  - **Dependencies:** Task 11
  - **Files:** `src/components/ChatView.tsx`, `src/components/UserProfileScreen.tsx`, `server/index.js`
  - **Estimated scope:** M

- [ ] **Task 14: Automated Anti-Spam Actions**
  - **Description:** Авто-действия при порогах: мьют за спам, бан за репорты, блокировка фишинг-ссылок.
  - **Dependencies:** Task 11, Task 13
  - **Files:** `server/index.js`
  - **Estimated scope:** M

## Phase 5: Support Chats — Full Workflow

- [ ] **Task 15: Admin Support Page — ticket system**
  - **Description:** Страница `/admin/support` с табами: "Новые", "В работе", "Решённые". Карточка тикета, действия: взять в работу, ответить, сменить статус, назначить админа.
  - **Dependencies:** Task 3, Task 5
  - **Files:** `src/components/admin/AdminSupportPage.tsx` (new), `server/index.js`
  - **Estimated scope:** M

- [ ] **Task 16: Support Chat Enhancements**
  - **Description:** Бейджи статуса, быстрые ответы (шаблоны), внутренние заметки админов, эскалация, CSAT опрос.
  - **Dependencies:** Task 15
  - **Files:** `src/components/ChatView.tsx` (support mode), `server/index.js`
  - **Estimated scope:** S

## Phase 6: Audit Logs & Admin Accountability

- [ ] **Task 17: Admin Audit Log System**
  - **Description:** Таблица `admin_audit_log`, логирование всех админ-действий. API `GET /api/admin/audit`.
  - **Dependencies:** Task 5, Task 7
  - **Files:** `server/index.js` (schema + middleware), `src/lib/net.ts`
  - **Estimated scope:** M

- [ ] **Task 18: Admin Audit Page — compliance view**
  - **Description:** Страница `/admin/audit` для супер-админов. Таблица с фильтрами, экспорт CSV. Поле `is_superadmin`.
  - **Dependencies:** Task 17
  - **Files:** `src/components/admin/AdminAuditPage.tsx` (new), `server/index.js`
  - **Estimated scope:** S

## Phase 7: Real-time Admin Notifications

- [ ] **Task 19: WebSocket for Admin Alerts**
  - **Description:** WS соединение для админов: уведомления о критических событиях, репортах, тикетах. Fallback на polling.
  - **Dependencies:** Task 11, Task 15
  - **Files:** `server/index.js` (WS server), `src/lib/push.ts`, `src/state/store.tsx`
  - **Estimated scope:** L

## Phase 8: Settings & Configuration

- [ ] **Task 20: Admin Settings Page — thresholds & config**
  - **Description:** Страница `/admin/settings` для настройки порогов анти-спама, авто-действий, шаблонов поддержки.
  - **Dependencies:** Task 11, Task 14
  - **Files:** `src/components/admin/AdminSettingsPage.tsx` (new), `server/index.js`
  - **Estimated scope:** S

## Checkpoints

### Checkpoint 1: After Phase 1 (Tasks 1-4)
- [ ] Admin routes работают, 403 для не-админов
- [ ] AdminPanel как страница с навигацией
- [ ] API helpers покрывают все нужные эндпоинты

### Checkpoint 2: After Phase 2 (Tasks 5-7)
- [ ] Полное управление пользователями работает
- [ ] Удаление пользователя каскадно чистит данные
- [ ] Отзыв сессий работает мгновенно

### Checkpoint 3: After Phase 3 (Tasks 8-10)
- [ ] Управление чатами/группами/каналами работает
- [ ] Удаление чата каскадно чистит сообщения
- [ ] Заморозка чата блокирует отправку

### Checkpoint 4: After Phase 4 (Tasks 11-14)
- [ ] Security events детектятся и пишутся в БД
- [ ] Дашборд показывает события в реальном времени
- [ ] Репорты работают от пользователя до админа
- [ ] Авто-анти-спам срабатывает на порогах

### Checkpoint 5: After Phase 5-6 (Tasks 15-18)
- [ ] Support workflow: new → in_progress → resolved
- [ ] Audit логи пишутся для всех действий
- [ ] Супер-админ видит аудит, экспорт работает

### Checkpoint 6: Complete (Tasks 19-20)
- [ ] Real-time уведомления работают
- [ ] Настройки порогов применяются динамически
- [ ] Все E2E сценарии проходят