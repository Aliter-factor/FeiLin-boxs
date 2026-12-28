# -*- coding: utf-8 -*-
"""Build a contact sheet of the generated Feilin live2d-style frame sets."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
FRAMES = ROOT / "assets" / "frames"
OUT = ROOT / "screenshots" / "12-feilin-live2d-frames.png"
ORDER = [("idle", "待机 idle"), ("run", "慢跑 run"), ("beat", "打拍子 beat"), ("nap", "打瞌睡 nap"), ("cheer", "欢呼 cheer"), ("look", "张望 look")]
CELL = 152
GAP = 12
LABEL_W = 160
COLS = 8
BG = (23, 17, 31)
FG = (247, 236, 215)
DIM = (170, 155, 185)

W = LABEL_W + COLS * CELL + (COLS + 1) * GAP
H = 110 + len(ORDER) * (CELL + GAP) + 40
sheet = Image.new("RGB", (W, H), BG)
draw = ImageDraw.Draw(sheet)
try:
    font_t = ImageFont.truetype(r"C:\Windows\Fonts\msyhbd.ttc", 34)
    font_l = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 18)
    font_s = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 14)
except Exception:
    font_t = font_l = font_s = ImageFont.load_default()

draw.text((GAP + 4, 22), "菲林 · 逐帧动画素材（6 组 · 52 帧）", font=font_t, fill=FG)
draw.text((GAP + 6, 68), "52 帧全部由生图模型逐张生成（透明底），运行时在播放器进度条上按帧序列播放", font=font_s, fill=DIM)

for r, (anim, label) in enumerate(ORDER):
    y = 110 + r * (CELL + GAP)
    draw.text((GAP, y + CELL // 2 - 22), label, font=font_l, fill=FG)
    files = sorted((FRAMES / anim).glob("*.png"))
    draw.text((GAP, y + CELL // 2 + 6), f"{len(files)} 帧", font=font_s, fill=DIM)
    for c in range(COLS):
        x = LABEL_W + GAP + c * (CELL + GAP)
        draw.rounded_rectangle([x, y, x + CELL, y + CELL], radius=16, fill=(35, 27, 46), outline=(58, 46, 74))
        if c < len(files):
            im = Image.open(files[c]).convert("RGBA").resize((CELL - 16, CELL - 16), Image.LANCZOS)
            sheet.paste(im, (x + 8, y + 8), im)

OUT.parent.mkdir(exist_ok=True)
sheet.save(OUT, optimize=True)
print("saved", OUT, sheet.size)