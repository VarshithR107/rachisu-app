---
name: ui-review
description: Critique screenshots of Rachisu screens against the design system and fix what is wrong. Use after responsive-audit, or whenever a UI change needs a second look before it is called done.
---
# UI review

Open each screenshot (Read the PNG) and go through this list. Write down every failure as route + width/theme + what + fix; then fix, rebuild, re-shoot and look again. Two passes minimum on a significant change.

- **Hierarchy**: one obvious primary action; page title, then the figure or list that matters most; secondary detail quieter.
- **Alignment**: left edges line up with the page title; panels share widths; numbers right-aligned in tables with tabular figures.
- **Spacing**: same gap between sibling panels; no cramped table cells; nothing touching a container edge.
- **Text**: no wrapping of codes, refs or money (`CUPK-001`, `EXP-2026-0477`, `₹2,86,315`); no truncation that hides meaning without a `title`; sentence case; plain words.
- **Colour**: tokens only; amber/brick/moss only for status; contrast holds on the print blue and in dark mode.
- **States**: loading skeleton, empty state with a next step, error message that says how to fix it.
- **Phone (390)**: one column, no sideways scroll, tap targets at least 40px, menu reachable, tables scroll inside their panel.
- **Motion**: the drawing animations finish and rest; nothing else moves on its own; reduced motion shows the finished state.
- **Consistency**: same button, pill, panel and table styles as the rest of the app (compare with Dashboard and Approvals).

Rules: `.claude/rules/ui-design.md`, `.claude/rules/accessibility.md`.
