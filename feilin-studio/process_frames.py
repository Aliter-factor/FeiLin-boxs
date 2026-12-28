# -*- coding: utf-8 -*-
"""Normalize generated Feilin animation frames.

Input : assets/frames/<anim>/NN.png  (1536x1536 transparent PNG from image model)
Output: assets/frames/<anim>/NN.png  (384x384 transparent, trimmed bbox, bottom-center anchored)
Also writes assets/frames/manifest.json with frame counts and suggested fps.
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent
FRAMES = ROOT / "assets" / "frames"
CANVAS = 384
MAX_SIDE = 348
ANCHOR_X = 192
ANCHOR_Y = 372
FPS = {"idle": 4, "run": 10, "beat": 8, "nap": 3, "cheer": 8, "look": 5}


def alpha_bbox(im: Image.Image):
    alpha = im.getchannel("A")
    # ignore very faint anti-aliasing noise
    mask = alpha.point(lambda v: 255 if v > 12 else 0)
    return mask.getbbox()


def process(anim: str, files):
    frames = []
    for f in files:
        im = Image.open(f).convert("RGBA")
        box = alpha_bbox(im)
        if not box:
            print("empty frame, skip", f.name)
            continue
        im = im.crop(box)
        w, h = im.size
        scale = MAX_SIDE / max(w, h)
        nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
        im = im.resize((nw, nh), Image.LANCZOS)
        canvas = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
        x = max(0, min(CANVAS - nw, ANCHOR_X - nw // 2))
        y = max(0, min(CANVAS - nh, ANCHOR_Y - nh))
        canvas.alpha_composite(im, (x, y))
        canvas.save(f, optimize=True)
        frames.append(f)
    print(f"{anim}: {len(frames)} frames, {sum(f.stat().st_size for f in frames) // 1024} KB")
    return len(frames)


def main():
    manifest = {}
    for anim in FPS:
        d = FRAMES / anim
        files = sorted(d.glob("*.png")) if d.exists() else []
        if not files:
            continue
        n = process(anim, files)
        manifest[anim] = {"frames": n, "fps": FPS[anim]}
    import json
    (FRAMES / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), "utf-8")
    print(json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    main()