import { describe, it, expect } from "vitest";
import { parseMentionTrigger, mentionCandidates, applyMention } from "../lib/mentions";

describe("@упоминания участников группы", () => {
  const members = [
    { id: "1", name: "Alice", username: "alice_ru" },
    { id: "2", name: "Bob", username: "bob_ru" },
    { id: "3", name: "Anna", username: "anna_ru" },
  ];
  it("распознаёт @логин только в группах", () => {
    expect(parseMentionTrigger("привет @bo", true)).toEqual({ query: "bo", start: 7 });
    expect(parseMentionTrigger("привет @bo", false)).toBeNull();
    expect(parseMentionTrigger("email@test", true)).toEqual({ query: "test", start: 5 });
    expect(parseMentionTrigger("без собаки", true)).toBeNull();
  });
  it("подбирает участников по началу логина, исключая себя", () => {
    expect(mentionCandidates(members, "", "1").map((m) => m.username)).toEqual(["bob_ru", "anna_ru"]);
    expect(mentionCandidates(members, "an", "1").map((m) => m.username)).toEqual(["anna_ru"]);
    expect(mentionCandidates(members, "zz", "1")).toEqual([]);
  });
  it("подставляет логин и сохраняет остаток текста", () => {
    expect(applyMention("привет @bo как дела", 7, "bob_ru")).toEqual({ text: "привет @bob_ru как дела", cursor: 15 });
  });
});
