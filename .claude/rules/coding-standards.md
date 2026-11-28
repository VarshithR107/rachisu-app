# Coding standards

- Small, direct changes that match surrounding code. No new dependency without a clear need the current stack cannot meet.
- Server: plain JS ES modules, synchronous better-sqlite3 with prepared statements and bound parameters (never string-built SQL with user input).
- Every write records the signed-in user via `actor()`; important changes also call `audit(action, entity, ref, detail)`.
- Schema changes go through `migrate()` in `server/db.js` so existing databases upgrade in place.
- API errors: `res.status(4xx).json({ error: 'Plain sentence.', field })`; the client shows `error` as written.
- Never log or return password hashes, session tokens or cookies.
- Comments explain why, not what. Name things by what users call them (bill, running bill, GRN, indent).
- Do not edit `data/*.db`, `web/dist/`, `node_modules/` or `package-lock.json` by hand (a hook blocks this).
