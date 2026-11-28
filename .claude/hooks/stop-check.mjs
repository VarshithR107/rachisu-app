// Stop: if front-end files changed this turn, run the TypeScript check once.
// On failure Claude is told the errors and keeps working; otherwise it stays silent.
import { existsSync, rmSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

let input = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch {}
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const flag = join(root, '.claude', '.state', 'web-dirty');
if (!existsSync(flag)) process.exit(0);
// a second stop in a row after a failed check: let Claude stop rather than loop
if (input.stop_hook_active) { rmSync(flag, { force: true }); process.exit(0); }

try {
  execSync('npx tsc --noEmit -p web', { cwd: root, stdio: 'pipe', timeout: 90000 });
  rmSync(flag, { force: true });
  process.exit(0);
} catch (e) {
  const out = String(e.stdout || '') + String(e.stderr || '');
  process.stderr.write(`TypeScript check failed after front-end edits:\n${out.slice(0, 3000)}`);
  process.exit(2);
}
