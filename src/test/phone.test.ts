import { describe, it, expect } from "vitest";
import {
  normalizePhoneNumber,
  parsePhoneNumber,
  formatPhoneInput,
  findPhoneCountry,
} from "../lib/phone";
import { readNewYearFlag, NEW_YEAR_DECORATIONS_ENABLED } from "../lib/features";

describe("телефонные номера: страны и форматы", () => {
  it("российские форматы 8..., +7..., 10 цифр и ошибочный +8 приводятся к +7", () => {
    expect(normalizePhoneNumber("8 (916) 123-45-67")).toBe("+79161234567");
    expect(normalizePhoneNumber("+7 (916) 123-45-67")).toBe("+79161234567");
    expect(normalizePhoneNumber("9161234567")).toBe("+79161234567");
    expect(normalizePhoneNumber("+8 (916) 123-45-67")).toBe("+79161234567");
    expect(normalizePhoneNumber("89161234567")).toBe("+79161234567");
  });

  it("международные коды не переписываются в +7", () => {
    expect(normalizePhoneNumber("+86 138 0013 8000")).toBe("+8613800138000");
    expect(normalizePhoneNumber("+1 (916) 123-4567")).toBe("+19161234567");
    expect(normalizePhoneNumber("+84 912 345 678")).toBe("+84912345678");
    expect(normalizePhoneNumber("+44 7700 900123")).toBe("+447700900123");
  });

  it("определяет страну и форматирует номер", () => {
    expect(parsePhoneNumber("+7 916 123-45-67")?.country?.iso).toBe("RU");
    expect(parsePhoneNumber("+7 701 123-45-67")?.country?.iso).toBe("KZ");
    expect(parsePhoneNumber("+86 138 0013 8000")?.country?.iso).toBe("CN");
    expect(parsePhoneNumber("+1 916 123 4567")?.country?.iso).toBe("US");
    expect(formatPhoneInput("89161234567")).toBe("+7 (916) 123-45-67");
    expect(formatPhoneInput("+8613800138000")).toBe("+86 138 0013 8000");
    expect(parsePhoneNumber("+123")).toBeNull();
    expect(findPhoneCountry("8613800138000")?.iso).toBe("CN");
  });
});

describe("флаг новогодних атрибутов", () => {
  it("читает VITE_NEW_YEAR и не ломает анимированный фон", () => {
    expect(readNewYearFlag(undefined)).toBe(true);
    expect(readNewYearFlag({})).toBe(true);
    expect(readNewYearFlag({ VITE_NEW_YEAR: "1" })).toBe(true);
    expect(readNewYearFlag({ VITE_NEW_YEAR: "0" })).toBe(false);
    expect(readNewYearFlag({ VITE_NEW_YEAR: "off" })).toBe(false);
    expect(typeof NEW_YEAR_DECORATIONS_ENABLED).toBe("boolean");
  });
});
