---
name: component-development
description: How to add or change a shared UI component in the Rachisu front end (ui.tsx, Drawings.tsx, styles.css) so it stays consistent, typed, accessible and reused. Use when building a component that more than one page will use.
---
# Component development

1. **Search first.** `grep -n "export function" web/src/components/ui.tsx` and look for an existing piece (Page, Panel, Load, Empty, Modal, Field, Pill, Strip, Columns, DimensionBar). Extend it with a prop before adding a new one.
2. **Where it goes.** Shared UI in `components/ui.tsx`; SVG drawings in `components/Drawings.tsx`; page-only pieces stay in the page file.
3. **API.** Small typed props interface; children for content; prefer one `variant` prop over many booleans. Pass `aria-*` through when it wraps an input.
4. **Styles.** One headed section in `styles.css` named after the component (or Tailwind utilities with token names for a kit component in `components/kit/`); short lower-case class names (`.board`, `.bcard`); tokens only; light and dark checked; a `@media (max-width: 860px)` rule if the layout changes on phones; motion inside `prefers-reduced-motion` guards.
5. **States.** Default, hover, focus-visible, disabled, loading, empty and error, where they apply.
6. **Accessibility.** Native element first; label every control; decorative SVG `aria-hidden`.
7. **Verify.** `npm run check`, `npm run build`, then `responsive-audit` on two routes that use it and `ui-review` on the screenshots.
