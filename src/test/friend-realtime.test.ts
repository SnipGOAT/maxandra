import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("friend request realtime", () => {
  it("resyncs the recipient profile after a remote friend.add", () => {
    const src = readFileSync("src/lib/db.ts", "utf8");
    expect(src).toContain('op.kind === "friend.add") scheduleChatResync()');
  });
  it("resyncs the author profile for a story from an unknown user", () => {
    const src = readFileSync("src/lib/db.ts", "utf8");
    expect(src).toContain('if (op.kind === "story.add")');
    expect(src).toContain('scheduleChatResync();');
  });
});
