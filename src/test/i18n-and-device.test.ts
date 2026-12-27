import { describe, it, expect, beforeEach } from "vitest";
import { getLanguage, setLanguage, translate } from "../lib/i18n";
import { dataUrlBytes, normalizePhoneNumber, phoneTailKey } from "../lib/utils";
import { currentDownloadLocation } from "../lib/fileSave";

describe("i18n RU/EN", () => {
  beforeEach(() => {
    localStorage.clear();
    setLanguage("ru");
  });

  it("switches language, persists it and falls back to Russian for unknown keys", () => {
    expect(getLanguage()).toBe("ru");
    expect(translate("Чаты")).toBe("Чаты");
    setLanguage("en");
    expect(getLanguage()).toBe("en");
    expect(localStorage.getItem("maxandra.lang.v1")).toBe("en");
    expect(translate("Чаты")).toBe("Chats");
    expect(translate("Неизвестная строка")).toBe("Неизвестная строка");
    setLanguage("ru");
    expect(getLanguage()).toBe("ru");
  });

  it("interpolates named parameters in both languages", () => {
    setLanguage("en");
    expect(translate("Скачивание… {p}%", { p: 42 })).toBe("Downloading… 42%");
    expect(translate("Номер {phone} сохранён", { phone: "+79990000000" })).toBe("Phone number +79990000000 saved");
  });
});

describe("phone normalization", () => {
  it("canonicalizes 8XXXXXXXXXX, +7XXXXXXXXXX and 10-digit numbers to +7XXXXXXXXXX", () => {
    expect(normalizePhoneNumber("8 (999) 123-45-67")).toBe("+79991234567");
    expect(normalizePhoneNumber("+7 999 123-45-67")).toBe("+79991234567");
    expect(normalizePhoneNumber("9991234567")).toBe("+79991234567");
    expect(normalizePhoneNumber("79991234567")).toBe("+79991234567");
    expect(normalizePhoneNumber("+84 912 345 678")).toBe("+84912345678");
    expect(normalizePhoneNumber("+47 12 34 56 78")).toBe("+4712345678");
    expect(normalizePhoneNumber("")).toBe("");
    expect(phoneTailKey("+79991234567")).toBe("9991234567");
    expect(phoneTailKey("89991234567")).toBe("9991234567");
    expect(phoneTailKey("123")).toBe("");
  });
});

describe("dataUrlBytes", () => {
  it("counts real decoded bytes without the data URL prefix or base64 padding", () => {
    expect(dataUrlBytes("data:image/jpeg;base64,TWFu")).toBe(3);
    expect(dataUrlBytes("data:image/jpeg;base64,TWE=")).toBe(2);
    expect(dataUrlBytes("data:text/plain;base64,TQ==")).toBe(1);
    expect(dataUrlBytes("plain")).toBe(0);
  });
});

describe("download location default", () => {
  it("defaults to ask when no user/settings are loaded", () => {
    expect(currentDownloadLocation()).toBe("ask");
  });
});
