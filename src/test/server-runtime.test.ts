import { describe, it, expect, beforeAll } from "vitest";

type UploadQuota = {
  track: (id: string, userId: string, size: number) => void;
  release: (id: string, expectedUserId?: string) => boolean;
  reservedFor: (userId: string, excludeId?: string) => number;
};
let quotaMod: {
  createUploadQuota: () => UploadQuota;
  quotaAllows: (savedBytes: number, reservedBytes: number, addBytes: number, quotaBytes: number) => boolean;
};
let guardMod: {
  validateRuntimeConfig: (cfg: { shardCount: number; redisUrl?: string }) => {
    fatalErrors: string[];
    warnings: string[];
  };
};

beforeAll(async () => {
  quotaMod = (await import("../../server/upload-quota.cjs")) as typeof quotaMod;
  guardMod = (await import("../../server/runtime-guards.cjs")) as typeof guardMod;
});

describe("upload quota reservation", () => {
  it("учитывает одновременные незавершённые загрузки в лимите пользователя", () => {
    const tracker = quotaMod.createUploadQuota();
    tracker.track("upload-1", "u1", 10);
    tracker.track("upload-2", "u1", 10);
    expect(tracker.reservedFor("u1")).toBe(20);
    expect(tracker.reservedFor("u2")).toBe(0);
    expect(quotaMod.quotaAllows(0, tracker.reservedFor("u1"), 1, 20)).toBe(false);
    expect(quotaMod.quotaAllows(0, tracker.reservedFor("u1"), 0, 20)).toBe(true);
  });

  it("освобождает резерв один раз и только владельцем", () => {
    const tracker = quotaMod.createUploadQuota();
    tracker.track("upload-1", "u1", 10);
    expect(tracker.release("upload-1", "u2")).toBe(false);
    expect(tracker.reservedFor("u1")).toBe(10);
    expect(tracker.release("upload-1", "u1")).toBe(true);
    expect(tracker.release("upload-1", "u1")).toBe(false);
    expect(tracker.reservedFor("u1")).toBe(0);
  });

  it("при завершении текущая загрузка не учитывается дважды", () => {
    const tracker = quotaMod.createUploadQuota();
    tracker.track("upload-1", "u1", 10);
    expect(tracker.reservedFor("u1", "upload-1")).toBe(0);
    expect(quotaMod.quotaAllows(15, tracker.reservedFor("u1", "upload-1"), 10, 20)).toBe(false);
    expect(quotaMod.quotaAllows(5, tracker.reservedFor("u1", "upload-1"), 10, 20)).toBe(true);
  });
});

describe("runtime config guards", () => {
  it("разрешает одиночный экземпляр без шардирования", () => {
    const res = guardMod.validateRuntimeConfig({ shardCount: 1 });
    expect(res).toEqual({ fatalErrors: [], warnings: [] });
  });

  it("запрещает SHARD_COUNT > 1, пока шарды не поддерживаются чтением и бэкапом", () => {
    const res = guardMod.validateRuntimeConfig({ shardCount: 2 });
    expect(res.fatalErrors.join(" ")).toMatch(/SHARD_COUNT/);
  });

  it("предупреждает, что Redis не включает межэкземплярный realtime", () => {
    const res = guardMod.validateRuntimeConfig({ shardCount: 1, redisUrl: "redis://localhost:6379" });
    expect(res.fatalErrors).toEqual([]);
    expect(res.warnings.join(" ")).toMatch(/одн[оа]м экземпляре|single instance/i);
  });
});
