/**
 * Сериализация операций записи.
 *
 * Драйвер sqlite3 в TypeORM использует ОДНО соединение (SqliteDriver.createQueryRunner
 * всегда возвращает общий runner), поэтому параллельные `manager.transaction()`
 * ломают savepoints друг друга ("no such savepoint: typeorm_N").
 *
 * Мьютекс делает последовательности из нескольких записей атомарными относительно
 * других операций записи в этом процессе, а компенсирующие удаления в сервисах
 * восстанавливают согласованность, если запрос упал в середине.
 */
let tail: Promise<unknown> = Promise.resolve()

export function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn)
  tail = run.then(() => undefined, () => undefined)
  return run
}

/** Только для тестов: ждёт, пока очередь записи опустеет. */
export function writeLockDrained(): Promise<void> {
  return tail.then(() => undefined, () => undefined)
}
