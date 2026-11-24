import { describe, it, expect } from "vitest";
import {
  activeTypists, isTypingActive, typingPreview, typingPreviewMany, onlyVisibleReads,
  mergePresenceAll, prunePresenceMap, mergeLastSeen, groupAllRead,
} from "./realtime";

describe("real-time: индикатор «печатает…»", () => {
  const now = 1_000_000;

  it("активен, пока не истёк срок жизни события", () => {
    expect(isTypingActive({ name: "Аня", until: now + 1 }, now)).toBe(true);
  });

  it("гаснет сразу после истечения срока (без ожидания очистки)", () => {
    expect(isTypingActive({ name: "Аня", until: now }, now)).toBe(false);
    expect(isTypingActive({ name: "Аня", until: now - 1 }, now)).toBe(false);
    expect(isTypingActive(undefined, now)).toBe(false);
  });

  it("в личном чате не показывает имя, в группе — показывает автора", () => {
    const t = { name: "Аня", until: now + 1000 };
    expect(typingPreview(t, "direct", now)).toBe("печатает…");
    expect(typingPreview(t, "group", now)).toBe("Аня печатает…");
    expect(typingPreview(t, "channel", now)).toBe("Аня печатает…");
  });

  it("не показывает превью для просроченного или отсутствующего события", () => {
    expect(typingPreview({ name: "Аня", until: now - 1 }, "direct", now)).toBeNull();
    expect(typingPreview(undefined, "group", now)).toBeNull();
  });

  it("в группе перечисляет нескольких печатающих и отбрасывает просроченных", () => {
    const list = [
      { name: "Аня", until: now + 1000 },
      { name: "Борис", until: now + 1000 },
      { name: "Вера", until: now - 1 },
    ];
    expect(activeTypists(list, now).map((t) => t.name)).toEqual(["Аня", "Борис"]);
    expect(typingPreviewMany(list, "group", now)).toBe("Аня и Борис печатают…");
    expect(typingPreviewMany(list, "direct", now)).toBe("печатает…");
  });

  it("для трёх и более печатающих не раздувает строку именами", () => {
    const list = ["Аня", "Борис", "Вера"].map((name) => ({ name, until: now + 1000 }));
    expect(typingPreviewMany(list, "channel", now)).toBe("Несколько человек печатают…");
  });

  it("возвращает null, когда никто не печатает", () => {
    expect(typingPreviewMany([], "group", now)).toBeNull();
    expect(typingPreviewMany([{ name: "Аня", until: now }], "direct", now)).toBeNull();
  });
});

describe("real-time: галочки прочтения и приватность", () => {
  const rows = [
    { message_id: "m1", user_id: "u1" },
    { message_id: "m2", user_id: "u1" },
    { message_id: "m1", user_id: "u2" },
  ];

  it("скрывает прочтение от тех, кто отключил отчёты", () => {
    const visible = onlyVisibleReads(rows, (uid) => uid !== "u2");
    expect(visible.map((r) => `${r.message_id}:${r.user_id}`)).toEqual(["m1:u1", "m2:u1"]);
  });

  it("по умолчанию оставляет все отметки", () => {
    expect(onlyVisibleReads(rows, () => true)).toHaveLength(3);
  });

  it("опрашивает настройки каждого пользователя не больше одного раза", () => {
    const asked: string[] = [];
    onlyVisibleReads(rows, (uid) => { asked.push(uid); return true; });
    expect(asked).toEqual(["u1", "u2"]);
  });
});

describe("real-time: присутствие (в сети)", () => {
  it("при неизменном составе онлайн возвращает прежний объект (без перерисовок)", () => {
    const prev = { u1: 100 };
    const next = mergePresenceAll(prev, ["u1"], "me", 200);
    expect(next).toBe(prev);
  });

  it("при изменении состава создаёт новую карту с текущим временем", () => {
    const next = mergePresenceAll({ u1: 100 }, ["u1", "u2"], "me", 200);
    expect(next).toEqual({ u1: 200, u2: 200 });
  });

  it("не включает самого пользователя", () => {
    expect(mergePresenceAll({}, ["me", "u1"], "me", 5)).toEqual({ u1: 5 });
    expect(mergePresenceAll({}, ["me", "u1"], null, 5)).toEqual({ me: 5, u1: 5 });
  });

  it("протухшая запись удаляется, свежая — остаётся", () => {
    const prev = { u1: 0, u2: 29_000 };
    const next = prunePresenceMap(prev, 30_000, 30_000);
    expect(next).toEqual({ u2: 29_000 });
  });

  it("если ничего не протухло — возвращает прежний объект", () => {
    const prev = { u1: 29_999 };
    expect(prunePresenceMap(prev, 30_000, 30_000)).toBe(prev);
  });

  it("lastSeen онлайн-пользователей не сохраняется (их время ухода придёт отдельно)", () => {
    const prev = { u1: 100 };
    const next = mergeLastSeen(prev, { u1: 999, u2: 500 }, ["u1"]);
    expect(next).toEqual({ u1: 100, u2: 500 });
  });

  it("без изменений возвращает прежний объект lastSeen", () => {
    const prev = { u2: 500 };
    expect(mergeLastSeen(prev, { u2: 500, u1: 999 }, ["u1"])).toBe(prev);
  });
});

describe("real-time: групповые галочки «прочитано»", () => {
  it("акцентные галочки зажигаются, только когда прочли все", () => {
    expect(groupAllRead(["u1", "u2"], ["u1", "u2"])).toBe(true);
    expect(groupAllRead(["u1"], ["u1", "u2"])).toBe(false);
  });

  it("частичное прочтение — не «прочитано» (остаются бледные «доставлено»)", () => {
    expect(groupAllRead(["u1", "u2", "u3"], ["u1", "u2"])).toBe(true);
    expect(groupAllRead([], ["u1"])).toBe(false);
  });

  it("нет видимых читателей — не «прочитано»", () => {
    expect(groupAllRead(["u1"], [])).toBe(false);
    expect(groupAllRead([], [])).toBe(false);
  });
});
