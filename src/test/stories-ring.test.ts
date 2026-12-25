import { describe, expect, it, vi } from "vitest";
import * as db from "../lib/db";
import { storyRingBackground, sortStoriesAsc, firstUnviewedStoryIndex } from "../components/Stories";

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

  it("sorts chronologically and starts from the first unviewed story", () => {
    const stories = [story("c", 3), story("a", 1), story("b", 2), story("d", 4)];
    const sorted = sortStoriesAsc(stories);
    expect(sorted.map((s) => s.id)).toEqual(["a", "b", "c", "d"]);
    const spy = vi.spyOn(db, "storyViews").mockImplementation((id) => (id === "a" ? [{ user_id: "viewer" } as db.StoryViewDetail] : []));
    expect(firstUnviewedStoryIndex(sorted, "viewer")).toBe(1);
    spy.mockRestore();
  });
});
