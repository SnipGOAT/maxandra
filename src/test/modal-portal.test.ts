import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("overlays inside the sidebar escape backdrop-filter containing block", () => {
  const files = [
    "src/components/ChatsList.tsx",
    "src/components/FriendsScreen.tsx",
    "src/components/LegalDocuments.tsx",
    "src/components/ProfileScreen.tsx",
    "src/components/SettingsScreen.tsx",
    "src/components/Stories.tsx",
    "src/components/ChatParts.tsx",
    "src/components/ui.tsx",
  ];
  it("all custom fixed overlays render through ModalPortal", () => {
    for (const f of files) expect(readFileSync(f, "utf8"), f).toContain("ModalPortal");
  });
  it("new chat modal and confirm modal close with Escape", () => {
    expect(readFileSync("src/components/ChatsList.tsx", "utf8")).toContain("useEscapeClose(true, onClose)");
    expect(readFileSync("src/components/ui.tsx", "utf8")).toContain("useEscapeClose(true, onCancel)");
  });
});
