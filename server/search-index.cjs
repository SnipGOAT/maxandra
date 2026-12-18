/** Полнотекстовый индекс сообщений (FTS5 trigram) для серверного поиска. */
const INDEX_VERSION = 1;

function normalizeSearchQuery(raw) {
  return String(raw ?? "").trim().toLowerCase().slice(0, 200);
}

function ftsPhraseFor(q) {
  if (!q || q.length < 3) return null;
  return '"' + q.replace(/"/g, '""') + '"';
}

function ensureSearchIndex(db) {
  try {
    db.exec("CREATE TABLE IF NOT EXISTS search_index_meta(name TEXT PRIMARY KEY, version INTEGER NOT NULL)");
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        text, content='messages', content_rowid='rowid', tokenize='trigram'
      );
      DROP TRIGGER IF EXISTS messages_fts_ai;
      DROP TRIGGER IF EXISTS messages_fts_ad;
      DROP TRIGGER IF EXISTS messages_fts_au;
      CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
      END;
      CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, text) VALUES('delete', old.rowid, old.text);
      END;
      CREATE TRIGGER messages_fts_au AFTER UPDATE OF text ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, text) VALUES('delete', old.rowid, old.text);
        INSERT INTO messages_fts(rowid, text) VALUES (new.rowid, new.text);
      END;
    `);
    const row = db.prepare("SELECT version FROM search_index_meta WHERE name=?").get("messages_fts_trigram");
    if (!row || Number(row.version) !== INDEX_VERSION) {
      db.exec("INSERT INTO messages_fts(messages_fts) VALUES('rebuild')");
      db.prepare(`
        INSERT INTO search_index_meta(name, version) VALUES(?, ?)
        ON CONFLICT(name) DO UPDATE SET version=excluded.version
      `).run("messages_fts_trigram", INDEX_VERSION);
    }
    return true;
  } catch (e) {
    console.warn("⚠️ Полнотекстовый поиск недоступен, используется fallback:", e.message);
    return false;
  }
}

module.exports = { normalizeSearchQuery, ftsPhraseFor, ensureSearchIndex };
