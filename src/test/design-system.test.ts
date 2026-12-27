import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import rawCss from "../index.css?raw";
import rawChatParts from "../components/ChatParts.tsx?raw";
import rawApp from "../App.tsx?raw";

// Vitest stubs CSS imports (including ?raw) to an empty string when css processing is off.
const css = rawCss || readFileSync("src/index.css", "utf8");
const chatPartsSource = rawChatParts || readFileSync("src/components/ChatParts.tsx", "utf8");
const appSource = rawApp || readFileSync("src/App.tsx", "utf8");

function productionComponentSources(directory: string): Array<{ path: string; source: string }> {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return productionComponentSources(path);
    if (!entry.isFile() || !entry.name.endsWith(".tsx") || entry.name.endsWith(".test.tsx")) return [];
    return [{ path, source: readFileSync(path, "utf8") }];
  });
}

type ThemeTokens = Record<string, string>;

const DARK_TEXT = { tx: "#EEF5F7", "tx-dim": "#B0C0C9", "tx-faint": "#8C9DA6" };
const LIGHT_TEXT = { tx: "#15252D", "tx-dim": "#50636B", "tx-faint": "#5F7077" };

const THEMES: Record<string, { selector: string; tokens: ThemeTokens }> = {
  midnight: {
    selector: ".app-root",
    tokens: {
      "bg-0": "#08111B",
      "bg-1": "#0D1927",
      "bg-2": "#152436",
      acc: "#38D1B9",
      "acc-2": "#39B4D3",
      "acc-ink": "#06241F",
      ...DARK_TEXT,
    },
  },
  emerald: {
    selector: '.app-root[data-theme="emerald"]',
    tokens: {
      "bg-0": "#071712",
      "bg-1": "#0B241B",
      "bg-2": "#143527",
      acc: "#34C98B",
      "acc-2": "#26AFA8",
      "acc-ink": "#03211A",
      ...DARK_TEXT,
    },
  },
  sunset: {
    selector: '.app-root[data-theme="sunset"]',
    tokens: {
      "bg-0": "#17100D",
      "bg-1": "#261711",
      "bg-2": "#392318",
      acc: "#F08B68",
      "acc-2": "#E17D9B",
      "acc-ink": "#2B0D06",
      ...DARK_TEXT,
    },
  },
  amethyst: {
    selector: '.app-root[data-theme="amethyst"]',
    tokens: {
      "bg-0": "#100D1A",
      "bg-1": "#1B1530",
      "bg-2": "#2C2147",
      acc: "#B39AE8",
      "acc-2": "#9B8DE5",
      "acc-ink": "#0A0413",
      ...DARK_TEXT,
    },
  },
  light: {
    selector: ".app-root.theme-light",
    tokens: {
      "bg-0": "#F5F7F8",
      "bg-1": "#EDF1F3",
      "bg-2": "#FFFFFF",
      acc: "#087A67",
      "acc-2": "#176E8E",
      "acc-ink": "#FFFFFF",
      ...LIGHT_TEXT,
    },
  },
};

function extractTokens(selector: string): ThemeTokens {
  const start = css.indexOf(selector);
  expect(start, `selector ${selector} not found`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  const body = css.slice(open + 1, close);
  const tokens: ThemeTokens = {};
  for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

function srgbLuminance(hex: string): number {
  const value = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(value)) throw new Error(`expected 6-digit hex color, got ${hex}`);
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [lighter, darker] = [srgbLuminance(a), srgbLuminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("theme palette tokens", () => {
  for (const [name, { selector, tokens }] of Object.entries(THEMES)) {
    describe(name, () => {
      const actual = extractTokens(selector);

      it("matches the approved palette values", () => {
        for (const [token, expected] of Object.entries(tokens)) {
          expect(actual[`--${token}`]?.toUpperCase(), `${name} --${token}`).toBe(expected.toUpperCase());
        }
      });

      it("keeps faint text readable on every surface (>= 4.5:1)", () => {
        for (const surface of ["bg-0", "bg-1", "bg-2"]) {
          const ratio = contrast(actual["--tx-faint"], actual[`--${surface}`]);
          expect(ratio, `${name} --tx-faint on --${surface} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
        }
      });

      it("keeps both accents readable on every surface (>= 4.5:1)", () => {
        for (const accent of ["acc", "acc-2"]) {
          for (const surface of ["bg-0", "bg-1", "bg-2"]) {
            const ratio = contrast(actual[`--${accent}`], actual[`--${surface}`]);
            expect(ratio, `${name} --${accent} on --${surface} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      });

      it("keeps accent ink readable on both accent fill ends (>= 4.5:1)", () => {
        for (const accent of ["acc", "acc-2"]) {
          const ratio = contrast(actual["--acc-ink"], actual[`--${accent}`]);
          expect(ratio, `${name} --acc-ink on --${accent} = ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
        }
      });
    });
  }
});

describe("New Year decoration stacking", () => {
  it("mounts decoration after the background but before screen content", () => {
    const background = appSource.indexOf("<LiquidBackground />");
    const decorations = appSource.indexOf("<NewYearDecorations style={{ zIndex: 2 }} />");
    const screen = appSource.indexOf("<MotionConfig");

    expect(background).toBeGreaterThanOrEqual(0);
    expect(decorations).toBeGreaterThan(background);
    expect(screen).toBeGreaterThan(decorations);
  });
});

const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, "");

interface CssRule {
  selector: string;
  body: string;
}

// Leaf declaration blocks in source order (at-rule wrappers contain braces, so they are skipped).
const cssRules: CssRule[] = [...cssNoComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
  selector: match[1].replace(/\s+/g, " ").trim(),
  body: match[2],
}));

function rulesFor(selector: string): CssRule[] {
  return cssRules.filter((rule) =>
    rule.selector
      .split(",")
      .map((part) => part.trim())
      .includes(selector)
  );
}

function declarationsOf(body: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of body.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    result[part.slice(0, colon).trim().toLowerCase()] = part.slice(colon + 1).trim();
  }
  return result;
}

function positiveBlurValues(text: string): number[] {
  return [...text.matchAll(/blur\(\s*([\d.]+)px\s*\)/g)].map((match) => Number(match[1])).filter((value) => value > 0);
}

describe("glass surfaces and controls contract", () => {
  it("keeps page and app backgrounds visible without color-mix support", () => {
    const pageBackground = [...rulesFor("html"), ...rulesFor("body")]
      .map((rule) => declarationsOf(rule.body)["background-color"])
      .find(Boolean);
    expect(pageBackground, "page needs an opaque paint-before-app fallback").toBeTruthy();
    expect(pageBackground).not.toMatch(/transparent/i);

    const appBackground = rulesFor(".app-root")
      .map((rule) => declarationsOf(rule.body)["background-color"])
      .find(Boolean);
    expect(appBackground, "app root must paint its theme background").toBe("var(--bg-0)");

    const liquidFallback = rulesFor(".liquid-bg")
      .map((rule) => rule.body)
      .find((body) => /background:\s*linear-gradient\(/i.test(body));
    expect(liquidFallback, "liquid background needs a simple gradient fallback").toBeTruthy();
    expect(liquidFallback).not.toMatch(/color-mix\(/i);
    expect(cssNoComments).toMatch(
      /@supports\s*\(\s*color:\s*color-mix\(in srgb, black, white\)\s*\)\s*\{[\s\S]*?\.liquid-bg\s*\{[^{}]*radial-gradient\([\s\S]*?color-mix\(/i
    );
  });

  it("keeps the background static on every device while decorations stay live", () => {
    for (const selector of [".liquid-bg", ".aurora", ".aurora-a", ".aurora-b", ".aurora-c"]) {
      for (const rule of rulesFor(selector)) {
        const animation = declarationsOf(rule.body)["animation"];
        expect(!animation || /^none\b/i.test(animation), `${selector} must not animate`).toBe(true);
      }
    }
    expect(css).toMatch(/\.liquid-bg\s*\{[^}]*animation:\s*none\s*!important/i);
    expect(css).toMatch(/\.liquid-bg\s+\.aurora\s*\{[^}]*animation:\s*none\s*!important/i);
    const decor = readFileSync("src/components/NewYearDecorations.tsx", "utf8");
    expect(decor).toContain("requestAnimationFrame");
    expect(decor).toContain("addEventListener(\"pointermove\"");
    expect(decor).not.toMatch(/if\s*\(\s*isLowPerformance\s*\)\s*return\s+null/);
  });

  it("defines lightweight fake-glass surfaces without blur: layered gradients and rim highlights", () => {
    for (const selector of [".glass", ".glass-soft", ".glass-deep", ".glass-flat"]) {
      const rules = rulesFor(selector);
      expect(rules.length, `${selector} rule missing`).toBeGreaterThan(0);
      const combined = rules.map((rule) => rule.body).join("\n");
      expect(combined, `${selector} needs layered gradients`).toMatch(/linear-gradient\(/);
      expect(combined, `${selector} needs specular/inset highlight`).toMatch(/box-shadow/);
      for (const rule of rules) {
        expect(positiveBlurValues(rule.body), `${selector} sets blur`).toEqual([]);
        expect(rule.body, `${selector} sets backdrop-filter`).not.toMatch(/backdrop-filter/i);
      }
    }
  });

  it("defines Liquid Glass tokens for dark and light themes", () => {
    const base = extractTokens(".app-root");
    const light = extractTokens(".app-root.theme-light");
    for (const token of ["--glass-edge-hi", "--glass-specular-strong", "--liq-surface-a", "--liq-other-base", "--liq-me-a", "--liq-dense-a"]) {
      expect(base[token], `dark ${token} missing`).toBeTruthy();
      expect(light[token], `light ${token} missing`).toBeTruthy();
    }
  });

  it("uses static color-mix fills for glass background tokens in dark and light themes", () => {
    for (const selector of [".app-root", ".app-root.theme-light"]) {
      const tokens = extractTokens(selector);
      for (const token of ["--g-bg", "--g-bg-soft", "--g-bg-deep"]) {
        expect(tokens[token], `${selector} ${token} missing`).toBeTruthy();
        expect(tokens[token], `${selector} ${token} uses color-mix`).toMatch(/color-mix\(/i);
        expect(tokens[token], `${selector} ${token} uses gradient`).not.toMatch(/gradient\(/i);
      }
    }
  });

  it("defines .glass-panel as the only live-blur surface, gated by @supports and capped at 16px", () => {
    const blurRules = cssRules.filter((rule) => positiveBlurValues(rule.body).length > 0);
    expect(blurRules.length, "exactly one positive-blur rule expected").toBe(1);
    expect(blurRules[0].selector).toBe(".glass-panel");
    const blurBody = blurRules[0].body;
    expect(blurBody).toMatch(/-webkit-backdrop-filter:\s*blur\((?:12|14|16|\d+(?:\.\d+)?)px\)\s*saturate\(\d+%\)/);
    expect(blurBody).toMatch(/backdrop-filter:\s*blur\((?:12|14|16|\d+(?:\.\d+)?)px\)\s*saturate\(\d+%\)/);
    for (const match of blurBody.matchAll(/blur\(\s*([\d.]+)px\s*\)/g)) {
      const value = Number(match[1]);
      expect(value).toBeGreaterThanOrEqual(12);
      expect(value).toBeLessThanOrEqual(16);
    }
    expect(cssNoComments).toMatch(
      /@supports\s*\(\(backdrop-filter:\s*blur\(12px\)\)\s*or\s*\(-webkit-backdrop-filter:\s*blur\(12px\)\)\)\s*\{[\s\S]*?\.glass-panel\s*\{[^{}]*backdrop-filter:\s*blur\(12px\)\s*saturate\(132%\)/
    );
  });

  it("disables .glass-panel blur under low performance and keeps dense gradient fallback tokens", () => {
    for (const selector of ['html[data-perf="low"] .glass-panel', 'html[data-glass="0"] .glass-panel', ".no-glass .glass-panel"]) {
      const rules = rulesFor(selector);
      expect(rules.length, `${selector} fallback missing`).toBeGreaterThan(0);
      const declarations = declarationsOf(rules[rules.length - 1].body);
      expect(declarations["backdrop-filter"], selector).toBe("none");
      expect(declarations["-webkit-backdrop-filter"], selector).toBe("none");
    }
    expect(css).toMatch(/html\[data-perf="low"\] \.app-root,[\s\S]*?--liq-surface-a:\s*var\(--bg-2\)/);
    expect(css).toMatch(/html\[data-perf="low"\] \.app-root,[\s\S]*?--glass-panel-tint-a:\s*var\(--bg-2\)/);
  });

  it("defines reduced-transparency, unsupported-backdrop and no-glass fallbacks", () => {
    expect(css).toMatch(
      /@media\s*\(\s*prefers-reduced-transparency:\s*reduce\s*\)\s*\{[\s\S]*?--glass-panel-tint-a:\s*var\(--bg-2\)[\s\S]*?\.glass-panel\s*\{[^{}]*backdrop-filter:\s*none/
    );
    expect(css).toMatch(
      /@supports\s+not\s*\(\(backdrop-filter:\s*blur\(1px\)\)\s*or\s*\(-webkit-backdrop-filter:\s*blur\(1px\)\)\)\s*\{[\s\S]*?--glass-panel-tint-a:\s*var\(--bg-2\)[\s\S]*?\.glass-panel\s*\{[^{}]*backdrop-filter:\s*none/
    );
    expect(rulesFor(".no-glass .glass-panel").length).toBeGreaterThan(0);
    expect(rulesFor('html[data-glass="0"] .glass-panel').length).toBeGreaterThan(0);
  });

  it("never re-enables positive blur outside .glass-panel (including mobile/low-perf)", () => {
    for (const rule of cssRules) {
      if (rule.selector === ".glass-panel") continue;
      expect(positiveBlurValues(rule.body), `blur leaked via "${rule.selector}"`).toEqual([]);
    }
  });

  it("keeps bubbles fake glass without blur, with layered gradients, rim highlight and containment", () => {
    for (const selector of [".bubble-me", ".bubble-other"]) {
      const rules = rulesFor(selector);
      expect(rules.length, `${selector} rules missing`).toBeGreaterThan(0);
      const combined = rules.map((rule) => rule.body).join("\n");
      expect(combined, `${selector} needs radial specular layer`).toMatch(/radial-gradient\(/);
      expect(combined, `${selector} needs diagonal glass gradient`).toMatch(/linear-gradient\(/);
      expect(combined, `${selector} needs inset rim/glow`).toMatch(/inset[^;]*var\(--glass-(?:inset|inner-glow)\)/);
      expect(combined, `${selector} needs paint containment`).toMatch(/contain:\s*layout style paint/);
      for (const rule of rules) {
        expect(rule.body, `blur in "${rule.selector}"`).not.toMatch(/blur\(/i);
        expect(rule.body, `backdrop in "${rule.selector}"`).not.toMatch(/backdrop-filter/i);
      }
    }
    const cvBubble = rulesFor(".cv-bubble").map((rule) => rule.body).join("\n");
    expect(cvBubble).toMatch(/contain:\s*layout style/);
    expect(cvBubble).toMatch(/content-visibility:\s*auto/);
  });

  it("animates interactive rim highlights only through compositor-friendly properties", () => {
    const afterRule = cssRules.find((rule) => rule.selector.includes("::after") && rule.body.includes("--glass-specular-strong"));
    expect(afterRule, "interactive rim pseudo-element missing").toBeTruthy();
    expect(afterRule!.body).toMatch(/opacity:\s*0\b/);
    expect(afterRule!.body).toMatch(/transition:\s*opacity/);
    expect(css).toMatch(/@media \(hover: hover\)[\s\S]*?button:not\(:disabled\):hover::after[\s\S]*?opacity:\s*0\.72/);
    /* На тач-устройствах блик не появляется от :active/:hover — только смена цвета иконки. */
    expect(css).not.toMatch(/:active::after/);
    for (const rule of cssRules) {
      for (const match of rule.body.matchAll(/transition(?:-property)?\s*:\s*([^;]+)/g)) {
        expect(match[1], `${rule.selector} transitions heavyweight property`).not.toMatch(
          /backdrop-filter|box-shadow|\bbackground\b(?!-color)|\bborder\b(?!-color)|\bwidth\b|\bheight\b|\ball\b/
        );
      }
    }
  });

  it("keeps the removed glass highlight note out of the stylesheet", () => {
    expect(css).not.toContain("Блик .glass::after выше остаётся");
  });

  it("uses a crisp outline for the highlighted message without a shadow", () => {
    const highlightRules = rulesFor(".message-highlight");
    expect(highlightRules.length, ".message-highlight rule missing").toBeGreaterThan(0);
    const highlight = declarationsOf(highlightRules[0].body);
    expect(highlight.outline).toMatch(/solid/);
    expect(highlight["outline-offset"]).toBeTruthy();
    expect(highlight["box-shadow"]).toBeUndefined();
    expect(chatPartsSource).toMatch(/highlighted\s*\?\s*["']message-highlight["']/);
    expect(chatPartsSource).not.toMatch(/!shadow-\[0_0_0_2px_var\(--acc\)/);
  });

  it("defines motion/radius tokens, tokenized control transitions, focus-visible and reduced-motion", () => {
    const tokens = extractTokens(".app-root");
    expect(tokens["--motion-ease"]).toBe("cubic-bezier(0.22, 1, 0.36, 1)");
    expect(tokens["--motion-fast"]).toBe("180ms");
    expect(tokens["--motion-medium"]).toBe("280ms");
    expect(tokens["--motion-ease-spring"]).toBe("cubic-bezier(0.34, 1.35, 0.64, 1)");
    expect(tokens["--radius-control"]).toBe("10px");
    expect(tokens["--radius-card"]).toBe("14px");
    expect(tokens["--radius-panel"]).toBe("18px");

    const motionRules = rulesFor(".control-motion");
    expect(motionRules.length, ".control-motion rule missing").toBeGreaterThan(0);
    const motion = declarationsOf(motionRules[0].body);
    expect(motion["transition-property"]).toBeTruthy();
    const properties = motion["transition-property"].split(",").map((value) => value.trim());
    expect(properties).not.toContain("all");
    for (const property of properties) {
      expect(["opacity", "transform", "color", "background-color", "border-color"]).toContain(property);
    }
    expect(motionRules[0].body).toContain("var(--motion-fast)");
    expect(motionRules[0].body).toContain("var(--motion-ease)");
    expect(declarationsOf(rulesFor(".field")[0].body)["transition"], ".field animates input properties").toBeUndefined();

    const focusRules = rulesFor(".control-motion:focus-visible");
    expect(focusRules.length, "focus-visible rule missing").toBeGreaterThan(0);
    expect(declarationsOf(focusRules[0].body)["outline"]).toBeTruthy();

    expect(cssNoComments).toMatch(
      /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)\s*\{\s*\.control-motion[\s\S]*?transition\s*:\s*none/
    );
    expect(cssNoComments).toMatch(
      /html\[data-reduced-motion="1"\]\s+\.control-motion[\s\S]*?transition-duration\s*:\s*80ms/
    );
    expect(cssNoComments).toMatch(
      /html\[data-reduced-motion="1"\]\s+\.control-motion[\s\S]*?animation-duration\s*:\s*140ms/
    );
    expect(cssNoComments).toMatch(
      /html\[data-reduced-motion="1"\] \.sticker-anim \{ animation-duration: 0\.14s !important; animation-iteration-count: 1 !important; \}/
    );
  });

  it("renders onboarding step digits as bare transparent numbers without a filled circle", () => {
    const authSource = readFileSync("src/components/AuthScreen.tsx", "utf8");
    const stepper = authSource.slice(authSource.indexOf("Индикатор шагов"), authSource.indexOf("Карточка шага"));
    expect(stepper).toMatch(/\{\s*i\s*\+\s*1\s*\}/);
    expect(stepper).not.toMatch(/w-9 h-9/);
    expect(stepper).not.toMatch(/border-transparent/);
    expect(stepper).not.toMatch(/\bbg-\[var\(--acc\)\]/);
    expect(stepper).not.toMatch(/\bstyle=\{step >= i \? \{ background:/);
    expect(stepper).not.toMatch(/IconCheck/);
    expect(css).toMatch(/\.screen-enter\s*\{\s*animation:\s*screenEnter 420ms cubic-bezier\(0\.16, 1, 0\.3, 1\)/);
    expect(css).toMatch(/\.screen-veil\s*\{\s*display:\s*none/);
    expect(css).toMatch(/\.screen-swap\s*\{[\s\S]*?animation:\s*screenSwapForward 420ms cubic-bezier\(0\.16, 1, 0\.3, 1\)/);
    expect(css).toMatch(/\.screen-swap--back\s*\{[\s\S]*?animation-name:\s*screenSwapBack/);
    expect(css).toMatch(/@keyframes\s+screenEnter\s*\{[\s\S]*?opacity:\s*0[\s\S]*?translate3d\(0,\s*18px/);
    expect(css).toMatch(/@keyframes\s+screenSwapForward\s*\{[\s\S]*?translate3d\(22px/);
    expect(css).toMatch(/@keyframes\s+screenSwapBack\s*\{[\s\S]*?translate3d\(-22px/);
    expect(cssNoComments).toMatch(/prefers-reduced-motion:[\s\S]*?\.screen-veil[\s\S]*?animation:\s*none/);
    expect(cssNoComments).toMatch(/data-reduced-motion="1"[\s\S]*?\.screen-veil[\s\S]*?display:\s*none/);
    expect(cssNoComments).toMatch(/data-reduced-motion="1"[\s\S]*?animation-duration:\s*140ms\s*!important/);
    expect(cssNoComments).toMatch(/\.screen-veil\s*\{\s*display:\s*none/);
  });

  it("keeps the new surface and semantic tokens available in all themes", () => {
    const base = extractTokens(".app-root");
    for (const token of ["--g-panel", "--g-hover", "--danger", "--danger-solid", "--danger-ink", "--success", "--warning", "--info"]) {
      expect(base[token], `--${token.replace(/^--/, "")} missing`).toBeTruthy();
    }
    expect(css).not.toMatch(/--acc-grad\s*:/);
    for (const rule of cssRules) {
      if (rule.selector === ".glass-panel") continue;
      expect(positiveBlurValues(rule.body), `backdrop blur outside .glass-panel: "${rule.selector}"`).toEqual([]);
    }
  });
});

function openingTagWith(marker: string): string {
  const markerIndex = chatPartsSource.indexOf(marker);
  if (markerIndex < 0) return "";
  const start = chatPartsSource.lastIndexOf("<", markerIndex);
  if (start < 0) return "";
  let braces = 0;
  for (let i = start; i < chatPartsSource.length; i++) {
    const ch = chatPartsSource[i];
    if (ch === "{") braces++;
    else if (ch === "}") braces--;
    else if (ch === ">" && braces === 0) return chatPartsSource.slice(start, i + 1);
  }
  return "";
}

describe("ChatParts bubble source contract", () => {
  const cvBubbleTag = openingTagWith("cv-bubble");

  it("lets bubble CSS surfaces control backgrounds and keeps token-based no-glass fallback", () => {
    expect(chatPartsSource).not.toMatch(/\bconst\s+bubbleStyle\b/);
    expect(chatPartsSource).not.toMatch(/style=\{bubbleStyle\}/);
    expect(cssNoComments).toMatch(/@layer components\s*\{\s*\.bubble-me,\s*\.bubble-other\s*\{/);
    expect(cssNoComments).toMatch(/html\[data-glass="0"\] \.app-root,[\s\S]*?--liq-other-base:\s*var\(--bg-1\)/);
  });

  it("removes the root entrance animation from .cv-bubble", () => {
    expect(cvBubbleTag, ".cv-bubble root element not found").not.toBe("");
    expect(cvBubbleTag, ".cv-bubble root still sets initial").not.toMatch(/\binitial\s*=/);
    expect(cvBubbleTag, ".cv-bubble root still sets animate").not.toMatch(/\banimate\s*=/);
  });

  it("has no inline media blur in ChatParts.tsx", () => {
    expect(chatPartsSource).not.toMatch(/backdropFilter/);
    expect(chatPartsSource).not.toMatch(/backdrop-filter/);
  });

  it("keeps swipe handlers on .cv-bubble and style={swipeStyle} on the inner container", () => {
    expect(cvBubbleTag).toMatch(/\bonPointerDown\s*=/);
    expect(cvBubbleTag).toMatch(/\bonPointerUp\s*=/);
    expect(chatPartsSource).toMatch(/style=\{swipeStyle\}/);
  });

  it("uses control-motion instead of transition-all on the VideoCircle mute button", () => {
    const muteButtonTag = openingTagWith("onClick={toggleMute}");
    expect(muteButtonTag, "VideoCircle mute button not found").not.toBe("");
    expect(muteButtonTag).toMatch(/\bcontrol-motion\b/);
    expect(muteButtonTag).not.toMatch(/\btransition-all\b/);
  });
});

describe("all production screens follow the glass performance contract", () => {
  const sources = [
    ...productionComponentSources("src/components").map((item) => ({ path: item.path, source: item.source })),
    { path: "src/App.tsx", source: readFileSync("src/App.tsx", "utf8") },
  ];

  it("has no inline blur, heavy shadows, layout animations or unsupported transitions", () => {
    for (const { path, source } of sources) {
      expect(source).not.toMatch(/\bbackdropFilter\b|backdrop-filter\s*:/);
      expect(source).not.toMatch(/\bboxShadow\s*:/);
      expect(source).not.toMatch(/\btransition-(?:all|colors|shadow|transform)\b/);
      expect(source).not.toMatch(/\btransition-\[/);
      /* Shared-layout Morph (layoutId) разрешён только в едином примитиве MorphPill (ui.tsx):
         он используется для маленьких подложек вкладок/сегментов, а не для тяжёлых списков. */
      if (path.endsWith("ui.tsx")) expect(source.match(/\blayoutId\s*=/g)?.length ?? 0).toBe(1);
      else for (const line of source.split("\n")) {
        if (/\blayoutId\s*=/.test(line)) expect(line).toMatch(/<MorphPill\b[^>]*\blayoutId\s*=/);
      }
      expect(source).not.toMatch(/\b(?:initial|animate|exit)=\{\{[^}]*(?:width|height)\b/);
      expect(source).not.toMatch(/(?:group-)?hover:scale-/);
    }
  });

  it("does not use inline decorative gradients outside theme previews", () => {
    for (const { source } of sources) {
      const withoutSwatches = source.replace(/const THEME_SWATCHES[\s\S]*?\n\];/, "");
      expect(withoutSwatches).not.toMatch(/(?:linear|radial)-gradient\(/i);
      expect(withoutSwatches).not.toMatch(/bg-gradient-to-/);
    }
  });

  it("does not reference the removed legacy accent gradient token", () => {
    for (const { source } of sources) expect(source).not.toMatch(/--acc-grad/);
    expect(css).not.toMatch(/--acc-grad/);
  });
});

describe("production Toggle accessibility contract", () => {
  it("gives every production Toggle caller a non-empty accessible label", () => {
    const callers = productionComponentSources("src/components").flatMap(({ path, source }) =>
      [...source.matchAll(/<Toggle\b([\s\S]*?)\/>/g)].map((match) => ({ path, props: match[1] }))
    );
    const byFile = (name: string) => callers.filter((caller) => caller.path.endsWith(name));

    expect(byFile("SettingsScreen.tsx")).toHaveLength(16);
    expect(byFile("AuthScreen.tsx")).toHaveLength(1);
    expect(callers.length).toBeGreaterThan(11);
    for (const caller of callers) {
      expect(caller.props, `${caller.path} Toggle lacks a non-empty label`).toMatch(/\blabel\s*=\s*(?:"[^"]+"|'[^']+'|\{\s*t\(\s*"[^"]+"\s*\)\s*\})/);
    }
  });
});
