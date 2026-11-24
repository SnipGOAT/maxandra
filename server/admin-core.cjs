"use strict";

/**
 * Чистое ядро админской безопасности MAXandra.
 * Вынесено отдельно от server/index.js, чтобы логику можно было покрыть тестами
 * без запуска HTTP-сервера и базы данных.
 */

const DEFAULT_ADMIN_SETTINGS = Object.freeze({
  spam_messages_per_minute: 20,
  spam_window_ms: 60000,
  auto_mute_minutes: 30,
  auto_ban_hours: 1,
  reports_for_autoban: 5,
  max_joins_per_hour: 50,
  phishing_domains: "free-money.tk,bit.ly/prize,tinyurl.com/scam",
});

const MIN_BOUNDS = {
  spam_messages_per_minute: 2,
  spam_window_ms: 10000,
  auto_mute_minutes: 1,
  auto_ban_hours: 1,
  reports_for_autoban: 2,
  max_joins_per_hour: 5,
};

const NUMERIC_KEYS = new Set(Object.keys(MIN_BOUNDS));

function sanitizeSettings(patch) {
  const out = { ...DEFAULT_ADMIN_SETTINGS };
  if (!patch || typeof patch !== "object") return out;
  for (const key of NUMERIC_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const value = Number(patch[key]);
    if (!Number.isFinite(value)) continue;
    out[key] = Math.max(MIN_BOUNDS[key], Math.round(value));
  }
  if (typeof patch.phishing_domains === "string") {
    out.phishing_domains = patch.phishing_domains
      .split(",")
      .map((s) => s.trim().toLowerCase().slice(0, 120))
      .filter(Boolean)
      .slice(0, 100)
      .join(",");
  }
  return out;
}

const SEVERITY = {
  account_takeover: "critical",
  phishing_link: "critical",
  brute_force: "critical",
  mass_messages: "high",
  mass_invites: "high",
  scam_report: "high",
  spam_report: "medium",
  login_anomaly: "medium",
  suspicious_chat: "medium",
};

function classifySeverity(type) {
  return SEVERITY[type] || "low";
}

/**
 * Ищет пользователей, превысивших порог сообщений в заданном окне.
 * Возвращает по одному событию на пару (пользователь, чат).
 */
function detectSpam(rows, settings, nowTs) {
  const cfg = { ...DEFAULT_ADMIN_SETTINGS, ...(settings || {}) };
  const since = nowTs - Number(cfg.spam_window_ms);
  const threshold = Number(cfg.spam_messages_per_minute);
  const counts = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !row.sender_id) continue;
    if (Number(row.created_at) < since) continue;
    const key = `${row.sender_id}|${row.chat_id || ""}`;
    const item = counts.get(key) || { userId: row.sender_id, chatId: row.chat_id || "", count: 0 };
    item.count += 1;
    counts.set(key, item);
  }
  const events = [];
  for (const item of counts.values()) {
    if (item.count >= threshold) {
      events.push({
        ...item,
        type: "mass_messages",
        severity: classifySeverity("mass_messages"),
      });
    }
  }
  return events;
}

function isPhishing(text, domains) {
  const haystack = String(text || "").toLowerCase();
  if (!haystack) return false;
  const list = (Array.isArray(domains) ? domains : String(domains || "").split(","))
    .map((d) => String(d || "").trim().toLowerCase())
    .filter(Boolean);
  return list.some((domain) => haystack.includes(domain));
}

const REPORT_TARGETS = new Set(["user", "chat", "message"]);
function isValidReportTarget(targetType) {
  return REPORT_TARGETS.has(String(targetType || ""));
}

const SUPPORT_STATUSES = new Set(["new", "in_progress", "resolved", "closed"]);
function isValidSupportStatus(status) {
  return SUPPORT_STATUSES.has(String(status || ""));
}

module.exports = {
  DEFAULT_ADMIN_SETTINGS,
  MIN_BOUNDS,
  sanitizeSettings,
  classifySeverity,
  detectSpam,
  isPhishing,
  isValidReportTarget,
  isValidSupportStatus,
  REPORT_TARGETS,
  SUPPORT_STATUSES,
};
