---
paths:
  - "web/src/**"
---
# Visual design system

The look is a construction drawing: a cyanotype "print" (deep blue with a drafting grid, on `.rail`, `.hero`, `.job-print`, `.auth-print`) set against plain light/dark work surfaces.

- Colour, type and spacing come from the custom properties at the top of `styles.css` (`--bg`, `--surface`, `--ink*`, `--rule*`, `--blue`, `--amber`, `--moss`, `--brick`, `--print-*`). Never hard-code a new colour; add a token in both light and dark blocks if one is truly missing.
- Type: Archivo Variable (`--head`, condensed via `font-stretch`) for headings and figures; IBM Plex Sans (`--body`) for text. Tabular numerals for money.
- Status colour has meaning: amber = needs action/sample, brick = overdue/rejected/owed, moss = done/paid, blue = primary action. Do not use them as decoration.
- One primary button per view. Buttons say a verb and an object ("Make a payment").
- Radius scale `--r-sm`, `--r`, `--r-lg` only. Shadow `--lift` / `--lift-hover` only.
- Motion: purposeful and short (`--m-out`, `--m-ease`). The self-drawing SVGs in `Drawings.tsx` are the signature moment; do not add scattered fade-ins elsewhere. Everything must rest under `prefers-reduced-motion`.
- Empty states use `<Empty>` (with its drawing) and tell the user what to do next. Errors say what happened and how to fix it.
- Copy: plain English, sentence case, no all-caps labels, no exclamation marks.
- Avoid: gradients as decoration, glassmorphism, cards inside cards, random hover tilts, generic SaaS hero layouts.
- Kit components from Magic UI or Aceternity are ingredients, not the look: restyle them to the tokens above and the drawing-sheet feel.
  Skip effects that fight it (purple glows, starfields, 3D tilt cards, spotlight gradients on work screens).
