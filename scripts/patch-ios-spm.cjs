/* CI-шаг для iOS: добавляет FirebaseMessaging (SPM) в CapApp-SPM/Package.swift,
   если GoogleService-Info.plist присутствует. Локально файл CapApp-SPM генерируется
   `npx cap sync ios`, поэтому патч применяется в релизном workflow после sync. */
const fs = require("fs");

/* Нативный плагин управления памятью (CacheManagerPlugin.swift): после `cap sync`
   список классов плагинов в capacitor.config.json пересобирается из npm-пакетов,
   поэтому добавляем наш собственный Swift-плагин обратно (идемпотентно). */
try {
  const capCfgPath = "ios/App/App/capacitor.config.json";
  if (fs.existsSync(capCfgPath)) {
    const cfg = JSON.parse(fs.readFileSync(capCfgPath, "utf8"));
    const list = Array.isArray(cfg.packageClassList) ? cfg.packageClassList : [];
    let changed = false;
    for (const cls of ["CacheManagerPlugin", "ContactsPickerPlugin", "SystemInfoPlugin"]) {
      if (!list.includes(cls)) {
        list.push(cls);
        changed = true;
        console.log(`capacitor.config.json: added ${cls}`);
      }
    }
    if (changed) {
      cfg.packageClassList = list;
      fs.writeFileSync(capCfgPath, JSON.stringify(cfg, null, "\t") + "\n");
    }
  }
} catch (e) {
  console.error("capacitor.config.json patch failed:", e && e.message ? e.message : e);
  process.exit(1);
}

const p = "ios/App/CapApp-SPM/Package.swift";
if (!fs.existsSync(p)) {
  console.log("Package.swift не найден — пропускаем");
  process.exit(0);
}
let s = fs.readFileSync(p, "utf8");
const normalized = s.replace(/\\/g, "/"); // Windows-разделители путей в package(name:path:) недопустимы на macOS
if (normalized !== s) {
  s = normalized;
  fs.writeFileSync(p, s);
  console.log("Package.swift paths normalized");
}
if (!fs.existsSync("ios/App/App/GoogleService-Info.plist")) {
  console.log("GoogleService-Info.plist отсутствует — FirebaseMessaging не добавляем");
  process.exit(0);
}
if (!s.includes("firebase-ios-sdk")) {
  s = s.replace(
    /dependencies:\s*\[/,
    'dependencies: [\n        .package(url: "https://github.com/firebase/firebase-ios-sdk.git", from: "11.0.0"),'
  );
  s = s.replace(
    /(name:\s*"CapApp-SPM",\s*dependencies:\s*\[)/,
    '$1\n                .product(name: "FirebaseMessaging", package: "firebase-ios-sdk"),'
  );
  fs.writeFileSync(p, s);
  console.log("Package.swift patched with FirebaseMessaging");
}
