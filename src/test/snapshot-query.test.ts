import { describe, it, expect, beforeAll } from "vitest";
import { createRequire } from "node:module";

type SnapshotQuery = {
  loadFullSnapshotMessages: (
    db: any,
    chatIds: string[],
    me: string,
    nowTs: number,
    limit?: number
  ) => Array<Record<string, unknown>>;
  loadRowsForMessageIds: (db: any, table: string, ids: string[], chunkSize?: number) => Array<Record<string, unknown>>;
};

let DatabaseSync: new (path: string) => any;
let sq: SnapshotQuery;
let db: any;

beforeAll(async () => {
  const req = createRequire(import.meta.url);
  const sqlite = req("node:sqlite") as { DatabaseSync: new (path: string) => any };
  DatabaseSync = sqlite.DatabaseSync;
  sq = (await import("../../server/snapshot-query.cjs")) as unknown as SnapshotQuery;
  db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE messages(id TEXT PRIMARY KEY, chat_id TEXT, sender_id TEXT, created_at INTEGER, text TEXT, scheduled_ts INTEGER, thread_post_id TEXT);
    CREATE INDEX idx_messages_chat ON messages(chat_id, created_at);
    CREATE TABLE reactions(message_id TEXT, user_id TEXT, emoji TEXT, created_at INTEGER);
    CREATE TABLE message_hides(message_id TEXT, user_id TEXT, hidden_at INTEGER, PRIMARY KEY(message_id, user_id));
  `);
  const ins = db.prepare("INSERT INTO messages(id,chat_id,sender_id,created_at,text,scheduled_ts) VALUES(?,?,?,?,?,?)");
  for (let i = 1; i <= 510; i++) ins.run(`m${i}`, "c1", "u1", i, `text ${i}`, null);
  ins.run("future", "c1", "u2", 2000, "FUTURE", 2000);
  ins.run("c2a", "c2", "u2", 5, "two a", null);
  ins.run("c2b", "c2", "u2", 6, "two b", null);
});

describe("snapshot-query", () => {
  it("берёт последние N сообщений на чат с учётом видимости отложенных и сортирует по времени", () => {
    const rows = sq.loadFullSnapshotMessages(db, ["c1", "c2"], "u1", 1000, 500);
    expect(rows).toHaveLength(502);
    expect(rows.some((r) => r.id === "future")).toBe(false);
    expect(rows[0].id).toBe("c2a");
    expect(rows[1].id).toBe("c2b");
    expect(rows[2].id).toBe("m11");
    expect(rows[rows.length - 1].id).toBe("m510");
    expect(rows[2]).not.toHaveProperty("__rowid");
  });

  it("подгружает реакции для большого числа id чанками", () => {
    const ins = db.prepare("INSERT INTO reactions VALUES(?,?,?,?)");
    const ids: string[] = [];
    for (let i = 0; i < 700; i++) {
      ids.push(`m${i + 1}`);
      ins.run(`m${i + 1}`, "u1", "👍", i);
    }
    const rows = sq.loadRowsForMessageIds(db, "reactions", ids, 300);
    expect(rows).toHaveLength(700);
  });
});
