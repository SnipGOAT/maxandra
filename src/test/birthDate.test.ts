import { describe, it, expect } from "vitest";
import { calculateAge, formatBirthDate, isBirthdayToday, isValidBirthDate, parseBirthDate, pluralYears } from "../lib/birthDate";

describe("дата рождения: форматирование и валидация", () => {
  const now = new Date(2026, 11, 24);

  it("форматирует полную дату, день и месяц и возраст по-русски", () => {
    expect(formatBirthDate("1990-03-15", "full", now)).toBe("15 марта 1990 (36 лет)");
    expect(formatBirthDate("1990-03-15", "dayMonth", now)).toBe("15 марта");
    expect(formatBirthDate("1990-03-15", "age", now)).toBe("36 лет");
    expect(formatBirthDate("1990-03-15", "hidden", now)).toBeNull();
  });

  it("возраст до дня рождения ещё не увеличивается", () => {
    expect(calculateAge("1990-12-25", now)).toBe(35);
    expect(calculateAge("1990-12-24", now)).toBe(36);
    expect(pluralYears(1)).toBe("год");
    expect(pluralYears(2)).toBe("года");
    expect(pluralYears(5)).toBe("лет");
    expect(pluralYears(11)).toBe("лет");
    expect(pluralYears(21)).toBe("год");
  });

  it("отклоняет несуществующие, слишком старые и будущие даты", () => {
    expect(parseBirthDate("1990-02-30")).toBeNull();
    expect(isValidBirthDate("1990-03-15")).toBe(true);
    expect(isValidBirthDate("1899-12-31")).toBe(false);
    expect(isValidBirthDate("2099-01-01")).toBe(false);
    expect(isValidBirthDate("15.03.1990")).toBe(false);
    expect(isValidBirthDate("")).toBe(false);
  });

  it("определяет день рождения сегодня, включая 29 февраля", () => {
    expect(isBirthdayToday("1990-12-24", new Date(2026, 11, 24))).toBe(true);
    expect(isBirthdayToday("1990-12-25", new Date(2026, 11, 24))).toBe(false);
    expect(isBirthdayToday(null, new Date(2026, 11, 24))).toBe(false);
    expect(isBirthdayToday("", new Date(2026, 11, 24))).toBe(false);
    expect(isBirthdayToday("1990-02-30", new Date(2026, 1, 28))).toBe(false);
    expect(isBirthdayToday("2000-02-29", new Date(2026, 1, 28))).toBe(true);
    expect(isBirthdayToday("2000-02-29", new Date(2026, 1, 27))).toBe(false);
    expect(isBirthdayToday("2000-02-29", new Date(2028, 1, 28))).toBe(false);
    expect(isBirthdayToday("2000-02-29", new Date(2028, 1, 29))).toBe(true);
  });
});
