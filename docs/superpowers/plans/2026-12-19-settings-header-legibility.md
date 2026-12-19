# Settings Header Legibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep the Settings heading legible beneath the animated garland without disabling the decoration or adding blur.

**Architecture:** Reuse the existing `.glass-flat` utility on the Settings heading row. No new CSS, component, state, or dependency.

**Tech Stack:** React, TypeScript, existing CSS utility classes.

**Spec:** `docs/superpowers/specs/2026-12-19-settings-header-legibility-design.md`

## Global Constraints

- Keep the garland and snow animation enabled on low-performance devices.
- Do not add `backdrop-filter` to the heading.
- Preserve the existing mobile layout and avoid horizontal overflow.
- Update `AGENTS.md` when the visual bug is fixed, per project instructions.

## Review Focus

- On the light theme, ensure the flat panel remains legible and does not create a dark patch.
- At 390 px viewport width, ensure the heading and back button still fit without horizontal scrolling.
- Confirm `.glass-flat` does not compute to a non-`none` backdrop filter.
- Ensure the garland remains visible and animated around the header.
- Check that desktop settings layout is not unnecessarily cramped.

---

### Task 1: Add a flat backing to the Settings heading

**Files:**
- Modify: `src/components/SettingsScreen.tsx`
- Modify: `AGENTS.md`
- Verify: browser screenshot at 390 px and desktop; existing TypeScript, unit-test, and build commands

**Interfaces:**
- Consumes: the existing `.glass-flat` class from `src/index.css`.
- Produces: a Settings heading row with a flat translucent background; no new API.

- [x] Add `glass-flat`, rounded corners, and compact horizontal/vertical padding to the existing heading row in `SettingsScreen.tsx`.
- [x] Record the visual fix in `AGENTS.md`.
- [x] Verify on mobile and desktop screenshots; check no blur and `scrollWidth === clientWidth` at 390 px.
- [x] Run `node node_modules/typescript/bin/tsc --noEmit`, `node node_modules/vitest/vitest.mjs run`, and `npm run build`.
