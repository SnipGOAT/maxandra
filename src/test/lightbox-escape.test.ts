import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("media lightbox Escape close", () => {
  it("uses useEscapeClose in every lightbox component", () => {
    const ui = readFileSync("src/components/ui.tsx", "utf8");
    expect(ui).toContain("export function useEscapeClose");
    for (const file of ["src/components/ChatView.tsx", "src/components/ProfileScreen.tsx", "src/components/UserProfileScreen.tsx"]) {
      const src = readFileSync(file, "utf8");
      expect(src).toContain("useEscapeClose(");
    }
  });
});
