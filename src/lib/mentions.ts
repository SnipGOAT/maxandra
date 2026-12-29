/* @упоминания участников группы по логину. */
export interface MentionMember {
  id: string;
  name: string;
  username: string;
  avatar?: string | null;
  video_avatar?: string | null;
}

export function parseMentionTrigger(valueBeforeCursor: string, enabled: boolean): { query: string; start: number } | null {
  if (!enabled) return null;
  const m = String(valueBeforeCursor || "").match(/@([a-z0-9_.-]{0,24})$/i);
  if (!m) return null;
  const query = m[1] || "";
  return { query: query.toLowerCase(), start: m.index! };
}

export function mentionCandidates<T extends MentionMember>(members: T[], query: string, selfId: string): T[] {
  const q = String(query || "").toLowerCase();
  return members
    .filter((m) => !!m && m.id !== selfId && typeof m.username === "string" && m.username.toLowerCase().startsWith(q))
    .slice(0, 8);
}

export function applyMention(text: string, triggerStart: number, username: string): { text: string; cursor: number } {
  const before = text.slice(0, triggerStart);
  const after = text.slice(triggerStart);
  const restMatch = after.match(/^@[a-z0-9_.-]{0,24}(.*)$/is);
  const rest = restMatch ? restMatch[1] : after;
  const inserted = `@${username}`;
  const suffix = rest.startsWith(" ") ? rest : " " + rest;
  return { text: before + inserted + suffix, cursor: before.length + inserted.length + (suffix ? 1 : 0) };
}
