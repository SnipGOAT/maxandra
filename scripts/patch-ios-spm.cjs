/* CI-шаг для iOS: добавляет FirebaseMessaging (SPM) в CapApp-SPM/Package.swift,
   если GoogleService-Info.plist присутствует. Локально файл CapApp-SPM генерируется
   `npx cap sync ios`, поэтому патч применяется в релизном workflow после sync. */
const fs = require("fs");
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
