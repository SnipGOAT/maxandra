import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function runMerge(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "maxandra-updater-"));
  const artifacts = join(dir, "artifacts");
  mkdirSync(artifacts, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(artifacts, name), content, "utf8");
  }
  const out = join(dir, "latest.json");
  const result = spawnSync(process.execPath, [
    "scripts/merge-updater-json.cjs",
    "--dir", artifacts,
    "--tag", "v2.0.3",
    "--repo", "owner/repo",
    "--out", out,
  ], { encoding: "utf8" });
  const json = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null;
  rmSync(dir, { recursive: true, force: true });
  return { status: result.status, stderr: result.stderr, json };
}

const ALL_FILES = {
  "MAXandra_2.0.3_x64-setup.exe": "exe",
  "MAXandra_2.0.3_x64-setup.exe.sig": "sig-win",
  "MAXandra.app.tar.gz": "mac",
  "MAXandra.app.tar.gz.sig": "sig-mac",
  "Maxandra_2.0.3_amd64.AppImage": "linux",
  "Maxandra_2.0.3_amd64.AppImage.sig": "sig-linux",
};

describe("merge-updater-json", () => {
  it("падает без подписанных артефактов вместо тихого пустого обновления", () => {
    const res = runMerge({});
    expect(res.status).toBe(1);
    expect(res.stderr).toMatch(/windows|darwin|linux/i);
  });

  it("не публикует неполный latest.json без всех платформ", () => {
    const res = runMerge({
      "MAXandra_2.0.3_x64-setup.exe": "exe",
      "MAXandra_2.0.3_x64-setup.exe.sig": "sig-win",
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toMatch(/darwin|linux/i);
  });

  it("пишет latest.json со всеми платформами для universal macOS", () => {
    const res = runMerge({
      "MAXandra_2.0.3_x64-setup.exe": "exe",
      "MAXandra_2.0.3_x64-setup.exe.sig": "sig-win",
      "MAXandra_2.0.3_universal.app.tar.gz": "mac-universal",
      "MAXandra_2.0.3_universal.app.tar.gz.sig": "sig-mac",
      "Maxandra_2.0.3_amd64.AppImage": "linux",
      "Maxandra_2.0.3_amd64.AppImage.sig": "sig-linux",
      "MAXandra_2.0.3_x64_en-US.msi": "msi",
      "MAXandra_2.0.3_x64_en-US.msi.sig": "sig-msi",
    });
    expect(res.status).toBe(0);
    expect(Object.keys(res.json.platforms).sort()).toEqual([
      "darwin-aarch64", "darwin-x86_64", "linux-x86_64",
      "windows-x86_64", "windows-x86_64-msi", "windows-x86_64-nsis",
    ]);
    expect(res.json.platforms["darwin-aarch64"].url).toBe(res.json.platforms["darwin-x86_64"].url);
    expect(res.json.platforms["windows-x86_64"].url).toMatch(/x64-setup\.exe$/);
    expect(res.json.platforms["windows-x86_64-nsis"].url).toMatch(/x64-setup\.exe$/);
    expect(res.json.platforms["windows-x86_64-msi"].url).toMatch(/x64_en-US\.msi$/);
    expect(res.json.version).toBe("2.0.3");
  });
});
