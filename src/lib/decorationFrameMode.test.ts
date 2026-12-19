import { describe, expect, it } from "vitest";
import { decorationFrameMode, isInteractiveDecorationTarget } from "./decorationFrameMode";

describe("decorationFrameMode", () => {
  it("pauses when the page, preference, or background is disabled", () => {
    expect(decorationFrameMode({ hidden: true, reducedMotion: true, disabled: false, frozen: false })).toBe("paused");
    expect(decorationFrameMode({ hidden: false, reducedMotion: true, disabled: true, frozen: false })).toBe("paused");
    expect(decorationFrameMode({ hidden: false, reducedMotion: true, disabled: false, frozen: true })).toBe("paused");
  });

  it("returns a static frame for reduced motion", () => {
    expect(decorationFrameMode({ hidden: false, reducedMotion: true, disabled: false, frozen: false })).toBe("static");
  });

  it("animates when no pause condition applies", () => {
    expect(decorationFrameMode({ hidden: false, reducedMotion: false, disabled: false, frozen: false })).toBe("animated");
  });
});

describe("isInteractiveDecorationTarget", () => {
  it("ignores pointer input originating inside an interactive control", () => {
    const button = document.createElement("button");
    const icon = document.createElement("svg");
    button.append(icon);
    expect(isInteractiveDecorationTarget(icon)).toBe(true);

    const keyboardControl = document.createElement("div");
    keyboardControl.tabIndex = 0;
    expect(isInteractiveDecorationTarget(keyboardControl)).toBe(true);

    const slider = document.createElement("div");
    slider.setAttribute("role", "slider");
    expect(isInteractiveDecorationTarget(slider)).toBe(true);
  });

  it("allows pointer input on non-interactive content", () => {
    expect(isInteractiveDecorationTarget(document.createElement("div"))).toBe(false);
    expect(isInteractiveDecorationTarget(null)).toBe(false);
  });
});
