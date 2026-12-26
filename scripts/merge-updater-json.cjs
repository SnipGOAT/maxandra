/**
 * Собирает единый latest.json для Tauri updater из артефактов CI (Windows/macOS/Linux).
 *
 * Использование:
 *   node scripts/merge-updater-json.cjs --dir <artifacts> --tag v2.0.1 --repo owner/repo --out latest.json
 *
 * Вход: папка со скачанными артефактами tauri-джоб (установщики, *.sig и
 * latest-fragment-*.json, если tauri CLI их положил). На выходе — файл
 * latest.json формата Tauri v2 static updater с заполненными platforms и
 * прямыми GitHub download-URL. Если подписанных артефактов нет или
 * отсутствует хотя бы одна платформа — завершается с ошибкой, чтобы не публиковать
 * неполный/мёртвый updater-ответ.
 */
const fs = require("fs");
const path = require("path");

function arg(name) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dir = arg("dir");
const tag = (arg("tag") || "").replace(/^v/, "");
const repo = arg("repo") || process.env.GITHUB_REPOSITORY || "SnipGOAT/maxandra";
const out = arg("out") || "latest.json";

if (!dir || !tag) {
  console.error("merge-updater-json: нужны --dir и --tag");
  process.exit(1);
}

function walk(current, acc) {
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

const files = walk(dir, []);
const sigFiles = files.filter((f) => f.endsWith(".sig"));
const fragmentFile = files.find((f) => /latest-fragment-.*\.json$/i.test(path.basename(f)));

let notes = "";
let pubDate = new Date().toISOString();
if (fragmentFile) {
  try {
    const frag = JSON.parse(fs.readFileSync(fragmentFile, "utf8"));
    if (frag.notes) notes = String(frag.notes);
    if (frag.pub_date) pubDate = String(frag.pub_date);
  } catch { /* фрагмент необязателен */ }
}
if (!notes.trim()) notes = `MAXandra ${tag}: исправления и улучшения.`;

function platformFor(file) {
  const name = path.basename(file).toLowerCase();
  /* Путь может быть выровнен (скачанные артефакты лежат плоско) — определяем платформу по расширению */
  if (name.endsWith(".exe")) return ["windows-x86_64", "windows-x86_64-nsis"];
  if (name.endsWith(".msi")) return ["windows-x86_64-msi"];
  if (name.endsWith(".app.tar.gz")) {
    if (name.includes("x86_64") || name.includes("intel")) return ["darwin-x86_64"];
    if (name.includes("universal")) return ["darwin-aarch64", "darwin-x86_64"];
    return ["darwin-aarch64"]; // macos-latest в CI — Apple Silicon
  }
  if (name.endsWith(".appimage")) return ["linux-x86_64"];
  return [];
}

function priorityOf(file) {
  const name = path.basename(file).toLowerCase();
  if (name.endsWith(".exe")) return 3; // NSIS-установщик — основной для Windows
  if (name.endsWith(".appimage") || name.endsWith(".app.tar.gz")) return 2;
  return 1;
}

const platforms = {};
const priorities = {};
for (const sig of sigFiles) {
  const artifact = sig.slice(0, -".sig".length);
  if (!fs.existsSync(artifact)) continue;
  const selectedPlatforms = platformFor(artifact);
  if (!selectedPlatforms.length) continue;
  const signature = fs.readFileSync(sig, "utf8").trim();
  if (!signature) continue;
  const priority = priorityOf(artifact);
  const assetName = path.basename(artifact);
  for (const platform of selectedPlatforms) {
    if (platforms[platform] && (priorities[platform] || 0) >= priority) continue;
    priorities[platform] = priority;
    platforms[platform] = {
      signature,
      url: `https://github.com/${repo}/releases/download/v${tag}/${encodeURIComponent(assetName)}`,
    };
  }
}

const expectedPlatforms = ["windows-x86_64", "darwin-aarch64", "darwin-x86_64", "linux-x86_64"];
const missingPlatforms = expectedPlatforms.filter((p) => !platforms[p]);
if (missingPlatforms.length) {
  console.error(
    `merge-updater-json: не хватает подписанных updater-артефактов для платформ: ${missingPlatforms.join(", ")}. ` +
    "latest.json не создаётся (проверьте сборки и секрет TAURI_SIGNING_PRIVATE_KEY)."
  );
  process.exit(1);
}

const doc = {
  version: tag,
  notes,
  pub_date: pubDate,
  platforms,
};
fs.writeFileSync(out, JSON.stringify(doc, null, 2) + "\n", "utf8");
console.log(`merge-updater-json: ${out} — version=${tag}, platforms=${Object.keys(platforms).join(", ")}`);
