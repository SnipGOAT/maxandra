import { describe, it, expect, beforeEach } from "vitest";
import { loadSearchHistory, recordSearchQuery, recordSearchVisit, clearSearchHistory, removeSearchVisit } from "../lib/searchHistory";

describe("история глобального поиска", () => {
  beforeEach(() => localStorage.clear());

  it("хранит последние запросы без дублей и ограничивает длину", () => {
    for (let i = 0; i < 12; i++) recordSearchQuery("u1", `запрос ${i}`);
    const h = loadSearchHistory("u1");
    expect(h.queries.length).toBe(8);
    expect(h.queries[0]).toBe("запрос 11");
    recordSearchQuery("u1", "запрос 11");
    expect(loadSearchHistory("u1").queries.filter((q) => q === "запрос 11").length).toBe(1);
  });

  it("запоминает посещения и удаляет их по одному и все сразу", () => {
    recordSearchVisit("u1", { kind: "user", id: "bob", title: "Боб", query: "боб" });
    recordSearchVisit("u1", { kind: "chat", id: "c1", title: "Группа", query: "группа" });
    recordSearchVisit("u1", { kind: "user", id: "bob", title: "Боб", query: "боб" });
    let h = loadSearchHistory("u1");
    expect(h.visits.map((v) => v.id)).toEqual(["bob", "c1"]);
    expect(h.queries).toEqual(["боб", "группа"]);
    h = removeSearchVisit("u1", "chat", "c1");
    expect(h.visits.map((v) => v.id)).toEqual(["bob"]);
    h = clearSearchHistory("u1");
    expect(h.queries).toEqual([]);
    expect(h.visits).toEqual([]);
    expect(loadSearchHistory("u1").visits).toEqual([]);
  });
});
