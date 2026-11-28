// PreToolUse (Edit|Write|MultiEdit|NotebookEdit): refuse hand edits to files that must only change
// through the app or a tool: the live database, build output, dependencies, the lockfile, env files.
import { readFileSync } from 'node:fs';

let input = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }
const file = String(input.tool_input?.file_path || input.tool_input?.notebook_path || '').replace(/\\/g, '/');
if (!file) process.exit(0);

const blocked = [
  [/\/data\/[^/]+\.db(-wal|-shm)?$/i, 'the SQLite database changes only through the app or a migration in server/db.js'],
  [/\/web\/dist\//i, 'web/dist is build output; change web/src and run npm run build'],
  [/\/node_modules\//i, 'node_modules is managed by npm'],
  [/\/package-lock\.json$/i, 'package-lock.json changes only through npm install'],
  [/\/\.env(\.[^/]*)?$/i, '.env files hold secrets; ask the user to edit them'],
];
for (const [re, why] of blocked) {
  if (re.test(file)) {
    process.stderr.write(`Blocked edit to ${file}: ${why}.`);
    process.exit(2);
  }
}
process.exit(0);
