# -*- coding: utf-8 -*-
"""根据菲林 App 图标生成 Android 各密度 launcher 图标、自适应前景与启动图。"""
from PIL import Image, ImageDraw
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")
SRC = Image.open(os.path.join(ROOT, "feilin-studio", "assets", "img", "feilin-app-icon.png")).convert("RGBA")

DENS = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
BG = (18, 15, 23, 255)

# 1) legacy ic_launcher (rounded square source) 48dp
for d, k in DENS.items():
    size = int(round(48 * k))
    img = SRC.resize((size, size), Image.LANCZOS)
    img.save(os.path.join(RES, f"mipmap-{d}", "ic_launcher.png"))

    # 2) round icon: dark circle + icon inside
    r = size
    bg = Image.new("RGBA", (r, r), (0, 0, 0, 0))
    dr = ImageDraw.Draw(bg)
    dr.ellipse([0, 0, r - 1, r - 1], fill=BG)
    inner = int(size * 0.84)
    icon = SRC.resize((inner, inner), Image.LANCZOS)
    off = (r - inner) // 2
    bg.alpha_composite(icon, (off, off))
    mask = Image.new("L", (r, r), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, r - 1, r - 1], fill=255)
    out = Image.new("RGBA", (r, r), (0, 0, 0, 0))
    out.paste(bg, (0, 0), mask)
    out.save(os.path.join(RES, f"mipmap-{d}", "ic_launcher_round.png"))

    # 3) adaptive foreground: 108dp canvas, icon ~60% centered (safe zone)
    canvas = int(round(108 * k))
    fg = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    isz = int(round(canvas * 0.60))
    icon = SRC.resize((isz, isz), Image.LANCZOS)
    off = (canvas - isz) // 2
    fg.alpha_composite(icon, (off, off))
    fg.save(os.path.join(RES, f"mipmap-{d}", "ic_launcher_foreground.png"))

# adaptive background color
with open(os.path.join(RES, "values", "ic_launcher_background.xml"), "w", encoding="utf-8") as f:
    f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#120F17</color>\n</resources>\n')

# 4) splash: keep original dimensions, dark bg + centered icon
splash_dirs = [d for d in os.listdir(RES) if d.startswith("drawable") and "-" in d]
splash_dirs.append("drawable")
for d in splash_dirs:
    p = os.path.join(RES, d, "splash.png")
    if not os.path.exists(p):
        continue
    w, h = Image.open(p).size
    canvas = Image.new("RGBA", (w, h), BG)
    isz = int(min(w, h) * 0.32)
    icon = SRC.resize((isz, isz), Image.LANCZOS)
    canvas.alpha_composite(icon, ((w - isz) // 2, (h - isz) // 2))
    canvas.convert("RGB").save(p)

print("done")