---
paths:
  - "web/src/**"
---
# Front end

- One screen per file in `web/src/pages/`. Shared pieces go in `components/ui.tsx`; drawings in `components/Drawings.tsx`.
- Data comes through `useApi` / `api()` in `api.ts`; render it with `<Load s={...}>{(data) => ...}</Load>` so loading, error and empty states are handled the same way everywhere.
- Page shell: `<Page title sub actions>`; sections in `<Panel>`; forms with `<Field>` inside `.form`; dialogs with `<Modal>`.
- Tabs and views that should survive a reload go in the URL (`useTab`, search params), not component state.
- Format money and dates only with `lib/format.ts` (`inr`, `short`, `date`, `pct`).
- Icons: lucide-react only, `aria-hidden` when next to text.
- Styling: `styles.css` classes first (they are the app's look). Tailwind utilities are fine for one-off layout and inside kit components;
  use the token names (`bg-surface`, `text-ink-3`, `border-rule`, `text-blue`), never Tailwind's own palette (`bg-slate-800`, `text-purple-500`).
- Kit components (shadcn, Magic UI, Aceternity) live in `components/kit/`. After adding one: swap its colours to tokens, check it in light
  and dark, add reduced-motion handling, and keep it to places where it serves the content. Check the licence of anything not MIT.
- Animation: CSS first; `motion/react` for interaction-driven motion (layout changes, enter and exit). Always respect `useReducedMotion()`.
- No MUI, Chakra, CSS-in-JS, or a second icon set.
- Keep TypeScript strict-clean: `npm run check` must pass, and `npm run lint` must show no errors.
