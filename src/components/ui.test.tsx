import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { GlassButton, Toggle } from "./ui";

describe("GlassButton", () => {
  it("stays an accessible button and respects disabled", () => {
    const onClick = vi.fn();
    const { rerender } = render(<GlassButton onClick={onClick}>Сохранить</GlassButton>);
    const button = screen.getByRole("button", { name: "Сохранить" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<GlassButton onClick={onClick} disabled>Сохранить</GlassButton>);
    const disabledButton = screen.getByRole("button", { name: "Сохранить" });
    expect(disabledButton).toBeDisabled();
    fireEvent.click(disabledButton);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("uses control-motion and flat primary/danger fills", () => {
    const { rerender } = render(<GlassButton variant="primary">Ок</GlassButton>);
    const primary = screen.getByRole("button", { name: "Ок" });
    expect(primary.className).toContain("control-motion");
    expect(primary.className).not.toContain("transition-all");
    expect(primary.className).toContain("bg-[var(--acc)]");
    expect(primary.className).not.toContain("acc-grad");

    rerender(<GlassButton variant="danger">Удалить</GlassButton>);
    const danger = screen.getByRole("button", { name: "Удалить" });
    expect(danger.className).not.toMatch(/gradient|shadow/i);
  });
});

describe("Toggle", () => {
  it("exposes switch role/state, label and inverted onChange", () => {
    const onChange = vi.fn();
    const { rerender } = render(<Toggle checked={false} onChange={onChange} label="Звук" />);
    const toggle = screen.getByRole("switch", { name: "Звук" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);

    rerender(<Toggle checked onChange={onChange} label="Звук" />);
    const checkedToggle = screen.getByRole("switch", { name: "Звук" });
    expect(checkedToggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(checkedToggle);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("moves the knob only with transform and stays in control-motion", () => {
    const { container, rerender } = render(<Toggle checked={false} onChange={() => {}} label="Звук" />);
    const toggle = screen.getByRole("switch", { name: "Звук" });
    expect(toggle.className).toContain("control-motion");
    expect(toggle.className).not.toContain("transition-all");

    const knob = () => container.querySelector("span") as HTMLElement;
    expect(knob().style.transform).toBe("translateX(0)");
    expect(knob().style.left).toBe("");

    rerender(<Toggle checked onChange={() => {}} label="Звук" />);
    expect(knob().style.transform).toBe("translateX(22px)");
    expect(knob().style.left).toBe("");
  });

  it("uses a solid accent fill instead of a gradient", () => {
    const { rerender } = render(<Toggle checked={false} onChange={() => {}} label="Звук" />);
    const toggle = screen.getByRole("switch", { name: "Звук" });
    expect(toggle.style.background).not.toContain("gradient");

    rerender(<Toggle checked onChange={() => {}} label="Звук" />);
    expect(toggle.style.background).toContain("var(--acc)");
    expect(toggle.style.background).not.toContain("gradient");
  });
});

describe("ui source contract", () => {
  it("has no transition-all or animated left in shared controls", () => {
    const source = readFileSync("src/components/ui.tsx", "utf8");
    expect(source).not.toMatch(/transition-all/);
    expect(source).not.toMatch(/style=\{\{[^}]*\bleft\s*:/);
    expect(source).toMatch(/translateX\(22px\)/);
  });
});
