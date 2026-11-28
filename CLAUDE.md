# Rachisu site office

Internal web app for Rachisu Constructions: projects, bills, approvals, payments, attendance,
stores, GST, bank reconciliation, and CPWD tender intelligence (15 to 50 crore band).
Users are site engineers, stores staff, accounts and the owner, mostly on laptops, some on phones.

## Stack
- Front end: React 18 + TypeScript + Vite 5 in `web/src` (built to `web/dist`), react-router-dom 6, lucide-react.
- Styling: the hand-written design system in `web/src/styles.css` is the base and always wins.
  Tailwind v4 is installed **utilities only, no preflight** (`web/src/tailwind.css`), in cascade layers below `styles.css`;
  its colours, fonts and radii map to the app tokens (`bg-surface`, `text-ink-2`, `border-rule`, `rounded-md`).
- Component kits: shadcn CLI (`components.json`), with Magic UI (`@magicui/<name>`) and Aceternity (`@aceternity/<name>`) registries.
  Added components go to `web/src/components/kit/`. Animation: `motion` (`motion/react`). Helper `cn()` in `lib/utils.ts`.
  Do not add MUI, Chakra, CSS-in-JS or a second icon set.
- Back end: Express 4, plain JavaScript ES modules in `server/` (no build step).
- Database: SQLite via better-sqlite3 (`data/rachisu.db`, WAL). Tender data is read-only from `../cpwd_output` and `../cpwd-tender-tracker`.
- Auth: `server/auth.js` (scrypt, hashed session tokens, httpOnly cookie). Every `/api` route except `/api/auth/*` needs a user.

## Layout
- `server/index.js` API + static hosting; `server/auth.js` sign-in; `server/db.js` schema, `migrate()`, `audit()`, `actor()`; `server/tenders.js`; `server/seed.js` sample data.
- `web/src/pages/*` one file per screen; `components/ui.tsx` shared pieces (Page, Panel, Load, Empty, Modal, Field, Pill); `components/Drawings.tsx` isometric SVG drawings; `api.ts` fetch helper + scope; `lib/format.ts` money/date formatting.

## Commands
- `npm run build` type-checks (`tsc --noEmit -p web`) and builds. Run it after any change under `web/`.
- `npm run check` type-check + syntax-check the server, without building.
- `npm run lint` ESLint (bugs, not style). `npm run format` / `format:check` Prettier. Most older files are not Prettier-formatted yet;
  the edit hook formats only new or already-formatted files, so do not run `npm run format` on the whole tree unless asked.
- Add a kit component: `npx shadcn@4.23.1 add @magicui/border-beam` (or `button`, `@aceternity/spotlight`).
  Aceternity items ignore `-p` and land in `components/ui/` at the root: move them into `web/src/components/kit/` and delete the root folder.
- `npm run serve` serves API + built app on http://127.0.0.1:4100. `npm run dev` Vite on 5180 (API must run too).
- A throwaway server: `RACHISU_DB=<scratch>.db PORT=4101 node server/index.js`. Never test against `data/rachisu.db`.

## Conventions
- Write user-facing text in plain English, sentence case, Indian money format (`inr`, `short` in `lib/format.ts`).
- Record the signed-in user with `actor()` in every insert and `audit()` call; never hard-code a username.
- Never send password hashes or session tokens to the client.
- New schema columns go through `migrate()` in `server/db.js` (ALTER if missing), so existing databases upgrade.
- Seed data is sample; the real project record CUPK-001 and tender data are real.

Detailed rules live in `.claude/rules/` (loaded by path). Specialist agents live in `.claude/agents/`.
Before calling a frontend change done, run it and look at it (see the `ui-review` and `responsive-audit` skills).
