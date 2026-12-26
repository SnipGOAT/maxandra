import { describe, it, expect, beforeEach } from "vitest";
import {
  phoneDigits, rememberPhoneContactName, rememberedPhoneContactName,
  importPhoneContactsToServer, filterContactSuggestions,
} from "../lib/contacts";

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

  it("импортирует телефонную книгу без дублей 8/+7 и сохраняет имя для поиска", async () => {
    const n = await importPhoneContactsToServer([
      { name: "Анна", phone: "+7 (999) 111-22-33", digits: "79991112233" },
      { name: "Анна дубль", phone: "8 999 111-22-33", digits: "89991112233" },
      { name: "", phone: "+79992223344", digits: "79992223344" },
      { name: "Короткий", phone: "123", digits: "123" },
    ]);
    expect(n).toBe(1);
    expect(rememberedPhoneContactName("+7 999 111-22-33")).toBe("Анна");
    expect(rememberedPhoneContactName("8 999 111-22-33")).toBe("Анна");
  });

  it("фильтрует подсказки контактов: без себя, друзей, заблокированных и дублей", () => {
    const rows = [
      { id: "me", name: "Я", username: "me_user", contact_name: "Я" },
      { id: "friend", name: "Друг", username: "friend_user", contact_name: "Друг" },
      { id: "blocked", name: "Блок", username: "blocked_user", contact_name: "Блок" },
      { id: "u1", name: "Иван", username: "ivan", contact_name: "Ваня" },
      { id: "u1", name: "Иван", username: "ivan", contact_name: "Ваня" },
      { id: "u2", name: "Пётр", username: "petr", contact_name: "" },
    ];
    const out = filterContactSuggestions(rows, {
      meId: "me", friendIds: ["friend"], blockedIds: ["blocked"],
    });
    expect(out.map((x) => x.id)).toEqual(["u1", "u2"]);
    expect(out[0].contact_name).toBe("Ваня");
    expect(out[1].contact_name).toBeNull();
    expect(out[0].name).toBe("Иван");
  });
});
