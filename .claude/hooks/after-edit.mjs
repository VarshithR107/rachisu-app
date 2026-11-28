// PostToolUse (Edit|Write|MultiEdit): cheap checks on the one file that changed.
//  1. server/*.js: instant syntax check.
//  2. Prettier: formats the file, but only if it is new or its committed version was already
//     formatted, so an edit never rewrites a whole old file into a new style. (After a one-time
//     `npm run format`, every file qualifies.)
//  3. ESLint on code files; only errors block, warnings are left for `npm run lint`.
//  4. Front-end edits are noted; the TypeScript check runs once when the turn ends (stop-check.mjs).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, relative } from 'node:path';

let input = {};
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }
const file = String(input.tool_input?.file_path || '').replace(/\\/g, '/');
const root = (process.env.CLAUDE_PROJECT_DIR || process.cwd()).replace(/\\/g, '/');
if (!file || !file.toLowerCase().startsWith(root.toLowerCase() + '/')) process.exit(0);
const rel = relative(root, file).replace(/\\/g, '/');
const bin = (name) => join(root, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', shell: process.platform === 'win32', timeout: 30000, ...opts });

if (/^server\/[^/]+\.js$/.test(rel)) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (e) {
    process.stderr.write(`Syntax error in ${rel}:\n${String(e.stderr || e.message).slice(0, 1500)}`);
    process.exit(2);
  }
}

const formattable = /\.(tsx?|jsx?|mjs|css|json|md)$/.test(rel) && !/^(web\/dist|node_modules|data|\.claude)\//.test(rel) && rel !== 'package-lock.json';
if (formattable && existsSync(bin('prettier'))) {
  const committed = run('git', ['show', `HEAD:${rel}`]);
  let wasClean = committed.status !== 0; // not in git yet: a new file, format it
  if (!wasClean) {
    wasClean = run(bin('prettier'), ['--check', '--stdin-filepath', rel], { input: committed.stdout }).status === 0;
  }
  if (wasClean) run(bin('prettier'), ['--write', '--log-level', 'warn', rel]);
}

if (/^(web\/src\/.+\.(tsx?)|server\/[^/]+\.js)$/.test(rel) && existsSync(bin('eslint'))) {
  const r = run(bin('eslint'), ['--quiet', '--no-warn-ignored', rel]);
  if (r.status === 1) {
    process.stderr.write(`ESLint errors in ${rel}:\n${(r.stdout + r.stderr).slice(0, 2000)}`);
    process.exit(2);
  }
}

if (/^web\/src\/.+\.(tsx?|css)$/.test(rel)) {
  const dir = join(root, '.claude', '.state');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'web-dirty'), rel);
}
process.exit(0);
