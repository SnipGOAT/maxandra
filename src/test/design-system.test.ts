import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import rawCss from "../index.css?raw";

// Vitest stubs CSS imports (including ?raw) to an empty string when css processing is off.
const css = rawCss || readFileSync("src/index.css", "utf8");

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
