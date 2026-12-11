#!/usr/bin/env bash
# Audits the built site before it is published and fails, naming each offending file and string, when it finds:
# - an absolute home path (/home/<name>/, /Users/<name>/, /root/, C:\Users\) in any file;
# - the builder's home or working directory, or its user name as a path segment (`/name/`, `\name\`) or before an `@`.
#   The bare name is not searched: on the GitHub runner it is `runner`;
# - any of the names in the environment variable AUDIT_NAMES (comma-separated; names or host names, matched as fixed
#   strings without regard to case in any file, binary files included; the check is skipped when the variable is empty
#   or unset, and a hit is reported by its position in the list, never by the name itself);
# - an e-mail address other than lookmom@lookmom.art;
# - a service host or signed URL: googleapis, X-Amz-, token=, key=;
# - a string shaped like a secret: sk-..., ghp_..., gho_..., github_pat_..., AKIA..., "Bearer ";
# - metadata embedded in an image or a sound: EXIF, XMP, IPTC, PNG text and time chunks, JPEG comments, ID3, APE,
#   Lyrics3 and Vorbis/FLAC comments, RIFF INFO and other text chunks (checked by reading the containers, with Python's
#   standard library; where ffprobe is on the PATH or named in FFPROBE, its tags are listed as well);
# - a file that nothing in the site refers to (by name);
# - a .md file, a test/ directory;
# - a file over 25 MiB, or more than 20,000 files (Cloudflare Pages' file limits);
# - a missing THIRD-PARTY-NOTICES.txt.
# Usage: .github/audit-site.sh [site directory, default dist]. Runs with GNU (Linux) and BSD (macOS) tools.
#        .github/audit-site.sh --tree DIR   audits the files of any directory (the repository's own files): the checks
#        above except the ones that only make sense for a built site (the unreferenced-file, .md, test/, size, count and
#        notices checks), and token= and key= count only as URL query parameters (after ? or &).
set -euo pipefail
export LC_ALL=C

tree=0
if [ "${1:-}" = "--tree" ]; then tree=1; shift; fi
site=${1:-dist}
site=${site%/}
[ -d "$site" ] || { echo "audit: $site is not a directory" >&2; exit 2; }
fail=0
report() { printf 'audit: %s\n' "$*" >&2; fail=1; }

# Reports every match of a grep pattern in any file under the site as file and line number (byte offset in a binary
# file), never the matched text: the report may end up in a public log.
where() {
  if grep -qI '' "$1"; then echo "line $(( $(head -c "$2" "$1" | wc -l) + 1 ))"; else echo "byte $2"; fi
}
scan() {
  local label=$1 out rc=0 f off m
  shift
  out=$(grep -rabo "$@" "$site") || rc=$?
  [ "$rc" -le 1 ] || { echo "audit: grep failed while looking for $label" >&2; exit 2; }
  [ -n "$out" ] || return 0
  while IFS=: read -r f off m; do report "$label in $f at $(where "$f" "$off")"; done <<<"$out"
}

seg='[^/\\[:space:][:cntrl:]"'\''`<>]+'
sep='[/\\]'
scan 'home path' -E "/(home|Users)/$seg/|/root/|[A-Za-z]:$sep+Users$sep"

for dir in "$HOME" "${GITHUB_WORKSPACE:-}" "$PWD" "$(pwd -P)"; do
  dir=${dir%/}
  if [ "${#dir}" -ge 3 ]; then scan 'builder directory' -F -e "$dir/"; fi
done
user=$(id -un)
if [ "${#user}" -ge 3 ]; then
  name=${user//./\\.}
  scan 'builder user name' -i -E "$sep$name$sep|$name@"
fi

# Names that must not appear anywhere, supplied at run time.
if [ -n "${AUDIT_NAMES:-}" ]; then
  n=0
  IFS=, read -r -a names <<<"$AUDIT_NAMES"
  for nm in "${names[@]}"; do
    nm=${nm#"${nm%%[![:space:]]*}"}; nm=${nm%"${nm##*[![:space:]]}"}
    [ -n "$nm" ] || continue
    n=$((n + 1))
    rc=0; out=$(grep -rabil -F -e "$nm" "$site") || rc=$?
    [ "$rc" -le 1 ] || { echo "audit: grep failed while looking for AUDIT_NAMES" >&2; exit 2; }
    while IFS= read -r f; do [ -n "$f" ] && report "name number $n of AUDIT_NAMES found in $f"; done <<<"$out"
  done
fi

# E-mail addresses: only lookmom@lookmom.art is allowed.
email_re='[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}'
while IFS=: read -r f ln m; do
  [ "$m" = "lookmom@lookmom.art" ] || report "e-mail address in $f at line $ln"
done < <(grep -rIonE "$email_re" "$site" || true)
# files grep takes for binary (sounds, pictures, GLB): only runs of 10 or more printable characters are read
while IFS= read -r f; do
  [ -n "$f" ] || continue
  other=$(tr -c '[:print:]' '\n' < "$f" | grep -E '.{10,}' | grep -oE "$email_re" | grep -vxF "lookmom@lookmom.art" || true)
  [ -z "$other" ] || report "e-mail address in $f (binary file)"
done < <(grep -rLI '' "$site" || true)

if [ "$tree" -eq 0 ]; then
  scan 'service host or signed URL' -E 'googleapis|X-Amz-|token=|key='
else
  # a source tree holds ordinary code such as sorted(key=...): the query parameters only count after ? or &
  scan 'service host or signed URL' -E 'googleapis|X-Amz-|[?&](token|key)='
fi
scan 'secret-shaped string' -E 'sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|AKIA[0-9A-Z]{16}|Bearer '

# Embedded metadata in every image and sound, read from the containers themselves.
python3 - "$site" <<'PY' || fail=1
import json, os, struct, subprocess, sys

site = sys.argv[1]
bad = 0

def flag(path, what):
    global bad
    bad = 1
    print(f'audit: metadata in {path}: {what}', file=sys.stderr)

def png(b):
    if b[:8] != b'\x89PNG\r\n\x1a\n':
        return ['not a PNG']
    out, i = [], 8
    while i + 8 <= len(b):
        n, t = struct.unpack('>I4s', b[i:i + 8])
        t = t.decode('latin1')
        if t in ('tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'iCCP'):
            out.append('chunk ' + t)
        elif t not in ('IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'pHYs', 'bKGD', 'acTL', 'fcTL', 'fdAT', 'cICP', 'mDCV', 'cLLI') and t[0].islower():
            out.append('private chunk ' + t)
        i += 12 + n
    return out

def webp(b):
    if b[:4] != b'RIFF' or b[8:12] != b'WEBP':
        return ['not a WebP']
    out, i = [], 12
    while i + 8 <= len(b):
        t = b[i:i + 4].decode('latin1'); n = struct.unpack('<I', b[i + 4:i + 8])[0]
        if t in ('EXIF', 'XMP ', 'XMP\0', 'ICCP') and t != 'ICCP':
            out.append('chunk ' + t.strip())
        elif t not in ('VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP'):
            out.append('chunk ' + repr(t))
        i += 8 + n + (n & 1)
    return out

def jpeg(b):
    if b[:2] != b'\xff\xd8':
        return ['not a JPEG']
    out, i = [], 2
    while i + 4 <= len(b) and b[i] == 0xFF:
        m = b[i + 1]
        if m == 0xDA or m == 0xD9:
            break
        n = struct.unpack('>H', b[i + 2:i + 4])[0]
        seg = b[i + 4:i + 2 + n]
        if m == 0xFE:
            out.append('COM comment')
        elif m == 0xE1:
            out.append('APP1 ' + ('Exif' if seg[:4] == b'Exif' else 'XMP' if b'xap' in seg[:40] else 'data'))
        elif m == 0xED:
            out.append('APP13 IPTC/Photoshop')
        elif 0xE0 <= m <= 0xEF and m not in (0xE0, 0xE2, 0xEE):
            out.append(f'APP{m - 0xE0}')
        elif m == 0xE0 and seg[:5] != b'JFIF\0':
            out.append('APP0 ' + repr(seg[:5]))
        i += 2 + n
    return out

def mp3(b):
    out = []
    if b[:3] == b'ID3':
        out.append('ID3v2 header')
    if len(b) >= 128 and b[-128:-125] == b'TAG':
        out.append('ID3v1 tag')
    if b[-32:-24] == b'APETAGEX' or b'APETAGEX' in b[-4096:]:
        out.append('APE tag')
    if b'LYRICSBEGIN' in b[-4096:]:
        out.append('Lyrics3 tag')
    if b[:3] != b'ID3' and not (b[0:1] == b'\xff' and b[1] & 0xE0 == 0xE0):
        out.append('does not start with an MP3 frame')
    return out

def riff(b):
    out = []
    if b[:4] != b'RIFF':
        return ['not RIFF']
    i = 12
    while i + 8 <= len(b):
        t = b[i:i + 4]; n = struct.unpack('<I', b[i + 4:i + 8])[0]
        if t in (b'LIST', b'bext', b'iXML', b'id3 ', b'ID3 ', b'_PMX', b'cart'):
            out.append('chunk ' + t.decode('latin1').strip())
        i += 8 + n + (n & 1)
    return out

def ogg_flac(b, p):
    out = []
    if b[:4] == b'fLaC':
        i = 4
        while i + 4 <= len(b):
            h = b[i]; n = int.from_bytes(b[i + 1:i + 4], 'big')
            if h & 0x7F in (4, 6, 5, 2):
                out.append('FLAC block %d' % (h & 0x7F))
            i += 4 + n
            if h & 0x80:
                break
    elif b[:4] == b'OggS' and (b'\x03vorbis' in b[:4096] or b'OpusTags' in b[:4096]):
        out.append('Vorbis/Opus comment header')
    return out

def mp4(b):
    out = []
    for tag in (b'\xa9nam', b'\xa9ART', b'\xa9too', b'\xa9cmt', b'\xa9day', b'meta', b'udta', b'XMP_'):
        if tag in b[:1 << 16] or tag in b[-(1 << 16):]:
            out.append('atom ' + repr(tag))
    return out

# A GLB: the JSON chunk may hold no extras and no uri, an asset with only version and generator, and the engine's own
# generator; each image held in the binary chunk is read with the reader for its format.
def glb(b):
    out = []
    if len(b) < 20 or b[:4] != b'glTF':
        return ['not a GLB']
    if struct.unpack('<I', b[4:8])[0] != 2:
        out.append('glTF version is not 2')
    doc, binc, i = None, b'', 12
    while i + 8 <= len(b):
        n, t = struct.unpack('<I4s', b[i:i + 8])
        body = b[i + 8:i + 8 + n]
        if t == b'JSON' and doc is None:
            try:
                doc = json.loads(body.decode('utf-8'))
            except ValueError:
                return out + ['JSON chunk does not parse']
        elif t == b'BIN\0' and not binc:
            binc = body
        i += 8 + n + (-n % 4)
    if not isinstance(doc, dict):
        return out + ['no JSON chunk']
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if k in ('extras', 'uri'):
                    out.append(k + ' in the JSON')
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(doc)
    asset = doc.get('asset')
    if not isinstance(asset, dict):
        out.append('no asset')
    else:
        if any(k not in ('version', 'generator') for k in asset):
            out.append('asset has a key other than version and generator')
        if asset.get('generator') != 'ltree.glb':
            out.append('generator is not ltree.glb')
    views = doc.get('bufferViews', [])
    for k, im in enumerate(doc.get('images', [])):
        if not isinstance(im, dict) or 'bufferView' not in im:
            continue
        try:
            v = views[im['bufferView']]
            off = v.get('byteOffset', 0)
            img = binc[off:off + v['byteLength']]
        except (IndexError, KeyError, TypeError, AttributeError):
            out.append('image %d: buffer view cannot be read' % k)
            continue
        r = png if img[:8] == b'\x89PNG\r\n\x1a\n' else webp if img[:4] == b'RIFF' else jpeg if img[:2] == b'\xff\xd8' else None
        if r is None:
            out.append('image %d: not a PNG, WebP or JPEG' % k)
        else:
            out += ['image %d: %s' % (k, w) for w in r(img)]
    return out

readers = {'.png': png, '.webp': webp, '.jpg': jpeg, '.jpeg': jpeg, '.glb': glb, '.mp3': mp3, '.wav': riff, '.flac': ogg_flac, '.ogg': ogg_flac, '.opus': ogg_flac}
def find(tool, env):
    if os.environ.get(env):
        return os.environ[env]
    for d in os.environ.get('PATH', '').split(os.pathsep):
        if d and os.access(os.path.join(d, tool), os.X_OK):
            return os.path.join(d, tool)
    return ''
ffprobe, ffmpeg = find('ffprobe', 'FFPROBE'), find('ffmpeg', 'FFMPEG')
media = ('.png', '.webp', '.jpg', '.jpeg', '.gif', '.bmp', '.tif', '.tiff', '.avif', '.heic', '.svg', '.ico', '.glb', '.mp3', '.wav', '.flac', '.ogg', '.opus', '.m4a', '.aac', '.mp4', '.webm', '.mov')
n = 0
for root, _, files in os.walk(site):
    for name in files:
        ext = os.path.splitext(name)[1].lower()
        if ext not in media:
            continue
        p = os.path.join(root, name); n += 1
        with open(p, 'rb') as f:
            b = f.read()
        if ext in readers:
            for w in readers[ext](b, p) if ext in ('.flac', '.ogg', '.opus') else readers[ext](b):
                flag(p, w)
        elif ext in ('.m4a', '.aac', '.mp4', '.mov', '.webm'):
            for w in mp4(b):
                flag(p, w)
        elif ext == '.svg':
            if b'<metadata' in b or b'<!--' in b or b'inkscape:' in b or b'sodipodi:' in b:
                flag(p, 'SVG metadata, comment or editor attributes')
        else:
            flag(p, f'{ext} file: no reader for this format')
        if (ffprobe or ffmpeg) and ext in ('.mp3', '.wav', '.flac', '.ogg', '.opus', '.m4a', '.aac', '.mp4', '.webm', '.mov'):
            if ffprobe:
                r = subprocess.run([ffprobe, '-v', 'error', '-show_entries', 'format_tags:stream_tags', '-of', 'default=nw=1', p], capture_output=True, text=True)
                tags = [ln[4:].replace('=', ':', 1) for ln in r.stdout.splitlines() if ln.startswith('TAG:')]
            else:
                # the tags of the input, as ffmpeg lists them under "Metadata:" before the first "Duration:" line
                r = subprocess.run([ffmpeg, '-hide_banner', '-i', p], capture_output=True, text=True)
                tags, on = [], False
                for ln in r.stderr.splitlines():
                    if ln.strip().startswith('Duration:'):
                        break
                    if ln.strip() == 'Metadata:':
                        on = True
                    elif on and ':' in ln:
                        tags.append(ln.strip())
            # every MP4 has a file-type box, and its brands are listed among the tags: they are not tags
            tags = [t for t in tags if t.split(':', 1)[0].strip() not in ('major_brand', 'minor_version', 'compatible_brands')]
            if tags:
                flag(p, f'ffmpeg lists {len(tags)} metadata tag(s)')
print(f'audit: read the containers of {n} image and sound files')
sys.exit(bad)
PY

if [ "$tree" -eq 0 ]; then
# Every file must be named by something else in the site: its file name (or, for a name the page builds, the part of
# it before the last underscore) has to appear in a page, script, stylesheet, data file or the notices.
python3 - "$site" <<'PY' || fail=1
import os, sys
site = sys.argv[1]
files, blob = [], []
for root, _, names in os.walk(site):
    for n in names:
        p = os.path.join(root, n)
        files.append((os.path.relpath(p, site), n, p))
        if n.endswith(('.html', '.js', '.css', '.json', '.txt')):
            with open(p, 'rb') as f:
                blob.append(f.read())
blob = b'\n'.join(blob)
free = {'index.html', '404.html', 'THIRD-PARTY-NOTICES.txt'}
bad = 0
for rel, n, p in files:
    if rel in free:
        continue
    stem = n.rsplit('_', 1)[0] + '_' if '_' in n and len(n.rsplit('_', 1)[0]) >= 8 else None
    if n.encode() in blob or (stem and stem.encode() in blob):
        continue
    print(f'audit: file no page, script or data file refers to: {rel}', file=sys.stderr)
    bad = 1
sys.exit(bad)
PY

while IFS= read -r f; do report "development note: $f"; done < <(find "$site" -type f -iname '*.md')
while IFS= read -r d; do report "test directory: $d"; done < <(find "$site" -type d \( -name test -o -name tests \))
while IFS= read -r f; do report "file over 25 MiB: $f ($(wc -c < "$f" | tr -d ' ') bytes)"; done \
  < <(find "$site" -type f -size +26214400c)
count=$(find "$site" -type f | wc -l | tr -d ' ')
[ "$count" -le 20000 ] || report "$count files, over Cloudflare Pages' limit of 20000"
[ -f "$site/THIRD-PARTY-NOTICES.txt" ] || report "THIRD-PARTY-NOTICES.txt missing"
else
  count=$(find "$site" -type f | wc -l | tr -d ' ')
fi

[ "$fail" -eq 0 ] || exit 1
echo "audit: $site passed ($count files)"
