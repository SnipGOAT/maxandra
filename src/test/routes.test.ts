import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  parseRoute, directChatPath, userProfilePath, publicChatPath, chatInvitePath, SAVED_MESSAGES_SLUG,
} from "../lib/router";

describe("routing: usernames, saved messages, public channel/group slugs", () => {
  it("parses direct chat and saved messages routes", () => {
    expect(parseRoute("/chat/alice")).toEqual({ name: "chat", chatId: "alice" });
    expect(parseRoute("/chat/saved_messages")).toEqual({ name: "chat", chatId: SAVED_MESSAGES_SLUG });
    expect(parseRoute("/chat/2ba3db79-6f6e-4492-9ece-140d457009f6")).toEqual({ name: "chat", chatId: "2ba3db79-6f6e-4492-9ece-140d457009f6" });
  });

  it("parses user profile by username (and legacy uuid)", () => {
    expect(parseRoute("/user/bob")).toEqual({ name: "user", userId: "bob" });
    expect(parseRoute("/user/2ba3db79-6f6e-4492-9ece-140d457009f6")).toEqual({ name: "user", userId: "2ba3db79-6f6e-4492-9ece-140d457009f6" });
  });

  it("parses public channel/group routes separately from private invite links", () => {
    expect(parseRoute("/channel/news")).toEqual({ name: "channelLink", code: "news", kind: "channel" });
    expect(parseRoute("/group/team")).toEqual({ name: "channelLink", code: "team", kind: "group" });
    expect(parseRoute("/+abc123")).toEqual({ name: "channelLink", code: "+abc123" });
    expect(parseRoute("/c/abc123")).toEqual({ name: "channelLink", code: "abc123" });
  });

  it("parses the global search page route", () => {
    expect(parseRoute("/search")).toEqual({ name: "search" });
    expect(parseRoute("/search/")).toEqual({ name: "search" });
  });

  it("builds canonical URLs", () => {
    expect(directChatPath({ username: "Alice", id: "id1" })).toBe("/chat/alice");
    expect(directChatPath(null)).toBe("/chat/saved_messages");
    expect(userProfilePath({ username: "Bob", id: "id2" })).toBe("/user/bob");
    expect(userProfilePath({ id: "id2" })).toBe("/user/id2");
    expect(publicChatPath("channel", "news")).toBe("/channel/news");
    expect(publicChatPath("group", "team")).toBe("/group/team");
    expect(chatInvitePath("channel", "public", "news")).toBe("/channel/news");
    expect(chatInvitePath("group", "public", "team")).toBe("/group/team");
    expect(chatInvitePath("channel", "private", "secret")).toBe("/+secret");
    expect(chatInvitePath("group", "private", "secret")).toBe("/+secret");
    expect(chatInvitePath("channel", "public", null)).toBeNull();
  });

  it("keeps forward filtering, share action and slug editing contracts in the UI", () => {
    const parts = readFileSync("src/components/ChatParts.tsx", "utf8");
    expect(parts).toContain('m?.myRole === "owner" || m?.myRole === "admin"');
    const view = readFileSync("src/components/ChatView.tsx", "utf8");
    expect(view).toContain('label={t("Поделиться")}');
    expect(view).toContain("shareMessage");
    expect(view).toContain("/channel/");
    expect(view).toContain("/group/");
    expect(view).toContain("unpinIfMissing: true");
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toContain('root.dataset.wallpaper');
    expect(app).toContain('route.name === "search"');
    expect(app).not.toContain("shell-garland-band");
    const css = readFileSync("src/index.css", "utf8");
    expect(css).not.toContain("shell-garland-band");
    expect(css).toMatch(/\.glass-panel--side,\s*\.glass-panel--top,\s*\.glass-panel--bar\s*\{[^}]*background:\s*transparent\s*!important/);
    expect(css).toContain("--garland-zone: 78px");
    expect(css).toContain("--garland-zone: 82px");
  });
});
