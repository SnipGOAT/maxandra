/**
 * Аудитория real-time операций.
 *
 * Раньше любая операция (сообщение, галочка прочтения, реакция) уходила ВСЕМ
 * подключённым клиентам. Здесь считается, кому операция действительно нужна:
 *  - null  — глобальная операция (профили, настройки);
 *  - массив — конкретные пользователи (участники чата, владелец черновика и т.п.).
 *
 * Модуль намеренно не знает про БД: все выборки приходят через `lookup`,
 * поэтому его легко покрыть юнит-тестами.
 */

const ALL = null;

function unique(list) {
  const out = [];
  const seen = new Set();
  for (const v of list) {
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

/**
 * @param {object} op — операция синхронизации (kind + row или плоские поля)
 * @param {{
 *   chatMembers: (chatId: string) => string[],
 *   messageChat: (messageId: string) => string | null,
 *   story: (storyId: string) => { user_id: string, privacy?: string } | null,
 *   friendsOf: (userId: string) => string[],
 * }} lookup
 * @returns {string[] | null} null — всем; [] — никому.
 */
function opAudience(op, lookup) {
  const row = op && op.row && typeof op.row === "object" ? op.row : (op || {});
  const kind = op && op.kind;

  const recipients = new Set();
  const addUsers = (...ids) => { for (const id of unique(ids)) recipients.add(id); };
  const addChats = (...chatIds) => {
    for (const cid of unique(chatIds)) {
      if (!cid) continue;
      for (const uid of lookup.chatMembers(cid) || []) addUsers(uid);
    }
  };
  const chatsOfMessages = (ids) => unique((ids || []).filter(Boolean).map((id) => lookup.messageChat(id)));

  switch (kind) {
    /* ---------- сообщения и всё, что к ним привязано ---------- */
    case "msg.upsert":
      addChats(row.chat_id);
      break;
    case "msg.update":
    case "msg.delete":
      addChats(...chatsOfMessages([op.id ?? row.id]));
      break;
    case "msg.hide":
      addUsers(row.user_id ?? op.user_id);
      break;
    case "react.set":
    case "react.del":
      addChats(...chatsOfMessages([op.message_id ?? row.message_id]));
      break;
    case "read.add":
      addChats(...chatsOfMessages((op.rows || []).map((r) => r && r.message_id)));
      break;
    case "vote.set":
    case "vote.del":
    case "poll.addOption":
      addChats(...chatsOfMessages([op.message_id ?? (op.row && op.row.message_id)]));
      break;
    case "pinmsg.add":
    case "pinmsg.del":
      addChats(row.chat_id ?? op.chat_id);
      break;

    /* ---------- чаты и участники ---------- */
    case "chat.upsert": {
      addChats(row.id);
      for (const m of op.members || []) addUsers(m && m.user_id);
      break;
    }
    case "chat.auto_delete":
    case "chat.rename":
    case "chat.meta":
    case "chat.delete":
    case "member.role":
    case "member.tag":
    case "member.remove":
      addChats(row.chat_id ?? op.chat_id ?? op.id);
      addUsers(row.user_id ?? op.user_id);
      break;
    case "member.add":
      addChats(row.chat_id ?? op.chat_id);
      addUsers(row.user_id ?? op.user_id);
      break;

    /* ---------- личные настройки чата ---------- */
    case "pin.set":
    case "pin.del":
    case "archive.set":
    case "archive.del":
    case "mute.set":
    case "mute.del":
    case "draft.set":
    case "draft.del":
      addUsers(row.user_id ?? op.user_id);
      break;

    /* ---------- друзья ---------- */
    case "friend.add":
    case "friend.del":
      addUsers(row.user_id ?? op.user_id, row.friend_id ?? op.friend_id);
      break;

    /* ---------- истории ---------- */
    case "story.add": {
      const st = lookup.story(row.id ?? op.id);
      const owner = String(row.user_id ?? op.user_id ?? st?.user_id ?? "");
      if (!owner) break;
      addUsers(owner);
      const privacy = String(row.privacy ?? op.privacy ?? st?.privacy ?? "all");
      if (privacy === "friends") addUsers(...(lookup.friendsOf(owner) || []));
      else if (privacy !== "private") return ALL;
      break;
    }
    case "story.update":
    case "story.del": {
      const st = lookup.story(row.id ?? op.id);
      if (!st) break;
      addUsers(st.user_id);
      if (st.privacy === "friends") addUsers(...(lookup.friendsOf(st.user_id) || []));
      else if (st.privacy !== "private") return ALL;
      break;
    }
    case "storyview.add": {
      const st = lookup.story(row.story_id ?? op.story_id);
      if (st) addUsers(st.user_id);
      break;
    }
    case "storylike.set": {
      const st = lookup.story(row.story_id ?? op.story_id);
      if (st) addUsers(st.user_id);
      addUsers(row.user_id ?? op.user_id);
      break;
    }

    /* ---------- настройки ----------
       Полные настройки — только владельцу. Остальным уходит урезанная копия
       (hideLastSeen/readReceipts), поэтому получателей всё равно надо сузить:
       это собеседники по чатам и друзья, а не весь сервер. */
    case "settings.upsert": {
      const owner = row.user_id ?? op.user_id;
      addUsers(owner);
      if (lookup.directPartnersOf) addUsers(...(lookup.directPartnersOf(owner) || []));
      else if (lookup.chatPartnersOf) addUsers(...(lookup.chatPartnersOf(owner) || []));
      if (lookup.friendsOf) addUsers(...(lookup.friendsOf(owner) || []));
      break;
    }

    /* ---------- профиль пользователя ----------
       Раньше уходило ВСЕМ онлайн (null). Теперь — только собеседники по
       личным/групповым чатам и друзья: именно они видят этот профиль в снапшоте. */
    case "user.upsert":
    case "user.patch": {
      const owner = row.id ?? op.id ?? op.user_id;
      addUsers(owner);
      if (lookup.chatPartnersOf) addUsers(...(lookup.chatPartnersOf(owner) || []));
      if (lookup.friendsOf) addUsers(...(lookup.friendsOf(owner) || []));
      break;
    }
    /* Неизвестный kind: никому. Раньше default возвращал ALL — любой клиент
       мог разослать произвольный info-кадр всем онлайн-пользователям. */
    default:
      return [];
  }

  return [...recipients];
}

module.exports = { ALL, opAudience, unique };

/**
 * Кого адресат вправе видеть в списке «в сети»: только контакты, и никогда —
 * пользователей, включивших «скрывать время входа» (hideLastSeen).
 * @param {string[]} online — все, у кого сейчас открыт сокет
 * @param {Set<string>} contacts — контакты получателя (прямые собеседники и друзья)
 * @param {Set<string>} [hiddenSeen] — пользователи, скрывшие время входа
 */
function visibleOnlineFor(online, contacts, hiddenSeen) {
  return unique(online.filter((id) => contacts.has(id) && !(hiddenSeen && hiddenSeen.has(id))));
}

/**
 * Карта lastSeen для рассылки: только контакты; скрывшие время входа не
 * попадают ни в основной список, ни в extraLastSeen (момент ухода).
 */
function visibleLastSeenFor(lastSeen, contacts, hiddenSeen, extraLastSeen) {
  const out = {};
  const keep = (id) => contacts.has(id) && !(hiddenSeen && hiddenSeen.has(id));
  for (const [id, ts] of Object.entries(lastSeen || {})) {
    if (keep(id)) out[id] = ts;
  }
  if (extraLastSeen) {
    for (const [id, ts] of Object.entries(extraLastSeen)) {
      if (keep(id)) out[id] = ts;
    }
  }
  return out;
}

function presenceForContacts(contacts, online, lastSeen, hiddenSeen, extraLastSeen) {
  const onlineOut = [];
  const lastSeenOut = {};
  const base = lastSeen || {};
  const extra = extraLastSeen || {};
  for (const id of contacts || []) {
    if (hiddenSeen && hiddenSeen.has(id)) continue;
    if (online && online.has(id)) onlineOut.push(id);
    if (Object.prototype.hasOwnProperty.call(base, id)) lastSeenOut[id] = base[id];
    if (Object.prototype.hasOwnProperty.call(extra, id)) lastSeenOut[id] = extra[id];
  }
  return { online: onlineOut, lastSeen: lastSeenOut };
}

module.exports.visibleOnlineFor = visibleOnlineFor;
module.exports.visibleLastSeenFor = visibleLastSeenFor;
module.exports.presenceForContacts = presenceForContacts;
