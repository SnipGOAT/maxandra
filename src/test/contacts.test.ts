import { describe, it, expect, beforeEach } from "vitest";
import { phoneDigits, rememberPhoneContactName, rememberedPhoneContactName } from "../lib/contacts";

describe("contacts", () => {
  beforeEach(() => { localStorage.clear(); });

  it("нормализует номер телефона в цифры", () => {
    expect(phoneDigits("+7 (943) 794-25-70")).toBe("79437942570");
    expect(phoneDigits("8 900 123-45-67")).toBe("89001234567");
    expect(phoneDigits("")).toBe("");
  });

  it("запоминает имя из контактов и находит его по номеру с любым префиксом", () => {
    rememberPhoneContactName("+7 (943) 794-25-70", "  Мама  ");
    expect(rememberedPhoneContactName("+79437942570")).toBe("Мама");
    expect(rememberedPhoneContactName("8 943 794-25-70")).toBe("Мама");
    expect(rememberedPhoneContactName("9437942570")).toBe("Мама");
    expect(rememberedPhoneContactName("+79990000000")).toBeNull();
  });

  it("игнорирует слишком короткие номера и пустые имена", () => {
    rememberPhoneContactName("12345", "Короткий");
    rememberPhoneContactName("+79437942570", "   ");
    expect(rememberedPhoneContactName("+712345")).toBeNull();
    expect(rememberedPhoneContactName("+79437942570")).toBeNull();
  });
});
