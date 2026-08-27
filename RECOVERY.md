# Восстановление базы данных MAXandra

## Проблема
Ошибка `SQLITE_CORRUPT: database disk image is malformed` при запуске на Amvera Cloud.

## Причина повреждения

### 1. Одновременные подключения
SQLite не может обрабатывать множество одновременных записей. Когда несколько WebSocket-клиентов подключаются одновременно, это приводит к повреждению БД.

### 2. Отсутствие graceful shutdown
При резком завершении работы (SIGTERM, SIGINT) БД не успевает корректно закрыть транзакции.

### 3. Отсутствие busy_timeout
Если БД занята, SQLite сразу возвращает ошибку вместо ожидания.

## Решение 1: Автоматическое восстановление (рекомендуется)

Сервер автоматически восстанавливает БД при запуске ИЛИ во время работы:

1. Проверяет целостность через `PRAGMA integrity_check`
2. При обнаружении повреждений переименовывает файл в бэкап
3. Создаёт новую пустую БД
4. Повторяет операцию, которая вызвала повреждение

**Логи при успешном восстановлении:**
```
📦 Инициализация базы данных: /data/maxandra.db
⚠️ База данных повреждена (integrity_check: ... )
⚠️ База данных повреждена, запускаем восстановление...
📦 Повреждённая БД переименована в maxandra.corrupted.{timestamp}.db
✅ Создана новая пустая база данных
✅ MAXandra Server: http://0.0.0.0:8080
```

## Решение 2: Ручное восстановление через HTTP

Если автоматическое восстановление не сработало:

1. Дождитесь запуска сервера
2. Откройте в браузере: `http://your-domain.amvera.io/api/recover-db`
3. Сервер восстановит БД и вернёт:
```json
{
  "ok": true,
  "message": "База данных восстановлена. Все данные будут утеряны."
}
```
4. Перезапустите сервер

## Решение 3: Ручное восстановление через SSH

1. Подключитесь к серверу через SSH
2. Найдите файл БД: `/data/maxandra.db`
3. Переименуйте его:
```bash
mv /data/maxandra.db /data/maxandra.corrupted.$(date +%s).db
```
4. Перезапустите сервер

## Что теряется при восстановлении?
- Все пользователи и сообщения
- Чаты и друзья
- История и файлы

БД будет создана пустой. Пользователям придётся зарегистрироваться заново.

## Как предотвратить повреждение?

### 1. busy_timeout (уже включён)
```javascript
db.pragma("busy_timeout = 5000"); // ждёт до 5 секунд если БД занята
```

### 2. Оптимизированный WAL-режим (уже включён)
```javascript
db.pragma("journal_mode = WAL");
db.pragma("synchronous = NORMAL");
db.pragma("cache_size = -64000"); // 64MB кэш
db.pragma("temp_store = MEMORY"); // временные таблицы в памяти
```

### 3. dbSafe wrapper (уже внедрён)
Все операции с БД обернуты в `dbSafe()`, который автоматически восстанавливает БД при повреждении:

```javascript
dbSafe(() => {
  db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(now(), userId);
}, "update_last_seen");
```

### 4. Graceful shutdown (уже внедрён)
```javascript
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
```

### 5. Мониторинг целостности (рекомендуется)
Проверяйте целостность БД раз в час:
```javascript
setInterval(() => {
  try {
    const integrity = db.prepare("PRAGMA integrity_check").get();
    if (integrity.integrity_check !== "ok") {
      console.error(`⚠️ База данных повреждена: ${integrity.integrity_check}`);
      // Отправить алерт
    }
  } catch (e) {
    console.error(`⚠️ Ошибка проверки БД:`, e.message);
  }
}, 3600000); // каждые 60 минут
```

## Диагностика

### Проверить целостность БД
```bash
sqlite3 /data/maxandra.db "PRAGMA integrity_check;"
```

### Посмотреть размер БД
```bash
ls -lh /data/maxandra.db
```

### Посмотреть бэкапы
```bash
ls -lh /data/maxandra.corrupted.*.db
```

### Восстановить из бэкапа
```bash
mv /data/maxandra.db /data/maxandra.corrupted.broken.db
cp /data/maxandra.corrupted.{timestamp}.db /data/maxandra.db
```

## Архитектура защиты

### 1. При запуске
```
Проверка существования файла → Открытие БД → PRAGMA integrity_check
    ↓ (повреждена)
forceRecoverDatabase() → Переименование в бэкап → Создание новой БД
```

### 2. Во время работы
```
Любая операция с БД → dbSafe() → try/catch → SQLITE_CORRUPT?
    ↓ (да)
forceRecoverDatabase() → Повтор операции
```

### 3. При завершении работы
```
SIGTERM/SIGINT → gracefulShutdown()
    → server.close()
    → wss.close()
    → db.close()
    → clearInterval()
```

## Примечания
- Файлы повреждённых БД сохраняются с timestamp для анализа
- Все операции логгируются в stdout
- Сервер продолжает работу даже при повреждении БД (создаёт новую)
- Автоматическое восстановление работает при запуске и во время работы
- Ручное восстановление доступно через `/api/recover-db`
- Graceful shutdown обеспечивает корректное завершение работы
