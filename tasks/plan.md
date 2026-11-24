# Implementation Plan: Advanced Admin System for MAXandra

Source spec: User request — полный контроль админа, защищённые маршруты, безопасность, управление пользователями/чатами/поддержкой

## Overview
Расширение существующей админ-панели до полноценной системы управления мессенджером:
1. **Защищённые админ-маршруты** — страницы доступны только при `is_admin=1`, остальные получают 403
2. **Полное управление пользователями** — бан, разбан, смена роли, удаление, просмотр активности, устройств
3. **Управление чатами/группами/каналами** — удаление, архивация, изменение настроек, модерация контента
4. **Безопасность и анти-спам** — обнаружение взломов, мошенников, спам-каналов, подозрительной активности
5. **Чаты поддержки** — полноценная работа с обращениями пользователей
6. **Аудит-логи** — запись всех действий админов и подозрительных событий

## Architecture Decisions

| Decision | Rationale |
|----------|-----------|
| Admin routes в App.tsx с проверкой `user.is_admin` | Простая интеграция в существующий роутинг |
| `requireAdmin` middleware на сервере | Защита API даже при обходе клиентской проверки |
| Новые таблицы: `admin_audit_log`, `security_events`, `spam_reports` | Разделение ответственности, производительность |
| AdminPanel как отдельная страница (не модалка) | Лучший UX для сложных задач, URL-навигация |
| WebSocket для real-time уведомлений админу | Мгновенная реакция на инциденты |

## Task List

### Phase 1: Foundation — Protected Admin Routes & Core Types

- [ ] **Task 1: Add "admin" tab rendering in Shell (App.tsx)**
  - **Description:** Добавить рендеринг AdminPanel при `tab === "admin"` в Shell компоненте. Добавить проверку `user.is_admin` — если false, показывать 403 страницу.
  - **Acceptance criteria:**
    - [ ] При клике на админ-таб у админа открывается AdminPanel
    - [ ] Обычный пользователь не видит админ-таб в навигации
    - [ ] При прямом переходе на `/admin` (через URL) у не-админа — 403 ошибка
  - **Verification:** Login as admin → click admin tab → works. Login as user → no admin tab.
  - **Dependencies:** None
  - **Files:** `src/App.tsx`, `src/components/AdminPanel.tsx`
  - **Estimated scope:** S (2 files)

- [ ] **Task 2: Create AdminLayout wrapper with 403 protection**
  - **Description:** Компонент-обёртка для админ-страниц, проверяющий `isAdmin` из store. Если нет прав — редирект на чаты с тостом "Доступ запрещён".
  - **Acceptance criteria:**
    - [ ] AdminLayout оборачивает все админ-страницы
    - [ ] Не-админ получает редирект + тост
    - [ ] Админ видит контент
  - **Verification:** Unit test для AdminLayout с моком isAdmin=true/false
  - **Dependencies:** Task 1
  - **Files:** `src/components/AdminLayout.tsx` (new)
  - **Estimated scope:** S (1-2 files)

- [ ] **Task 3: Extend AdminPanel to full-page component (not modal)**
  - **Description:** Преобразовать AdminPanel из модалки в полноценную страницу с сайдбаром навигации по разделам.
  - **Acceptance criteria:**
    - [ ] AdminPanel рендерится как страница, не модалка
    - [ ] Левое меню: Статистика, Пользователи, Чаты/Группы/Каналы, Поддержка, Безопасность, Аудит, Настройки
    - [ ] URL меняется при переключении разделов (например, `/admin/users`, `/admin/chats`)
  - **Verification:** Manual test — навигация работает, URL обновляется
  - **Dependencies:** Task 1
  - **Files:** `src/components/AdminPanel.tsx`, `src/components/AdminSidebar.tsx` (new)
  - **Estimated scope:** M (3-4 files)

- [ ] **Task 4: Client-side admin API helpers expansion**
  - **Description:** Добавить в `net.ts` методы для всех новых эндпоинтов: chats management, security, audit logs.
  - **Acceptance criteria:**
    - [ ] `adminGet`, `adminPost` работают для всех новых путей
    - [ ] TypeScript типы для всех ответов
  - **Verification:** TypeScript compile, manual API calls
  - **Dependencies:** None
  - **Files:** `src/lib/net.ts`
  - **Estimated scope:** S (1 file)

### Phase 2: User Management — Full Control

- [ ] **Task 5: Admin Users Page — enhanced table with actions**
  - **Description:** Страница `/admin/users` с таблицей: поиск, фильтры (роль, бан, онлайн, дата регистрации), пагинация. Действия: бан/разбан, сделать/снять админа, удалить пользователя, просмотр профиля, просмотр устройств/сессий, принудительный логаут.
  - **Acceptance criteria:**
    - [ ] Таблица загружается с пагинацией (50 на страницу)
    - [ ] Поиск по имени/username/email работает
    - [ ] Фильтры: is_admin, banned, online, date range
    - [ ] Кнопки действий работают и обновляют UI
    - [ ] Модалка подтверждения для опасных действий
  - **Verification:** E2E test — ban user → user gets 403 on login
  - **Dependencies:** Task 3, Task 4
  - **Files:** `src/components/admin/AdminUsersPage.tsx` (new), `server/index.js` (new endpoints)
  - **Estimated scope:** M (3-4 files)

- [ ] **Task 6: User Detail Modal — full info + devices**
  - **Description:** Клик на пользователя открывает модалку с: профилем, статистикой сообщений, списком устройств/сессий (IP, User-Agent, последняя активность), кнопкой "Завершить все сессии", историей банов/ролей.
  - **Acceptance criteria:**
    - [ ] Модалка открывается при клике на строку
    - [ ] Показывает все сессии с возможностью отзыва
    - [ ] История изменений роли/бана (из audit log)
  - **Verification:** Manual test
  - **Dependencies:** Task 5
  - **Files:** `src/components/admin/UserDetailModal.tsx` (new)
  - **Estimated scope:** S (2 files)

- [ ] **Task 7: Server endpoints for user management**
  - **Description:** Добавить в `server/index.js`:
    - `GET /api/admin/users/:id` — детальная инфа + сессии
    - `POST /api/admin/users/:id/sessions/revoke` — отозвать все сессии
    - `DELETE /api/admin/users/:id` — удалить пользователя (с каскадом: чаты, сообщения, файлы)
    - `GET /api/admin/users/:id/audit` — история изменений
  - **Acceptance criteria:**
    - [ ] Все эндпоинты требуют admin
    - [ ] Удаление каскадно чистит связанные данные
    - [ ] Отзыв сессий работает мгновенно
  - **Verification:** API test with admin token
  - **Dependencies:** Task 5
  - **Files:** `server/index.js`
  - **Estimated scope:** M (1 file, many endpoints)

### Phase 3: Chat/Group/Channel Management

- [ ] **Task 8: Admin Chats Page — unified management**
  - **Description:** Страница `/admin/chats` с табами: "Все чаты", "Группы", "Каналы", "Подозрительные". Таблица: название, тип, участники, создан, последнее сообщение, модерация. Действия: удалить, архивировать, изменить тип/приватность, назначить модератора, прочитать сообщения.
  - **Acceptance criteria:**
    - [ ] Табы переключаются, сохраняют состояние
    - [ ] Фильтр по типу, количеству участников, дате
    - [ ] "Подозрительные" — чаты с высокой активностью/жалобами
    - [ ] Удаление чата каскадно удаляет сообщения
  - **Verification:** E2E — create spam group → admin deletes → gone
  - **Dependencies:** Task 3, Task 4
  - **Files:** `src/components/admin/AdminChatsPage.tsx` (new), `server/index.js`
  - **Estimated scope:** M (3-4 files)

- [ ] **Task 9: Chat Detail Modal — messages + members management**
  - **Description:** Модалка чата: последние 100 сообщений (с поиском), список участников с ролями, кнопки: удалить сообщение, исключить участника, назначить админа/модератора, заморозить чат (read-only).
  - **Acceptance criteria:**
    - [ ] Сообщения подгружаются пагинацией
    - [ ] Поиск по тексту сообщений
    - [ ] Действия с участниками работают
    - [ ] Заморозка чата блокирует отправку
  - **Verification:** Manual test
  - **Dependencies:** Task 8
  - **Files:** `src/components/admin/ChatDetailModal.tsx` (new)
  - **Estimated scope:** S (2 files)

- [ ] **Task 10: Server endpoints for chat management**
  - **Description:** Добавить в `server/index.js`:
    - `GET /api/admin/chats` — список с фильтрами
    - `GET /api/admin/chats/:id` — детали + сообщения + участники
    - `POST /api/admin/chats/:id/delete` — каскадное удаление
    - `POST /api/admin/chats/:id/freeze` — заморозка/разморозка
    - `POST /api/admin/chats/:id/members/:userId/role` — смена роли
    - `POST /api/admin/chats/:id/messages/:msgId/delete` — удаление сообщения
  - **Acceptance criteria:**
    - [ ] Все эндпоинты защищены admin middleware
    - [ ] Каскадное удаление чистит messages, members, reactions, reads
  - **Verification:** API test
  - **Dependencies:** Task 8
  - **Files:** `server/index.js`
  - **Estimated scope:** M (1 file)

### Phase 4: Security & Anti-Spam System

- [ ] **Task 11: Security Events Table & Detection Logic**
  - **Description:** Новая таблица `security_events` (id, type, user_id, chat_id, severity, details, created_at, resolved). Типы: `login_anomaly`, `mass_invites`, `spam_messages`, `phishing_link`, `brute_force`, `account_takeover`. Серверный крон каждые 5 мин анализирует:
    - >20 сообщений/мин от одного пользователя → spam_messages
    - >10 неудачных логинов за 15 мин → brute_force
    - Логин с нового устройства/страны → login_anomaly
    - Массовые приглашения в группы → mass_invites
  - **Acceptance criteria:**
    - [ ] Таблица создана с индексами
    - [ ] Крон запускается каждые 5 мин
    - [ ] События создаются с правильными severity (low/medium/high/critical)
    - [ ] Детали хранят JSON с контекстом
  - **Verification:** Trigger anomaly → check DB
  - **Dependencies:** Task 1 (schema)
  - **Files:** `server/index.js` (schema + cron), `src/lib/db.ts` (types)
  - **Estimated scope:** M (2-3 files)

- [ ] **Task 12: Admin Security Page — monitoring dashboard**
  - **Description:** Страница `/admin/security` с: карточками критических/нерешенных событий, таблицей событий (фильтр по типу, severity, дате, пользователю), действиями: "Пометить решенным", "Забанить пользователя", "Удалить чат", "Посмотреть контекст". График событий за 24ч/7д/30д.
  - **Acceptance criteria:**
    - [ ] Дашборд показывает сводку в реальном времени
    - [ ] Таблица событий с пагинацией и фильтрами
    - [ ] Действия из модалки контекста работают
    - [ ] График обновляется без перезагрузки
  - **Verification:** Manual test — trigger spam → appears in dashboard
  - **Dependencies:** Task 11, Task 3
  - **Files:** `src/components/admin/AdminSecurityPage.tsx` (new), `server/index.js`
  - **Estimated scope:** M (3-4 files)

- [ ] **Task 13: Spam/Scam Reporting System**
  - **Description:** Пользователи могут жаловаться на сообщения/пользователей/чаты. Новая таблица `spam_reports` (id, reporter_id, target_type, target_id, reason, details, status, created_at). В UI: "Пожаловаться" в меню сообщения/профиля/чата. Админ видит в Security Page с фильтром "Жалобы".
  - **Acceptance criteria:**
    - [ ] UI для репорта в ChatView, UserProfile, ChatView header
    - [ ] Причины: спам, мошенничество, оскорбления, незаконный контент, другое
    - [ ] Админ видит репорты с контекстом (сообщение, чат, пользователь)
    - [ ] Действия: отклонить, принять (бан/удаление), запросить инфо
  - **Verification:** User reports → admin sees → admin acts
  - **Dependencies:** Task 11
  - **Files:** `src/components/ChatView.tsx`, `src/components/UserProfileScreen.tsx`, `server/index.js`
  - **Estimated scope:** M (3-4 files)

- [ ] **Task 14: Automated Anti-Spam Actions**
  - **Description:** При достижении порогов авто-действия:
    - 50+ сообщений/мин → временный mute (30 мин) + security event
    - 5+ репортов за час на одного пользователя → временный бан (1 час) + уведомление админам
    - Обнаружение фишинг-ссылок (regex + черный список доменов) → блокировка сообщения + событие
  - **Acceptance criteria:**
    - [ ] Авто-мьют работает и уведомляет пользователя
    - [ ] Авто-бан за репорты работает
    - [ ] Проверка ссылок не ломает обычные сообщения
    - [ ] Админ может отменить авто-действие
  - **Verification:** Send 60 messages quickly → muted
  - **Dependencies:** Task 11, Task 13
  - **Files:** `server/index.js`
  - **Estimated scope:** M (1 file, complex logic)

### Phase 5: Support Chats — Full Workflow

- [ ] **Task 15: Admin Support Page — ticket system**
  - **Description:** Страница `/admin/support` с табами: "Новые", "В работе", "Решённые", "Все". Карточка тикета: пользователь, тема, последнее сообщение, время, статус, приоритет. Действия: взять в работу, ответить, сменить статус, назначить другому админу, закрыть. История переписки.
  - **Acceptance criteria:**
    - [ ] Табы фильтруют по статусу
    - [ ] Админ видит только свои + unassigned в "Новые"
    - [ ] Ответ отправляется как сообщение в чат поддержки
    - [ ] Статусы: new → in_progress → resolved → closed
  - **Verification:** User opens support → admin takes → replies → resolves
  - **Dependencies:** Task 3, Task 5 (user detail)
  - **Files:** `src/components/admin/AdminSupportPage.tsx` (new), `server/index.js`
  - **Estimated scope:** M (3-4 files)

- [ ] **Task 16: Support Chat Enhancements**
  - **Description:** В чате поддержки: бейджи статуса, быстрые ответы (шаблоны), внутренние заметки админов (невидимые пользователю), эскалация старшему админу, CSAT опрос после закрытия.
  - **Acceptance criteria:**
    - [ ] Шаблоны ответов настраиваются админом
    - [ ] Внутренние заметки не видны пользователю
    - [ ] CSAT отправляется автоматически при закрытии
  - **Verification:** Admin uses template → user sees reply
  - **Dependencies:** Task 15
  - **Files:** `src/components/ChatView.tsx` (support mode), `server/index.js`
  - **Estimated scope:** S (2-3 files)

### Phase 6: Audit Logs & Admin Accountability

- [ ] **Task 17: Admin Audit Log System**
  - **Description:** Таблица `admin_audit_log` (id, admin_id, action, target_type, target_id, details, ip, user_agent, created_at). Логируются: все админ-действия (бан, удаление, рассылка, смена роли, доступ к данным). API: `GET /api/admin/audit` с фильтрами.
  - **Acceptance criteria:**
    - [ ] Каждое админ-действие пишет в лог
    - [ ] Детали хранят before/after значения
    - [ ] IP и User-Agent записываются
    - [ ] API возвращает пагинированный список
  - **Verification:** Ban user → check audit log has entry
  - **Dependencies:** Task 5, Task 7
  - **Files:** `server/index.js` (schema + middleware), `src/lib/net.ts`
  - **Estimated scope:** M (2-3 files)

- [ ] **Task 18: Admin Audit Page — compliance view**
  - **Description:** Страница `/admin/audit` с таблицей: время, админ, действие, цель, детали. Фильтры: админ, действие, цель, дата. Экспорт в CSV. Только для супер-админов (новое поле `is_superadmin`).
  - **Acceptance criteria:**
    - [ ] Только супер-админы видят страницу
    - [ ] Таблица с пагинацией и всеми фильтрами
    - [ ] Кнопка "Экспорт CSV" работает
    - [ ] Детали раскрываются в модалке
  - **Verification:** Superadmin views log → exports CSV
  - **Dependencies:** Task 17
  - **Files:** `src/components/admin/AdminAuditPage.tsx` (new), `server/index.js`
  - **Estimated scope:** S (2-3 files)

### Phase 7: Real-time Admin Notifications

- [ ] **Task 19: WebSocket for Admin Alerts**
  - **Description:** WebSocket соединение для админов: уведомления о критических security events, новых репортах, новых тикетах поддержки. Fallback на polling если WS недоступен.
  - **Acceptance criteria:**
    - [ ] Админ получает push в реальном времени
    - [ ] Тосты появляются без перезагрузки
    - [ ] Счетчики в сайдбаре обновляются
    - [ ] Работает на мобильном
  - **Verification:** Trigger critical event → admin sees toast instantly
  - **Dependencies:** Task 11, Task 15
  - **Files:** `server/index.js` (WS server), `src/lib/push.ts` (client), `src/state/store.tsx`
  - **Estimated scope:** L (4-5 files)

### Phase 8: Settings & Configuration

- [ ] **Task 20: Admin Settings Page — thresholds & config**
  - **Description:** Страница `/admin/settings` для настройки порогов анти-спама, авто-действий, шаблонов поддержки, уведомлений. Сохраняется в `settings` таблице с префиксом `admin_`.
  - **Acceptance criteria:**
    - [ ] Все пороги настраиваемы через UI
    - [ ] Изменения применяются без перезагрузки сервера
    - [ ] Валидация значений на клиенте и сервере
  - **Verification:** Change spam threshold → test triggers at new value
  - **Dependencies:** Task 11, Task 14
  - **Files:** `src/components/admin/AdminSettingsPage.tsx` (new), `server/index.js`
  - **Estimated scope:** S (2-3 files)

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

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Производительность при больших таблицах (messages, users) | High | Индексы, пагинация, архивирование старых данных |
| Авто-бан невиновных (false positives) | High | Консервативные пороги, ручное отменение админом, уведомления |
| WebSocket соединения нестабильны на мобильном | Medium | Fallback на long-polling, переподключение |
| Каскадное удаление больших чатов зависнет запрос | Medium | Асинхронная очередь удаления (job queue) |
| Аудит-лог разрастётся | Low | Партиционирование по месяцам, TTL 1 год |

## Open Questions

1. **Супер-админ:** Добавить поле `is_superadmin` в users или отдельную таблицу ролей? (Предлагаю: `is_superadmin` boolean)
2. **Мульти-админ поддержка:** Нужна ли система назначения тикетов конкретному админу? (Да, в Task 15)
3. **Шаблоны ответов:** Хранить в БД или в коде? (БД — настраиваемость)
3. **Экспорт аудита:** CSV достаточно или нужен JSON/PDF? (CSV для старта)
4. **Уведомления админов:** Push уведомления на мобильном при закрытом приложении? (Требует FCM/APNs настройку)

## Definition of Done
- [ ] All tasks checked
- [ ] Checkpoints passed
- [ ] Build passes (`npm run build`)
- [ ] Docker starts without errors
- [ ] All admin flows work end-to-end
- [ ] Security events detected and actionable
- [ ] Audit trail complete for all admin actions
- [ ] Support workflow functional
- [ ] Anti-spam protects without false positives