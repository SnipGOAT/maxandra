import { describe, it, expect, beforeAll } from "vitest";

type Persistence = {
  schedule: (bytes: Uint8Array) => Promise<void>;
};
let mod: {
  createLocalDbPersistence: (
    save: (bytes: Uint8Array) => Promise<void>,
    onError: (err: unknown) => void
  ) => Persistence;
};

beforeAll(async () => {
  mod = (await import("../lib/localDbPersistence")) as typeof mod;
});

const bytes = (n: number) => new Uint8Array([n]);

describe("localDbPersistence", () => {
  it("сохраняет последнее состояние без параллельных записей", async () => {
    const saved: number[] = [];
    let releaseFirst!: () => void;
    let calls = 0;
    const persistence = mod.createLocalDbPersistence(async (b) => {
      calls++;
      saved.push(b[0]);
      if (calls === 1) await new Promise<void>((r) => { releaseFirst = r; });
    }, () => {});

    const first = persistence.schedule(bytes(1));
    const second = persistence.schedule(bytes(2));
    const third = persistence.schedule(bytes(3));
    expect(calls).toBe(1);
    releaseFirst();
    await Promise.all([first, second, third]);

    expect(saved).toEqual([1, 3]);
  });

  it("сообщает об ошибке записи и продолжает принимать новые сохранения", async () => {
    const saved: number[] = [];
    const errors: unknown[] = [];
    let failNext = true;
    const persistence = mod.createLocalDbPersistence(async (b) => {
      if (failNext) { failNext = false; throw new Error("quota"); }
      saved.push(b[0]);
    }, (e) => errors.push(e));

    await persistence.schedule(bytes(5));
    expect(errors).toHaveLength(1);
    expect(String(errors[0])).toContain("quota");
    await persistence.schedule(bytes(6));
    expect(saved).toEqual([6]);
  });
});
