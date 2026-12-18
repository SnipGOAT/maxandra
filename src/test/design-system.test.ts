import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import rawCss from "../index.css?raw";
import rawChatParts from "../components/ChatParts.tsx?raw";

// Vitest stubs CSS imports (including ?raw) to an empty string when css processing is off.
const css = rawCss || readFileSync("src/index.css", "utf8");
const chatPartsSource = rawChatParts || readFileSync("src/components/ChatParts.tsx", "utf8");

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
  it("keeps base glass classes flat: no positive blur and no gradient fills", () => {
    for (const selector of [".glass", ".glass-soft", ".glass-deep", ".glass-flat"]) {
      const rules = rulesFor(selector);
      expect(rules.length, `${selector} rule missing`).toBeGreaterThan(0);
      for (const rule of rules) {
        expect(positiveBlurValues(rule.body), `${selector} sets blur`).toEqual([]);
        expect(rule.body, `${selector} sets backdrop-filter`).not.toMatch(/backdrop-filter/i);
        expect(rule.body, `${selector} uses gradient`).not.toMatch(/gradient\(/i);
      }
    }
    expect(rulesFor(".glass::after"), ".glass::after highlight should be removed").toHaveLength(0);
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

  it("defines an opt-in .glass-live with a static fill and blur of at most 4px", () => {
    const rules = rulesFor(".glass-live");
    expect(rules.length, ".glass-live rule missing").toBeGreaterThan(0);
    const fillRule = rules.find((rule) => /\bbackground\s*:/i.test(rule.body));
    expect(fillRule, ".glass-live needs a base fill").toBeTruthy();
    const base = declarationsOf(fillRule!.body);
    expect(base.background).toBe("var(--bg-1)");
    expect(fillRule!.body).not.toMatch(/gradient\(/i);

    const supportedRule = cssNoComments.match(/@supports\s*\(([^{}]+)\)\s*\{\s*\.glass-live\s*\{([^{}]*)\}\s*\}/);
    expect(supportedRule, ".glass-live blur and translucent fill must be support-gated together").toBeTruthy();
    expect(supportedRule![1]).toMatch(/backdrop-filter:\s*blur\(4px\)/);
    expect(supportedRule![1]).toMatch(/-webkit-backdrop-filter:\s*blur\(4px\)/);
    const supported = declarationsOf(supportedRule![2]);
    expect(supported.background).toBe("var(--g-bg)");
    expect(supported["backdrop-filter"]).toMatch(/blur\(4px\)/);
    expect(supported["-webkit-backdrop-filter"]).toMatch(/blur\(4px\)/);

    const blurs = positiveBlurValues(supportedRule![2]);
    expect(blurs.length, ".glass-live should declare backdrop blur").toBeGreaterThan(0);
    for (const blur of blurs) expect(blur).toBeLessThanOrEqual(4);
  });

  it("disables .glass-live blur under low performance and keeps a dense fill", () => {
    const rules = rulesFor('html[data-perf="low"] .glass-live');
    expect(rules.length, "low-perf .glass-live rule missing").toBeGreaterThan(0);
    const declarations = declarationsOf(rules[rules.length - 1].body);
    expect(declarations["backdrop-filter"]).toBe("none");
    expect(declarations["-webkit-backdrop-filter"]).toBe("none");
    expect(declarations["background"] ?? "").toMatch(/color-mix\(/i);
  });

  it("disables .glass-live blur for no-glass and data-glass=0 regardless of device", () => {
    for (const selector of [".no-glass .glass-live", 'html[data-glass="0"] .glass-live']) {
      const rules = rulesFor(selector);
      expect(rules.length, `${selector} rule missing`).toBeGreaterThan(0);
      const declarations = declarationsOf(rules[rules.length - 1].body);
      expect(declarations["backdrop-filter"], selector).toBe("none");
      expect(declarations["-webkit-backdrop-filter"], selector).toBe("none");
    }
  });

  it("never re-enables positive blur on shared glass classes (including mobile/low-perf)", () => {
    for (const rule of cssRules) {
      const mentionsBaseGlass = /\.glass(-soft|-deep|-flat)?(?![\w-])/.test(rule.selector);
      if (!mentionsBaseGlass || /glass-live/.test(rule.selector)) continue;
      expect(positiveBlurValues(rule.body), `blur leaked via "${rule.selector}"`).toEqual([]);
    }
  });

  it("does not use blur inside bubble rules", () => {
    const bubbleRules = cssRules.filter((rule) => /\.bubble-(me|other)\b/.test(rule.selector));
    expect(bubbleRules.length).toBeGreaterThan(0);
    for (const rule of bubbleRules) {
      expect(rule.body, `blur in "${rule.selector}"`).not.toMatch(/blur\(/i);
    }
  });

  it("removes legacy bubble gradients and large/inset shadows while preserving .bubble-other static fill", () => {
    const meRules = rulesFor(".bubble-me");
    const otherRules = rulesFor(".bubble-other");
    expect(meRules.length, ".bubble-me rule missing").toBeGreaterThan(0);
    expect(otherRules.length, ".bubble-other rule missing").toBeGreaterThan(0);
    for (const rule of [...meRules, ...otherRules]) {
      expect(rule.body, `gradient in "${rule.selector}"`).not.toMatch(/gradient\(/i);
      expect(declarationsOf(rule.body)["box-shadow"], `box-shadow in "${rule.selector}"`).toBeUndefined();
    }
    const me = declarationsOf(meRules[0].body);
    const other = declarationsOf(otherRules[0].body);
    expect(me["background"], ".bubble-me static fill missing").toMatch(/color-mix\(/i);
    expect(me["border"], ".bubble-me border removed").toBeTruthy();
    expect(other["border"], ".bubble-other border removed").toBeTruthy();
    expect(other["background"], ".bubble-other static fill changed").toBe("var(--g-bg-soft)");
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
    expect(tokens["--motion-fast"]).toBe("160ms");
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
      expect(["opacity", "transform"]).toContain(property);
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
  });

  it("keeps the new surface and semantic tokens available in all themes", () => {
    const base = extractTokens(".app-root");
    for (const token of ["--g-panel", "--g-hover", "--danger", "--danger-solid", "--danger-ink", "--success", "--warning", "--info"]) {
      expect(base[token], `--${token.replace(/^--/, "")} missing`).toBeTruthy();
    }
    expect(css).not.toMatch(/--acc-grad\s*:/);
    for (const rule of cssRules) {
      if (rule.selector.includes(".glass-live")) continue;
      expect(positiveBlurValues(rule.body), `backdrop blur outside .glass-live: "${rule.selector}"`).toEqual([]);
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

  it("lets bubble CSS surfaces and no-glass fallbacks control backgrounds", () => {
    expect(chatPartsSource).not.toMatch(/\bconst\s+bubbleStyle\b/);
    expect(chatPartsSource).not.toMatch(/style=\{bubbleStyle\}/);
    expect(cssRules.some((rule) => rule.selector === ".no-glass .bubble-me" || rule.selector.includes(".no-glass .bubble-me"))).toBe(true);
    expect(cssRules.some((rule) => rule.selector.includes(".no-glass .bubble-other"))).toBe(true);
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
    ...productionComponentSources("src/components").map((item) => item.source),
    readFileSync("src/App.tsx", "utf8"),
  ];

  it("has no inline blur, heavy shadows, layout animations or unsupported transitions", () => {
    for (const source of sources) {
      expect(source).not.toMatch(/\bbackdropFilter\b|backdrop-filter\s*:/);
      expect(source).not.toMatch(/\bboxShadow\s*:/);
      expect(source).not.toMatch(/\btransition-(?:all|colors|shadow|transform)\b/);
      expect(source).not.toMatch(/\btransition-\[/);
      expect(source).not.toMatch(/\blayoutId\s*=/);
      expect(source).not.toMatch(/\b(?:initial|animate|exit)=\{\{[^}]*(?:width|height)\b/);
      expect(source).not.toMatch(/(?:group-)?hover:scale-/);
    }
  });

  it("does not use inline decorative gradients outside theme previews", () => {
    for (const source of sources) {
      const withoutSwatches = source.replace(/const THEME_SWATCHES[\s\S]*?\n\];/, "");
      expect(withoutSwatches).not.toMatch(/(?:linear|radial)-gradient\(/i);
      expect(withoutSwatches).not.toMatch(/bg-gradient-to-/);
    }
  });

  it("does not reference the removed legacy accent gradient token", () => {
    for (const source of sources) expect(source).not.toMatch(/--acc-grad/);
    expect(css).not.toMatch(/--acc-grad/);
  });
});

describe("production Toggle accessibility contract", () => {
  it("gives every production Toggle caller a non-empty accessible label", () => {
    const callers = productionComponentSources("src/components").flatMap(({ path, source }) =>
      [...source.matchAll(/<Toggle\b([\s\S]*?)\/>/g)].map((match) => ({ path, props: match[1] }))
    );
    const byFile = (name: string) => callers.filter((caller) => caller.path.endsWith(name));

    expect(byFile("SettingsScreen.tsx")).toHaveLength(10);
    expect(byFile("AuthScreen.tsx")).toHaveLength(1);
    expect(callers.length).toBeGreaterThan(11);
    for (const caller of callers) {
      expect(caller.props, `${caller.path} Toggle lacks a non-empty label`).toMatch(/\blabel\s*=\s*(["'])\S[\s\S]*?\1/);
    }
  });
});
