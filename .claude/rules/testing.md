# Testing and verification

- `npm run check` after any code change; `npm run build` after any change under `web/` before testing in a browser.
- Test against a throwaway database, never `data/rachisu.db`:
  `RACHISU_DB=<scratchpad>/test.db PORT=4101 node server/index.js` (copy `data/rachisu.db` to the scratch path first, or run `RACHISU_DB=<scratch>.db npm run seed`).
- API changes: exercise them with curl (success, validation error, signed-out 401, non-admin 403 where relevant).
- Frontend changes: run the app, screenshot affected routes at 1440, 1024, 768 and 390 in light and dark, check console errors and horizontal overflow (`responsive-audit` skill), then look at the screenshots (`ui-review` skill).
- Report what was verified and what was not. Compiling is not done.
