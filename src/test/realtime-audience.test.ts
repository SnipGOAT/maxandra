import { describe, it, expect, beforeAll } from "vitest";

type Op = { kind: string } & Record<string, unknown>;
type Lookup = {
  chatMembers: (chatId: string) => string[];
  messageChat: (messageId: string) => string | null;
  story: (storyId: string) => { user_id: string; privacy?: string } | null;
  friendsOf?: (userId: string) => string[];
  chatPartnersOf?: (userId: string) => string[];
  directPartnersOf?: (userId: string) => string[];
};
let audience: {
  ALL: null;
  opAudience: (op: Op, lookup: Lookup) => string[] | null;
  visibleOnlineFor: (online: string[], contacts: Set<string>, hiddenSeen?: Set<string>) => string[];
  visibleLastSeenFor: (lastSeen: Record<string, number>, contacts: Set<string>, hiddenSeen?: Set<string>, extraLastSeen?: Record<string, number> | null) => Record<string, number>;
  presenceForContacts: (
    contacts: Set<string>,
    online: Set<string>,
    lastSeen: Record<string, number>,
    hiddenSeen?: Set<string>,
    extraLastSeen?: Record<string, number> | null
  ) => { online: string[]; lastSeen: Record<string, number> };
};

beforeAll(async () => {
  const mod = await import("../../server/realtime-audience.cjs");
  audience = mod as typeof audience;
});

const lookup: Lookup = {
  chatMembers: (chatId) => ({ c1: ["u1", "u2"], c2: ["u2", "u3"] }[chatId] ?? []),
  messageChat: (id) => ({ m1: "c1", m2: "c2", m3: "c3" }[id] ?? null),
  story: (id) => ({ s1: { user_id: "u1", privacy: "private" }, s2: { user_id: "u1", privacy: "friends" }, s3: { user_id: "u1", privacy: "all" } }[id] ?? null),
  friendsOf: () => ["u4"],
  chatPartnersOf: () => ["u2", "u3"],
  directPartnersOf: () => ["u2"],
};

describe("real-time: аудитория операций", () => {
  it("сообщение уходит только участникам его чата", () => {
    expect(audience.opAudience({ kind: "msg.upsert", row: { id: "m1", chat_id: "c1" } }, lookup)).toEqual(["u1", "u2"]);
  });

  it("удаление и реакции определяют чат по message_id до применения операции", () => {
    expect(audience.opAudience({ kind: "msg.delete", id: "m2" }, lookup)).toEqual(["u2", "u3"]);
    expect(audience.opAudience({ kind: "react.set", row: { message_id: "m1" } }, lookup)).toEqual(["u1", "u2"]);
  });

  it("прочтения могут относиться к нескольким чатам без дублей", () => {
    expect(audience.opAudience({ kind: "read.add", rows: [{ message_id: "m1" }, { message_id: "m2" }] }, lookup)).toEqual(["u1", "u2", "u3"]);
  });

  it("удаление участника доходит и до самого удалённого", () => {
    expect(audience.opAudience({ kind: "member.remove", chat_id: "c1", user_id: "u2" }, lookup)).toEqual(["u1", "u2"]);
  });

  it("черновик и закрепление остаются личными", () => {
    expect(audience.opAudience({ kind: "draft.set", row: { user_id: "u1", chat_id: "c1" } }, lookup)).toEqual(["u1"]);
    expect(audience.opAudience({ kind: "pin.set", user_id: "u1", chat_id: "c1" }, lookup)).toEqual(["u1"]);
  });

  it("настройки получают владелец, собеседники по личным чатам и друзья — но не участники групп/каналов", () => {
    expect(audience.opAudience({ kind: "settings.upsert", row: { user_id: "u1" } }, lookup)).toEqual(["u1", "u2", "u4"]);
  });

  it("истории: личная — только автору, для друзей — друзьям, публичная — всем", () => {
    expect(audience.opAudience({ kind: "story.add", row: { id: "s1" } }, lookup)).toEqual(["u1"]);
    expect(audience.opAudience({ kind: "story.add", row: { id: "s2" } }, lookup)).toEqual(["u1", "u4"]);
    expect(audience.opAudience({ kind: "story.add", row: { id: "s3" } }, lookup)).toBeNull();
  });

  it("профиль уходит только собеседникам и друзьям, неизвестная операция — никому", () => {
    expect(audience.opAudience({ kind: "user.patch", row: { id: "u1" } }, lookup)).toEqual(["u1", "u2", "u3", "u4"]);
    expect(audience.opAudience({ kind: "something.new" }, lookup)).toEqual([]);
  });
});

describe("real-time: видимость «в сети» и last seen", () => {
  const contacts = new Set(["u1", "u2", "u3"]);

  it("онлайн видят только контакты", () => {
    expect(audience.visibleOnlineFor(["u1", "u9"], contacts)).toEqual(["u1"]);
  });

  it("скрывший время входа (hideLastSeen) не появляется в чужом «в сети»", () => {
    const hidden = new Set(["u2"]);
    expect(audience.visibleOnlineFor(["u1", "u2"], contacts, hidden)).toEqual(["u1"]);
    /* себя скрывший продолжает видеть других — приватность односторонняя */
    expect(audience.visibleOnlineFor(["u1", "u2"], new Set(["u2", "u1"]), hidden)).toEqual(["u1"]);
  });

  it("lastSeen и extraLastSeen скрывших не протекают", () => {
    const hidden = new Set(["u2"]);
    const ls = audience.visibleLastSeenFor({ u1: 100, u9: 200 }, contacts, hidden, { u2: 300 });
    expect(ls).toEqual({ u1: 100 });
  });

  it("extraLastSeen попадает в карту только для контактов", () => {
    const ls = audience.visibleLastSeenFor({}, contacts, undefined, { u1: 111, u9: 999 });
    expect(ls).toEqual({ u1: 111 });
  });

  it("presence собирается по контактам получателя, а не перебором всех онлайн", () => {
    const payload = audience.presenceForContacts(
      contacts,
      new Set(["u1", "u2", "u9"]),
      { u1: 100, u2: 200, u9: 300 },
      new Set(["u2"]),
      { u3: 400, u9: 500 }
    );
    expect(payload.online.sort()).toEqual(["u1"]);
    expect(payload.lastSeen).toEqual({ u1: 100, u3: 400 });
  });
});
