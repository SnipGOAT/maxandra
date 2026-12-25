import { describe, expect, it, vi } from "vitest";
import * as db from "../lib/db";
import { storyRingBackground, sortStoriesAsc, firstUnviewedStoryIndex, groupStoriesByAuthor } from "../components/Stories";

function story(id: string, createdAt: number): db.StoryRow {
  return { id, user_id: "u1", data: "data:image/png;base64,AA", caption: "", created_at: createdAt, duration_h: 24, privacy: "all", saved: false };
}

describe("stories ring segments", () => {
  it("draws one segment per story when an author has more than three stories", () => {
    const stories = [story("a", 1), story("b", 2), story("c", 3), story("d", 4), story("e", 5)];
    const spy = vi.spyOn(db, "storyViews").mockImplementation((id) => (id === "a" ? [] : []));
    const bg = storyRingBackground(stories, "viewer", "rgb(1, 2, 3)", "rgb(4, 5, 6)");
    expect(bg).toContain("conic-gradient(");
    expect(bg.match(/rgb\(1, 2, 3\)/g)?.length).toBe(5);
    const stops = bg.split(",").length;
    expect(stops).toBeGreaterThanOrEqual(15);
    spy.mockRestore();
  });

  it("colors viewed segments separately while keeping the same single ring", () => {
    const stories = [story("a", 1), story("b", 2), story("c", 3), story("d", 4)];
    const spy = vi.spyOn(db, "storyViews").mockImplementation((id) => (id === "a" || id === "b" ? [{ user_id: "viewer" } as db.StoryViewDetail] : []));
    const bg = storyRingBackground(stories, "viewer", "rgb(1, 2, 3)", "rgb(4, 5, 6)");
    expect(bg.match(/rgb\(4, 5, 6\)/g)?.length).toBe(2);
    expect(bg.match(/rgb\(1, 2, 3\)/g)?.length).toBe(2);
    spy.mockRestore();
  });

  it("groups any number of stories by author into exactly one circle", () => {
    const stories = Array.from({ length: 10 }, (_, i) => story("s" + i, i + 1));
    const groups = groupStoriesByAuthor(stories);
    expect(groups).toHaveLength(1);
    expect(groups[0].authorId).toBe("u1");
    expect(groups[0].stories.map((s) => s.id)).toEqual(stories.map((s) => s.id));
    const bg = storyRingBackground(groups[0].stories, "viewer", "rgb(1, 2, 3)", "rgb(4, 5, 6)");
    expect(bg.match(/rgb\(1, 2, 3\)/g)?.length).toBe(10);
    expect((bg.match(/deg/g) || []).length).toBeGreaterThanOrEqual(30);
    // дубликаты по id не создают лишних сегментов/групп
    const withDup = groupStoriesByAuthor([...stories, stories[0], { ...stories[0], id: "s0" }]);
    expect(withDup).toHaveLength(1);
    expect(withDup[0].stories).toHaveLength(10);
  });

  it("keeps separate authors as separate circles", () => {
    const a = story("a1", 1);
    const b = { ...story("b1", 2), user_id: "u2" };
    const groups = groupStoriesByAuthor([a, b, { ...a, id: "a2", created_at: 3 }]);
    expect(groups.map((g) => g.authorId).sort()).toEqual(["u1", "u2"]);
    expect(groups.find((g) => g.authorId === "u1")!.stories.map((s) => s.id)).toEqual(["a1", "a2"]);
  });

  it("sorts chronologically and starts from the first unviewed story", () => {
    const stories = [story("c", 3), story("a", 1), story("b", 2), story("d", 4)];
    const sorted = sortStoriesAsc(stories);
    expect(sorted.map((s) => s.id)).toEqual(["a", "b", "c", "d"]);
    const spy = vi.spyOn(db, "storyViews").mockImplementation((id) => (id === "a" ? [{ user_id: "viewer" } as db.StoryViewDetail] : []));
    expect(firstUnviewedStoryIndex(sorted, "viewer")).toBe(1);
    spy.mockRestore();
  });
});
