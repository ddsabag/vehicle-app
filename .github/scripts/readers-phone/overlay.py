# What TalkBack shows of its speech at the foot of the screen («Display speech output»), read back as text, and where its green frame stands.
# python3 overlay.py [--keep <file.png>] <png> [<png> ...]  -> one line of JSON for each picture; --keep: the spoken lines themselves, one under the other, for the eye
import sys, subprocess, tempfile, os, json, re
import numpy as np
from PIL import Image
def box(a, red=False):                                  # grey, or red for what it says on its own while something else was being said
    H, W, _ = a.shape; y0 = int(H * .55); b = a[y0:].astype(int); mx = b.max(2); mn = b.min(2)
    grey = (b[:, :, 0] > 150) & (b[:, :, 1] < 60) & (b[:, :, 2] < 60) if red else (mx - mn < 34) & (mx > 40) & (mx < 122); rows = grey.sum(1) > W * .035; best = (0, 0, 0); start = None
    gap = 0                                             # the longest run of rows with grey in them; a line of white words in it is no break
    for i, r in enumerate(list(rows) + [False] * 40):
        if r:
            if start is None: start = i
            last = i; gap = 0
        elif start is not None:
            gap += 1
            if gap > 26:
                if last - start > best[0]: best = (last - start, start, last)
                start = None
    if best[0] < 40: return None
    r0, r1 = best[1], best[2]; g = grey[r0:r1 + 1]; cols = np.where(g.sum(0) > (r1 - r0) * .30)[0]
    if len(cols) < 40: return None
    c0, c1 = cols.min(), cols.max(); fill = g[:, c0:c1 + 1].mean()
    return (int(c0), int(y0 + r0), int(c1 + 1), int(y0 + r1 + 1)) if fill > .45 else None
def frame(a):                                           # the frame round what TalkBack stands on: its green is (107, 200, 64)
    m = np.abs(a.astype(int) - np.array([107, 200, 64])).max(2) < 16; ys, xs = np.where(m.sum(1) > 36)[0], np.where(m.sum(0) > 30)[0]
    return [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())] if len(ys) and len(xs) else None
letters = lambda t: len(re.findall(r"[א-תA-Za-z]", t))
def read(im, b):
    c = np.asarray(im.crop(b)).astype(int); white = c.min(2); v = np.clip((white - 120) / (250 - 120), 0, 1); out = Image.fromarray((255 - v * 255).astype("uint8")); one = out.height < 120; out = out.resize((out.width * 2, out.height * 2), Image.LANCZOS)
    pad = Image.new("L", (out.width + 60, out.height + 60), 255); pad.paste(out, (30, 30)); f = tempfile.mktemp(suffix=".png"); pad.save(f); texts = []
    for lang, psm in [("heb+eng", "6")] + ([("heb", "7"), ("eng", "7"), ("heb", "8")] if one else []):
        t = " ".join(subprocess.run(["tesseract", f, "-", "-l", lang, "--psm", psm], capture_output=True, text=True).stdout.split())
        if t and t not in texts: texts.append(t)
        if psm == "6" and letters(t) >= 5: break         # a short word is read again, in each language alone
    os.unlink(f); return sorted(texts, key=lambda t: -letters(t))
args = sys.argv[1:]; keep = None
if args and args[0] == "--keep": keep = args[1]; args = args[2:]
crops = []
for p in args:
    im = Image.open(p).convert("RGB"); a = np.asarray(im); b = box(a, True) or box(a); print(json.dumps({"said": read(im, b) if b else [], "frame": frame(a)}, ensure_ascii=False))
    if b and keep: crops.append(im.crop(b))
if crops:
    out = Image.new("RGB", (max(c.width for c in crops), sum(c.height + 4 for c in crops)), (255, 0, 0)); y = 0
    for c in crops: out.paste(c, (0, y)); y += c.height + 4
    out.resize((out.width // 2, out.height // 2)).save(keep)
