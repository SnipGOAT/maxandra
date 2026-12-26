/**
 * Проставляет версию релиза в нативные конфиги (вызывается из release-workflow).
 * Использование: node scripts/set-version.cjs <version> <buildNumber>
 *   version     — например 2.1.0 (без префикса v)
 *   buildNumber — монотонный номер сборки (github.run_number)
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const version = (process.argv[2] || "").replace(/^v/, "");
const buildNumber = process.argv[3] || "1";
if (!version) {
  console.error("set-version: missing version argument");
  process.exit(1);
}

function edit(rel, fn) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) {
    console.warn(`set-version: skip (not found) ${rel}`);
    return;
  }
  const before = fs.readFileSync(p, "utf8");
  const after = fn(before);
  if (after !== before) {
    fs.writeFileSync(p, after);
    console.log(`set-version: updated ${rel}`);
  } else {
    console.warn(`set-version: no change in ${rel}`);
  }
}

// package.json — веб-версия и __APP_VERSION__ в Vite
edit("package.json", (s) => {
  const pkg = JSON.parse(s);
  pkg.version = version;
  return JSON.stringify(pkg, null, 2) + "\n";
});

// Tauri (desktop): tauri.conf.json + Cargo.toml
edit("src-tauri/tauri.conf.json", (s) => {
  const cfg = JSON.parse(s);
  cfg.version = version;
  return JSON.stringify(cfg, null, 2) + "\n";
});
edit("src-tauri/Cargo.toml", (s) => s.replace(/^version\s*=\s*".*"$/m, `version = "${version}"`));

// Android (Capacitor): versionName / versionCode в app/build.gradle
edit("android/app/build.gradle", (s) =>
  s
    .replace(/versionCode\s+\d+/, `versionCode ${buildNumber}`)
    .replace(/versionName\s+"[^"]*"/, `versionName "${version}"`)
);

// iOS (Capacitor): MARKETING_VERSION / CURRENT_PROJECT_VERSION в project.pbxproj
edit("ios/App/App.xcodeproj/project.pbxproj", (s) =>
  s
    .replace(/MARKETING_VERSION\s*=\s*[^;]+;/g, `MARKETING_VERSION = ${version};`)
    .replace(/CURRENT_PROJECT_VERSION\s*=\s*[^;]+;/g, `CURRENT_PROJECT_VERSION = ${buildNumber};`)
);

console.log(`set-version: version=${version} buildNumber=${buildNumber}`);
