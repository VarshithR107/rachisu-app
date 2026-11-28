---
name: responsive-audit
description: Screenshot Rachisu routes at 1440/1024/768/390 in light and dark, signed in, and report console errors and horizontal overflow. Use after any UI change, before calling it done.
---
# Responsive audit

Needs a running throwaway server (never `data/rachisu.db`) and a user on it.

```bash
# 1. throwaway server (copy the real db or seed a scratch one), run in the background
RACHISU_DB="$SCRATCH/test.db" PORT=4101 node server/index.js
# 2. audit (credentials come from the environment, never from files in the repo)
RACHISU_USER=me@example.in RACHISU_PASS=... python .claude/skills/responsive-audit/audit.py \
  --base http://127.0.0.1:4101 --out "$SCRATCH/audit" --routes / /approvals /projects
```

Options: `--widths 1440,1024,768,390`, `--themes light,dark`, `--wait 1500` (ms after load; raise it to catch the end of the drawing animations), `--routes` (default: every main route).

Output: `<out>/<route>-<theme>-<width>.png` and `<out>/report.json`. The script prints one line per problem and exits 1 if any page has a console error or scrolls sideways.

Then **open the screenshots and look at them** with the `ui-review` checklist. A clean report only means nothing crashed or overflowed.
