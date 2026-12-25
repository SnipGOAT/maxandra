/** Точечные запросы для полного снапшота: не ранжируем всю историю сообщений. */
const CHILD_TABLES = new Set(["message_reads", "reactions", "poll_votes"]);

function loadFullSnapshotMessages(db, chatIds, me, nowTs, limit = 500) {
  const uniqueChats = [...new Set((chatIds || []).filter(Boolean).map(String))];
  if (!uniqueChats.length) return [];
  const cap = Math.max(1, Math.min(1000, Number(limit) || 500));
  const stmt = db.prepare(
    `SELECT m.*, m.rowid AS __rowid FROM messages m
     WHERE m.chat_id=?
       AND (m.sender_id=? OR m.scheduled_ts IS NULL OR m.scheduled_ts<=?)
       AND (m.thread_post_id IS NULL OR m.thread_post_id='')
       AND NOT EXISTS (SELECT 1 FROM message_hides mh WHERE mh.message_id=m.id AND mh.user_id=?)
     ORDER BY m.created_at DESC, m.rowid DESC
     LIMIT ?`
  );
  const rows = [];
  for (const chatId of uniqueChats) rows.push(...stmt.all(chatId, me, nowTs, me, cap));
  rows.sort((a, b) => (Number(a.created_at) - Number(b.created_at)) || (Number(a.__rowid) - Number(b.__rowid)));
  for (const row of rows) delete row.__rowid;
  return rows;
}

function loadRowsForMessageIds(db, table, ids, chunkSize = 400) {
  if (!CHILD_TABLES.has(table)) throw new Error("bad table");
  const uniqueIds = [...new Set((ids || []).filter(Boolean).map(String))];
  if (!uniqueIds.length) return [];
  const size = Math.max(1, Math.min(900, Number(chunkSize) || 400));
  const out = [];
  for (let i = 0; i < uniqueIds.length; i += size) {
    const chunk = uniqueIds.slice(i, i + size);
    const placeholders = chunk.map(() => "?").join(",");
    out.push(...db.prepare(`SELECT * FROM ${table} WHERE message_id IN (${placeholders})`).all(...chunk));
  }
  return out;
}

module.exports = { loadFullSnapshotMessages, loadRowsForMessageIds };
