/** Учёт незавершённых загрузок и резерва квоты пользователя. */
function createUploadQuota() {
  const owners = new Map(); /* uploadId -> { userId, size } */
  const reserved = new Map(); /* userId -> bytes */
  const normalizeSize = (size) => Math.max(0, Number(size) || 0);

  return {
    track(id, userId, size) {
      if (owners.has(id)) return;
      const bytes = normalizeSize(size);
      owners.set(id, { userId, size: bytes });
      reserved.set(userId, (reserved.get(userId) || 0) + bytes);
    },
    release(id, expectedUserId) {
      const entry = owners.get(id);
      if (!entry) return false;
      if (expectedUserId && entry.userId !== expectedUserId) return false;
      owners.delete(id);
      const left = (reserved.get(entry.userId) || 0) - entry.size;
      if (left > 0) reserved.set(entry.userId, left);
      else reserved.delete(entry.userId);
      return true;
    },
    reservedFor(userId, excludeId) {
      let total = reserved.get(userId) || 0;
      if (excludeId) {
        const entry = owners.get(excludeId);
        if (entry && entry.userId === userId) total -= entry.size;
      }
      return Math.max(0, total);
    },
  };
}

function quotaAllows(savedBytes, reservedBytes, addBytes, quotaBytes) {
  return (Number(savedBytes) || 0) + (Number(reservedBytes) || 0) + (Number(addBytes) || 0) <= quotaBytes;
}

module.exports = { createUploadQuota, quotaAllows };
