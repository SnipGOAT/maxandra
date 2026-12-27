import { translate as __t } from "./i18n";
/**
 * Мелочи для отображения real-time статусов.
 * Вынесены отдельно, чтобы их можно было покрыть тестами без React и БД.
 */

export interface TypingLike { name: string; until: number }

/**
 * Оставляет только «видимые» отметки о прочтении: пользователи, отключившие
 * «Отчёты о прочтении», не должны зажигать галочки у собеседников.
 * Результат кэшируется по user_id, чтобы не дёргать БД на каждую строку.
 */
export function onlyVisibleReads<T extends { user_id: string }>(
  rows: T[],
  enabled: (userId: string) => boolean
): T[] {
  const receipts = new Map<string, boolean>();
  return rows.filter((r) => {
    let ok = receipts.get(r.user_id);
    if (ok === undefined) { ok = enabled(r.user_id); receipts.set(r.user_id, ok); }
    return ok;
  });
}

/** Активно ли событие «печатает» (живёт ~3,2 с с момента последнего ввода). */
export function isTypingActive(t: TypingLike | null | undefined, now = Date.now()): t is TypingLike {
  return !!t && t.until > now;
}

/** Оставляет только тех, кто печатает прямо сейчас. */
export function activeTypists<T extends TypingLike>(list: T[] | null | undefined, now = Date.now()): T[] {
  return (list ?? []).filter((t) => isTypingActive(t, now));
}

/**
 * Групповые галочки «прочитано»: true, только если сообщение прочли ВСЕ
 * участники, от которых это видно (с включёнными отчётами о прочтении).
 * Если прочёл лишь один из группы — акцентные галочки не зажигаются
 * (иначе «прочитал один» неотличим от «прочитали все»).
 */
export function groupAllRead(readers: Iterable<string>, required: Iterable<string>): boolean {
  const have = new Set(readers);
  let any = false;
  for (const id of required) {
    any = true;
    if (!have.has(id)) return false;
  }
  return any;
}

/**
 * Новая карта «в сети» по данным presence-all.
 * При неизменном составе возвращает prev без создания нового объекта —
 * иначе весь интерфейс перерисовывался бы на каждую рассылку (раз в 15 с).
 */
export function mergePresenceAll(
  prev: Record<string, number>,
  online: string[],
  meId: string | null | undefined,
  now = Date.now()
): Record<string, number> {
  const incoming = online.filter((id) => !meId || id !== meId);
  const keys = Object.keys(prev);
  if (keys.length === incoming.length && incoming.every((id) => prev[id] !== undefined)) return prev;
  const map: Record<string, number> = {};
  incoming.forEach((id) => { map[id] = now; });
  return map;
}

/**
 * Убирает протухшие отметки присутствия (локальный режим: heartbeat раз в 8 с,
 * протухание — 30 с). В облачном режиме НЕ применяется: там presence-all каждые
 * 15 с полностью заменяет карту, а протухание по метке времени стирало бы живые
 * записи, из-за чего статус «в сети» периодически исчезал.
 */
export function prunePresenceMap(
  prev: Record<string, number>,
  now = Date.now(),
  maxAgeMs = 30000
): Record<string, number> {
  const next = Object.fromEntries(Object.entries(prev).filter(([, ts]) => now - ts < maxAgeMs));
  return Object.keys(next).length === Object.keys(prev).length ? prev : next;
}

/**
 * Объединяет lastSeen с данными рассылки. Отметки онлайн-пользователей
 * пропускаются: пока человек в сети, его время входа не нужно (в UI «в сети»),
 * а точное время ухода приходит отдельным extraLastSeen при дисконнекте.
 * Без этого фильтра объект состояния менялся каждые 15 с и вызывал лишние
 * перерисовки интерфейса.
 */
export function mergeLastSeen(
  prev: Record<string, number>,
  ls: Record<string, number>,
  online: Iterable<string>
): Record<string, number> {
  const onlineSet = new Set(online);
  let next = prev;
  let changed = false;
  for (const [k, v] of Object.entries(ls)) {
    if (onlineSet.has(k)) continue;
    if (prev[k] !== v) {
      if (!changed) { changed = true; next = { ...prev }; }
      next[k] = v;
    }
  }
  return changed ? next : prev;
}

/**
 * Подпись «печатает…» сразу для нескольких человек.
 * В личном чате имя не нужно, в группе/канале перечисляем авторов:
 * «Аня печатает…», «Аня и Борис печатают…», «Несколько человек печатают…».
 */
export function typingPreviewMany(
  typists: TypingLike[] | null | undefined,
  kind: "direct" | "group" | "channel",
  now = Date.now()
): string | null {
  const active = activeTypists(typists, now);
  if (!active.length) return null;
  if (kind === "direct") return __t("печатает…");
  if (active.length === 1) return __t("{0} печатает…", { 0: active[0].name });
  if (active.length === 2) return __t("{0} и {1} печатают…", { 0: active[0].name, 1: active[1].name });
  return __t("Несколько человек печатают…");
}

/**
 * Текст превью «печатает…» для строки чата.
 * В личном чате имя не нужно, в группе/канале — показываем автора.
 * null — индикатор неактивен.
 */
export function typingPreview(
  t: TypingLike | null | undefined,
  kind: "direct" | "group" | "channel",
  now = Date.now()
): string | null {
  if (!isTypingActive(t, now)) return null;
  return kind === "direct" ? __t("печатает…") : __t("{0} печатает…", { 0: t.name });
}
