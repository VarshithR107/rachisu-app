---
paths:
  - "web/src/**"
---
# Accessibility (WCAG 2.2 AA)

- Semantic elements first: `button` for actions, `a`/`Link` for navigation, real `table` for tabular data with `th scope`.
- Every input has a `<label htmlFor>` (or `Field`); hints/errors are tied with `aria-describedby`; invalid fields get `aria-invalid`.
- Errors and async results announce via `role="alert"` or `aria-live`.
- Visible focus on everything interactive (`:focus-visible` styles exist; never remove outlines without a replacement).
- Text contrast 4.5:1 (3:1 for large text and UI boundaries) in both light and dark themes, including on the print blue.
- Icon-only buttons need `aria-label`; decorative SVG gets `aria-hidden`.
- Keyboard: modals trap and restore focus and close on Escape; nothing requires hover.
- Motion respects `prefers-reduced-motion`; nothing flashes more than 3 times a second.
- Touch targets at least 40px on phone widths.
