#!/usr/bin/env python3
"""Builds the static site (Cloudflare Pages) from the page's runtime set. Standard library only.

    python3 tools/build_site.py --site-url https://example.org --out dist
    python3 tools/build_site.py --list              source paths the repository must track, one per line
    python3 tools/build_site.py --write-gitignore   rewrites .gitignore from that list

The runtime set is an explicit allow-list: the page files, vendor/, the flora index and the sets it names, the birds'
index, score and two film atlases, the soundtracks, and for each tree that packs/index.json offers as `full3d` its
tree_data.json, thumbnail, the picture files both tiers name (views/ for a wide canvas, views_s/ for a narrow one) and
its GLB downloads. Nothing else is copied: no _work, review folders, test pages, .md files, exports, other packs.
The site's packs/index.json lists only the offered trees (the other rows name packs the site does not carry).

The repository also publishes the growth engine and its reading files. They are never part of the site: the build copies
only the runtime set, and the engine, requirements.txt, the root documents and docs/ appear only in the .gitignore
whitelist and in --list. The engine set is the ltree modules that the entry point and tools/rule_trace.py import, the
presets of the offered trees, the tests with their fixtures, and the two tools.
"""
import argparse
import glob
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIMIT = 25 * 1024 * 1024            # Cloudflare Pages: largest file
FILE_LIMIT = 20000                  # Cloudflare Pages: files per deployment
TRACK_WARN = 50 * 1000 * 1000       # a tracked file this big is flagged (GitHub warns at 50 MB, refuses at 100 MB)
SITE_TOKEN = '__SITE_URL__'
CHIMERA_TREE = 'demo3d'             # film3d.js ownFor(id) = id !== 'demo3d'

# The page's own files are the ones index.html names (scripts, stylesheets) plus the card; a file under vendor/ that a
# page script names is shipped with its licence text. A script the page no longer loads is not shipped.
AUDIO_FILES = ['out/audio/audio_events.json', 'out/audio/hundred_day_red.mp3', 'out/audio/birds/hundred_day_red_B17.mp3', 'out/audio/birds/hundred_day_red_B14.mp3']
# the soundtrack the page plays is B17 (B14 stays for comparison, ?birds=B14); the original is what it falls back to when the birds cannot load
BIRD_FILES = ['birds/index.json', 'birds/score.json']
TOOL_FILES = ['tools/build_site.py', '.github/audit-site.sh', '.github/workflows/deploy.yml', '.github/workflows/check.yml', '.gitignore', 'THIRD_PARTY.md']
# The growth engine: `python3 -m ltree` and `python3 tools/rule_trace.py --check` need exactly these (plus one preset per offered tree).
ENGINE_FILES = ['requirements.txt', 'tools/rule_trace.py'] + ['ltree/%s.py' % m for m in (
    '__init__', '__main__', 'api', 'build', 'check', 'check3d', 'crown', 'guide_surface', 'hybrid', 'lsystem', 'mechanics',
    'render', 'surface', 'turtle', 'views', 'views3d', 'wood_mesh', 'test_engine')] + ['ltree/README.md'] + [
    'ltree/fixtures/%s.json' % f for f in ('identity_baseline', 'fx_age', 'fx_decussate', 'fx_envelope', 'fx_spur_fruit', 'fx_weeping_load', 'fx_whorl_tier')]
ROOT_DOCS = ['README.md', 'REFERENCES.md', 'CITATION.cff', 'LICENSE']
# README media are tracked but never copied to the live viewer.
DOC_MEDIA = ['docs/%s' % f for f in (
    'preview.webp', 'poster.jpg', 'film.mp4', 'trees.jpg', 'still_rules.jpg', 'still_wood.jpg', 'still_bloom.jpg',
    'yoshino-atlas.jpg', 'yoshino-atlas-mono.jpg', 'yoshino-geometry.png')]

# A file over 25 MiB fails the build unless it is named here, with what the page does without it. Empty: none needed.
EXCLUDE_LARGE = {
    # 'packs/<id>/glb/tree_bloom.glb': 'the GLB button of that tree downloads nothing (the link is a 404)',
}
# Never part of the site, whatever the lists say.
NEVER_DIRS = {'_work', '_review', 'review', 'exports', 'test', 'tests', '__pycache__', '.git', 'node_modules'}
NEVER_SUFFIX = ('.md', '.py', '.sh', '.wav', '.m4a', '.map')


def page_files():
    with open(os.path.join(ROOT, 'index.html'), encoding='utf-8') as f:
        html = f.read()
    refs = re.findall(r'<script[^>]*\ssrc="([^"?#]+)', html) + re.findall(r'<link[^>]*rel="(?:stylesheet|icon|apple-touch-icon)"[^>]*href="([^"?#]+)', html)
    files = ['index.html'] + [r for r in refs if not re.match(r'[a-z]+:|/', r)] + ['social-card.jpg']
    vendor = []
    for r in files:
        if r.endswith('.js'):
            with open(os.path.join(ROOT, r), encoding='utf-8') as f:
                vendor += re.findall(r'vendor/[A-Za-z0-9_.-]+\.js', f.read())
    for v in sorted(set(vendor)):
        files += [v, v[:-3] + '.LICENSE']
    return files


def engine_presets():
    """The preset files the offered trees grow from (named by each pack's tree_data.json)."""
    _, rows = offered_trees()
    names = {jload('packs/%s/tree_data.json' % p['id'])['lsystem']['preset'] for p in rows}
    return ['ltree/presets/%s.json' % n for n in sorted(names)]


def jload(rel):
    with open(os.path.join(ROOT, rel), encoding='utf-8') as f:
        return json.load(f)


def offered_trees():
    idx = jload('packs/index.json')
    rows = [p for p in idx['packs'] if p.get('offered') and p.get('kind') == 'full3d']
    for p in rows:
        if not re.fullmatch(r'[A-Za-z0-9_-]+', p['id']):
            sys.exit('bad pack id ' + p['id'])
    return idx, rows


def tree_files(pid):
    """Files one tree needs: its data, thumbnail, both picture tiers, GLB downloads. -> {'data': [...], 'full': [...], 'small': [...], 'glb': [...]}"""
    base = f'packs/{pid}/'
    d = jload(base + 'tree_data.json')
    # Which picture files the page asks for (film3d.js: ownFor, barkList, ringsFor, tierFor):
    # - every tree: the tree's own look (the last of slots.B) at the tier of the canvas;
    # - the winter look (the last of slots.W) at that tier, unless the tree has a year of its own whose winter is `whole`
    #   (then the film never leaves the own look);
    # - demo3d only (the one tree that is not "own"): the other looks of its slots, which the film cuts through and the
    #   reader can spin through, always at the small tier.
    hero, winter = d['slots']['B'][-1], d['slots']['W'][-1]
    year = d['meta'].get('year')
    own_year = pid != CHIMERA_TREE and bool(year) and year.get('winter', {}).get('state') == 'whole'
    full_looks = {hero} if own_year else {hero, winter}
    small_looks = set(d['looks']) if pid == CHIMERA_TREE else set(full_looks)
    tiers = d['tiers']
    out = {'data': [base + 'tree_data.json', base + 'thumb.png', base + 'rules_trace.json'], 'full': [], 'small': [], 'glb': []}
    for name, looks in (('full', full_looks), ('small', small_looks)):
        if name not in tiers:
            sys.exit(f'{pid}: no {name} tier')
        refs = sorted({v['file'] for k in looks for v in d['looks'][k]['views']})
        out[name] = [f"{base}{tiers[name]['dir']}/{r}" for r in refs]
    glb = (d.get('exports') or {}).get('glb') or {}
    out['glb'] = sorted(g['file'] and base + g['file'] for g in glb.values() if g.get('file'))
    return out


def flora_files():
    idx = jload('flora/index.json')
    return ['flora/index.json'] + sorted({'flora/' + s['file'] for s in idx['sets']})


def bird_atlases():
    idx = jload('birds/index.json')
    return sorted('birds/' + b['film']['file'] for b in idx['birds'].values())


def runtime_set():
    """-> (ordered list of source paths, per-tree file groups). packs/index.json is listed; the site writes a filtered copy."""
    _, rows = offered_trees()
    paths = page_files() + AUDIO_FILES + BIRD_FILES + bird_atlases() + flora_files() + ['packs/index.json']
    groups = {}
    for p in rows:
        g = tree_files(p['id'])
        groups[p['id']] = g
        for k in ('data', 'full', 'small', 'glb'):
            paths += g[k]
    seen, out = set(), []
    for p in paths:
        if p in seen:
            continue
        seen.add(p)
        parts = p.split('/')
        if any(x in NEVER_DIRS for x in parts[:-1]) or p.endswith(NEVER_SUFFIX):
            sys.exit('refusing a development file in the runtime set: ' + p)
        if not os.path.isfile(os.path.join(ROOT, p)):
            sys.exit('missing source file: ' + p)
        out.append(p)
    return out, groups


def tracked_list():
    paths, _ = runtime_set()
    publish = ENGINE_FILES + engine_presets() + ROOT_DOCS + DOC_MEDIA
    allp = paths + [t for t in TOOL_FILES + publish if t not in paths]
    for t in TOOL_FILES + publish:
        if not os.path.isfile(os.path.join(ROOT, t)):
            print(f'warning: {t} does not exist yet', file=sys.stderr)
    return sorted(set(allp))


def gitignore_text():
    files = tracked_list()
    dirs = set()
    for p in files:
        parts = p.split('/')
        for i in range(1, len(parts)):
            dirs.add('/'.join(parts[:i]))
    lines = [
        '# Generated by `python3 tools/build_site.py --write-gitignore`: do not edit by hand.',
        '# Everything is ignored, then exactly the files the site is built from (and the build and publish files) are',
        '# let back in, so that `git add .` cannot stage anything that has not been audited. Add to the build, not here.',
        '*',
        '',
    ]
    lines += ['!/' + d + '/' for d in sorted(dirs)]
    lines += ['!/' + f for f in files]
    lines += [
        '',
        '# Last, so that nothing above can let these back in.',
        'dist/', 'exports/', '_work/', '_review/', '__pycache__/', '*.pyc', '.DS_Store',
        '',
    ]
    return '\n'.join(lines)


LICENSES_SHIPPED = set()


NOT_FOUND = '''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Not found · Make Like a Tree</title>
<meta name="robots" content="noindex">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>
html{background:#101112;color:#c2c4c2;-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:0 56px;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
.e{display:flex;align-items:center;gap:10px;font:650 11px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;letter-spacing:2px;text-transform:uppercase;color:#a7a8a6}
.e i{width:7px;height:7px;border-radius:50%;background:#ff5a52}
h1{margin:18px 0 12px;font-weight:750;font-size:clamp(40px,8vw,96px);line-height:.95;letter-spacing:-.065em;color:#eeeae4}
a{color:#eeeae4;text-underline-offset:5px}
a:hover{color:#5bd4ff}
a:focus-visible{outline:2px solid #5bd4ff;outline-offset:6px}
@media(max-width:640px){body{padding:0 18px}}
</style>
</head>
<body>
<p class="e"><i></i>404</p>
<h1>Nothing here.</h1>
<p><a href="/">Make Like a Tree</a></p>
</body>
</html>
'''


def notices():
    with open(os.path.join(ROOT, 'THIRD_PARTY.md'), encoding='utf-8') as f:
        md = f.read()
    rows = [r for r in (ln.strip() for ln in md.splitlines()) if r.startswith('|')]
    cells = [[c.strip().replace('`', '') for c in r.strip('|').split('|')] for r in rows]
    cells = [c for c in cells if not all(re.fullmatch(r'-+', x) for x in c)]
    head, body = cells[0], cells[1:]
    out = ['THIRD-PARTY NOTICES', '', 'Make Like a Tree (lookmom) includes the following third-party code.', '']
    for r in body:
        for h, v in zip(head, r):
            out.append(f'{h}: {v}')
        out.append('')
    for lic in sorted(glob.glob(os.path.join(ROOT, 'vendor', '*.LICENSE'))):
        if os.path.relpath(lic, ROOT) not in LICENSES_SHIPPED:
            continue
        out += ['-' * 72, os.path.basename(lic)[:-8] + ' licence text', '-' * 72, '']
        with open(lic, encoding='utf-8') as f:
            out.append(f.read().rstrip())
        out.append('')
    return '\n'.join(out)


def human(n):
    return f'{n / 1048576:.2f} MiB' if n >= 1048576 else f'{n / 1024:.1f} KiB'


def build(out, site_url):
    paths, groups = runtime_set()
    LICENSES_SHIPPED.update(p for p in paths if p.endswith('.LICENSE'))
    out = os.path.abspath(out)
    if out == ROOT or ROOT.startswith(out + os.sep) or out == os.path.abspath(os.sep):
        sys.exit('refusing to use ' + out + ' as the output folder')
    if os.path.isdir(out):
        shutil.rmtree(out)
    skipped = []
    written = {}

    def put(rel, data=None, src=None):
        dst = os.path.join(out, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if src is not None:
            shutil.copyfile(src, dst)
        else:
            with open(dst, 'wb') as f:
                f.write(data)
        written[rel] = os.path.getsize(dst)

    for rel in paths:
        src = os.path.join(ROOT, rel)
        size = os.path.getsize(src)
        if size > LIMIT:
            if rel in EXCLUDE_LARGE:
                skipped.append((rel, size, EXCLUDE_LARGE[rel]))
                continue
            sys.exit(f'{rel} is {size} bytes, over the 25 MiB limit and not on the exclude list')
        if rel == 'index.html':
            with open(src, encoding='utf-8') as f:
                html = f.read()
            if SITE_TOKEN not in html:
                sys.exit('index.html has no ' + SITE_TOKEN)
            put(rel, html.replace(SITE_TOKEN, site_url).encode('utf-8'))
        elif rel == 'packs/index.json':
            idx, rows = offered_trees()
            keep = {p['id'] for p in rows}
            site_idx = dict(idx)
            site_idx['packs'] = [p for p in idx['packs'] if p['id'] in keep]
            put(rel, (json.dumps(site_idx, indent=1, ensure_ascii=False) + '\n').encode('utf-8'))
        else:
            put(rel, src=src)
    for rel in [r for r in written if r.endswith(('.html', '.js', '.css', '.json'))]:
        with open(os.path.join(out, rel), 'rb') as f:
            if SITE_TOKEN.encode() in f.read():
                sys.exit(f'{rel} still holds {SITE_TOKEN}')
    put('THIRD-PARTY-NOTICES.txt', notices().encode('utf-8'))
    put('404.html', NOT_FOUND.encode('utf-8'))

    total = sum(written.values())
    if len(written) > FILE_LIMIT:
        sys.exit(f'{len(written)} files, over the limit of {FILE_LIMIT}')
    print(f'site: {out}')
    print(f'url:  {site_url}')
    print(f'files: {len(written)}   total: {total} bytes ({human(total)})')
    print('largest files:')
    for rel, n in sorted(written.items(), key=lambda kv: -kv[1])[:10]:
        print(f'  {n:>10}  {rel}')
    if skipped:
        print('excluded for size (over 25 MiB):')
        for rel, n, why in skipped:
            print(f'  {rel} ({n} bytes): {why}')
    print('per tree: picture data at each tier (tree_data + thumbnail + views), the GLB downloads (not fetched until clicked)')
    for pid, g in groups.items():
        sz = lambda ks: sum(written.get(p, 0) for k in ks for p in g[k])
        base = sz(['data'])
        print(f"  {pid:28} wide {human(base + sz(['full'])):>10}   narrow {human(base + sz(['small'])):>10}   glb {human(sz(['glb'])):>10}")
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default='dist')
    ap.add_argument('--site-url')
    ap.add_argument('--list', action='store_true')
    ap.add_argument('--write-gitignore', action='store_true')
    a = ap.parse_args()
    if a.list:
        files = tracked_list()
        for p in files:
            fp = os.path.join(ROOT, p)
            if os.path.isfile(fp) and os.path.getsize(fp) > TRACK_WARN:
                print(f'warning: {p} is over 50 MB', file=sys.stderr)
            print(p)
        return 0
    if a.write_gitignore:
        with open(os.path.join(ROOT, '.gitignore'), 'w', encoding='utf-8') as f:
            f.write(gitignore_text())
        return 0
    if not a.site_url:
        ap.error('--site-url is required')
    url = a.site_url.rstrip('/')
    if not re.fullmatch(r'https://[A-Za-z0-9.-]+(:\d+)?', url) and not re.fullmatch(r'http://(127\.0\.0\.1|localhost)(:\d+)?', url):
        ap.error('--site-url must be an https origin, for example https://example.org')
    return build(a.out, url)


if __name__ == '__main__':
    sys.exit(main())
