/** Гарантирует, что создатель группы/канала имеет роль владельца (полные админ-права).
 *  Нужно для старых чатов, созданных до появления ролей: если владельца нет,
 *  создатель повышается до owner. Существующий owner не перезаписывается. */
function ensureChatOwners(db) {
  try {
    return db.prepare(`
      UPDATE chat_members SET role = 'owner'
      WHERE role <> 'owner'
        AND EXISTS (
          SELECT 1 FROM chats c
          WHERE c.id = chat_members.chat_id
            AND c.type IN ('group', 'channel')
            AND c.created_by = chat_members.user_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM chat_members o
          WHERE o.chat_id = chat_members.chat_id AND o.role = 'owner'
        )
    `).run().changes;
  } catch { return 0; }
}
module.exports = { ensureChatOwners };
