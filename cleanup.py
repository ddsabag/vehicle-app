#!/usr/bin/env python3
"""One-off, 24.12.2026: deletes the finished branches named in list.txt, and nothing else.

list.txt: <branch> <sha256 of "branch:commit">. A branch goes only when its head is still the commit that was checked;
git compares it once more in the same step (--force-with-lease), so a branch that moved stays. It stops at the first refusal.
"""
import hashlib, re, subprocess, sys
KEEP = {'main', 'next', 'calendar', 'alert-state', 'triage-out', 'social-queue', 'feedback-data', 'ai-usage', 'flashes', 'data-status',
        'gh-pages', 'guard-baseline', 'ui-baseline', 'inspect-output', 'seo-data', 'seo-track', 'own-data', 'zombie-data', 'web-watch', 'seo-auto', 'catalog-data'}
EXPECT = int(sys.argv[1])
def git(*a): return subprocess.run(['git', *a], capture_output=True, text=True)
def heads():
    r = git('ls-remote', '--heads', 'origin')
    if r.returncode: sys.exit('ls-remote: ' + r.stderr[:300])
    return {l.split('\t')[1][11:]: l.split('\t')[0] for l in r.stdout.splitlines()}
rows = [l.split() for l in open('list.txt', encoding='utf-8') if l.strip() and not l.startswith('#')]
if len(rows) != EXPECT or len({b for b, _ in rows}) != EXPECT: sys.exit(f'the list holds {len(rows)} names, not {EXPECT}')
bad = [b for b, _ in rows if b in KEEP or b.startswith('-') or not re.fullmatch(r'[A-Za-z0-9._/-]+', b)]
if bad: sys.exit('names that must stay: ' + ', '.join(bad))
now = heads()
ok, moved, missing = [], [], []
for b, h in rows:
    if b not in now: missing.append(b)
    elif hashlib.sha256(f'{b}:{now[b]}'.encode()).hexdigest() != h: moved.append(b)
    else: ok.append((b, now[b]))
print(f'branches on GitHub {len(now)}; in the list {len(rows)}; unchanged since the check {len(ok)}; moved, so they stay {moved}; already gone {missing}', flush=True)
done, fail = [], False
for i in range(0, len(ok), 20):
    part = ok[i:i + 20]
    r = git('push', '--porcelain', 'origin', *[f'--force-with-lease=refs/heads/{b}:{s}' for b, s in part], *[f':refs/heads/{b}' for b, _ in part])
    gone = {l.split('\t')[1].lstrip(':').replace('refs/heads/', '', 1) for l in r.stdout.splitlines() if l.startswith('-\t')}
    for b, _ in part:
        if b in gone: done.append(b); print('deleted', b, flush=True)
    if r.returncode or len(gone) != len(part):
        fail = True; print('stopped:', re.sub(r'[0-9a-f]{40}', '<commit>', (r.stdout + r.stderr)[-1500:])); break
left = heads()
others = sorted(set(now) - set(left) - {b for b, _ in rows})
print(f'deleted {len(done)} of {len(ok)}; branches now {len(left)}; listed and still there {[b for b, _ in ok if b in left]}; gone though not in the list {others}')
sys.exit(1 if fail or any(b in left for b, _ in ok) else 0)
