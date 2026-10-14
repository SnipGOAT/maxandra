# Изменения схемы БД (SQLite)

Схему переносит `TypeOrmModule.forRoot({ synchronize: true })` в `backend/src/app.module.ts`,
миграций в проекте нет. Этот файл — явный перечень того, что добавляют незакоммиченные
изменения, чтобы деплой был проверяемым.

## Новые столбцы в `chats`

| Столбец | Тип | Назначение |
|---|---|---|
| `lastMessageLabel` | `varchar(16) NULL` | код подписи вложения («photo», «file», «voiceMessage», «videoMessage») |
| `lastMessageDetail` | `varchar(200) NULL` | деталь подписи: количество фото или имя файла |
| `lastMessageIsService` | `boolean NULL` | `true` — `lastMessageText` служебный, `false` — подпись автора, `NULL` — обычный текст |

Записывает `ChatsService.updateLastMessage` (`backend/src/chats/chats.service.ts`),
читает `ChatsService.listForUser`. Список чатов устойчив к отсутствию столбцов:
при ошибке выборки повторяет запрос без них (`chats.service.ts`, `PREVIEW_COLUMNS`).

Перед выкладкой: снять копию тома Amvera (`persistenceMount: /data`) и убедиться по логам,
что бэкенд дошёл до «listening» (ALTER TABLE выполняются на старте).

## Новая таблица `chat_folders`

Пользовательские папки чатов: `id`, `userId`, `name`, `color` (nullable, сервис
подставляет палитру), `chatIds`/`types` (`simple-json`), `position`, `createdAt`.
Сущность — `backend/src/chats/entities/folder.entity.ts`, сервис и CRUD — `folders.service.ts` / `folders.controller.ts`.
`color` объявлен nullable: при rebuild таблицы SQLite столбец `NOT NULL` без default
роняет бут, если в таблице есть строки.

## Орфанные таблицы в dev-БД

В `backend/data/maxandra.sqlite` остались артефакты прошлых реализаций папок —
`folders` и `chat_folder_items` (обе с 0 строк). `synchronize` не удаляет
переименованные сущности; при необходимости убрать вручную перед боевым деплоем.
