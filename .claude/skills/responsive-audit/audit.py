"""Responsive audit for the Rachisu app: sign in, visit routes at several widths and themes,
save screenshots, and report console errors and horizontal overflow."""
import argparse, json, os, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROUTES = ['/', '/approvals', '/projects', '/expenses', '/procurement', '/attendance', '/payments',
          '/inventory', '/ledger', '/reports', '/gst', '/accounts', '/audit', '/settings',
          '/tenders', '/tenders/search', '/tenders/live']
HEIGHTS = {1440: 900, 1024: 768, 768: 1024, 390: 844}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', default='http://127.0.0.1:4101')
    ap.add_argument('--out', required=True)
    ap.add_argument('--routes', nargs='*', default=ROUTES)
    ap.add_argument('--widths', default='1440,1024,768,390')
    ap.add_argument('--themes', default='light,dark')
    ap.add_argument('--wait', type=int, default=1500)
    a = ap.parse_args()
    user, pw = os.environ.get('RACHISU_USER'), os.environ.get('RACHISU_PASS')
    if not user or not pw:
        sys.exit('Set RACHISU_USER and RACHISU_PASS for a user on the test server.')
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    problems, shots = [], []
    with sync_playwright() as p:
        b = p.chromium.launch()
        for theme in a.themes.split(','):
            for w in map(int, a.widths.split(',')):
                ctx = b.new_context(viewport={'width': w, 'height': HEIGHTS.get(w, 900)}, color_scheme=theme)
                page = ctx.new_page()
                errs = []
                page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
                page.on('pageerror', lambda e: errs.append(str(e)))
                page.goto(a.base + '/', wait_until='networkidle')
                if page.locator('#identifier').count():
                    page.fill('#identifier', user)
                    page.fill('#password', pw)
                    page.click('button.auth-go')
                    page.wait_for_selector('.who', timeout=15000)
                for r in a.routes:
                    errs.clear()
                    page.goto(a.base + r, wait_until='networkidle')
                    page.wait_for_timeout(a.wait)
                    over = page.evaluate('document.documentElement.scrollWidth - innerWidth')
                    name = (r.strip('/').replace('/', '_').replace('?', '_') or 'dashboard') + f'-{theme}-{w}.png'
                    page.screenshot(path=str(out / name))
                    shots.append(name)
                    if over > 1:
                        problems.append(f'{r} {theme} {w}: scrolls sideways by {over}px')
                    for e in errs:
                        problems.append(f'{r} {theme} {w}: console error: {e[:200]}')
                ctx.close()
        b.close()
    (out / 'report.json').write_text(json.dumps({'screenshots': shots, 'problems': problems}, indent=2))
    print('\n'.join(problems) if problems else f'{len(shots)} screenshots, no console errors, no sideways scroll')
    print(f'saved to {out}')
    sys.exit(1 if problems else 0)


if __name__ == '__main__':
    main()
