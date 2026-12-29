/* Недавние поисковые запросы и открытые из глобального поиска цели. */
export interface RecentSearchVisit {
  kind: "chat" | "user";
  id: string;
  title: string;
  subtitle?: string;
  query?: string;
  ts: number;
}
export interface SearchHistory {
  queries: string[];
  visits: RecentSearchVisit[];
}

const MAX_QUERIES = 8;
const MAX_VISITS = 12;
const KEY_PREFIX = "maxandra.searchHistory.v1.";

function key(userId: string): string { return KEY_PREFIX + userId; }

export function loadSearchHistory(userId: string): SearchHistory {
  try {
    const raw = localStorage.getItem(key(userId));
    if (!raw) return { queries: [], visits: [] };
    const p = JSON.parse(raw) as Partial<SearchHistory>;
    const queries = Array.isArray(p.queries) ? p.queries.filter((q): q is string => typeof q === "string" && !!q.trim()).slice(0, MAX_QUERIES) : [];
    const visits = Array.isArray(p.visits)
      ? p.visits.filter((v): v is RecentSearchVisit => !!v && (v.kind === "chat" || v.kind === "user") && typeof v.id === "string" && typeof v.title === "string").slice(0, MAX_VISITS)
      : [];
    return { queries, visits };
  } catch { return { queries: [], visits: [] }; }
}

function save(userId: string, h: SearchHistory): void {
  try { localStorage.setItem(key(userId), JSON.stringify(h)); } catch { /* noop */ }
}

export function recordSearchQuery(userId: string, query: string): SearchHistory {
  const q = String(query || "").trim().slice(0, 120);
  const h = loadSearchHistory(userId);
  if (q) {
    h.queries = [q, ...h.queries.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX_QUERIES);
    save(userId, h);
  }
  return h;
}

export function recordSearchVisit(userId: string, visit: Omit<RecentSearchVisit, "ts">): SearchHistory {
  const h = loadSearchHistory(userId);
  const v: RecentSearchVisit = { ...visit, title: String(visit.title || "").slice(0, 120), ts: Date.now() };
  h.visits = [v, ...h.visits.filter((x) => !(x.kind === v.kind && x.id === v.id))].slice(0, MAX_VISITS);
  if (v.query && v.query.trim()) {
    const q = v.query.trim();
    h.queries = [q, ...h.queries.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX_QUERIES);
  }
  save(userId, h);
  return h;
}

export function removeSearchVisit(userId: string, kind: RecentSearchVisit["kind"], id: string): SearchHistory {
  const h = loadSearchHistory(userId);
  h.visits = h.visits.filter((v) => !(v.kind === kind && v.id === id));
  save(userId, h);
  return h;
}

export function clearSearchHistory(userId: string): SearchHistory {
  const h: SearchHistory = { queries: [], visits: [] };
  save(userId, h);
  return h;
}

export function removeSearchQuery(userId: string, query: string): SearchHistory {
  const h = loadSearchHistory(userId);
  h.queries = h.queries.filter((q) => q !== query);
  save(userId, h);
  return h;
}
