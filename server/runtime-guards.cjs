/** Проверки конфигурации процесса: сейчас поддерживается один экземпляр и один файл SQLite. */
function validateRuntimeConfig({ shardCount, redisUrl }) {
  const fatalErrors = [];
  const warnings = [];
  if (Number(shardCount) !== 1) {
    fatalErrors.push("SHARD_COUNT > 1 не поддерживается: чтение снапшота, поиск и backup/restore работают только с основной БД. Установите SHARD_COUNT=1.");
  }
  if (redisUrl) {
    warnings.push("REDIS_URL задан, но realtime-рассылка, звонки и presence работают только на одном экземпляре; запускайте сервер на одном экземпляре (single instance).");
  }
  return { fatalErrors, warnings };
}

module.exports = { validateRuntimeConfig };
