"""S6 桌宠补帧初稿的可编辑设计源：以真实图集帧与 RIFE 插帧结果说明「3 倍补帧、节奏不变」。

运行：python3 ux-06-pet-smooth-frames.py <24 帧目录（00.png…23.png，576×624 RGBA）> <输出 png>
上行为现有 8 帧（每帧 380ms），下行为同一时间窗内的 24 帧（每帧约 127ms），AI 补出的帧
以「补」字标记与虚线框区分，不只靠颜色。
"""
import sys

from PIL import Image, ImageDraw, ImageFont

SRC, OUT = sys.argv[1:3]
FONT = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 22)
SMALL = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 15)
BG, PANEL, INK, MUTED, ACCENT = (24, 24, 28), (36, 36, 42), (236, 236, 240), (160, 160, 170), (120, 180, 255)
frames = [Image.open(f"{SRC}/{n:02d}.png").convert("RGBA") for n in range(24)]
cw, ch = 96, 104
shown = 10  # 展示前 10 个 24 帧时刻（约 1.27s），对应原版前 4 帧
pad, left = 24, 200
width = left + shown * (cw + 6) + pad
height = 470
canvas = Image.new("RGB", (width, height), BG)
d = ImageDraw.Draw(canvas)
d.text((pad, 20), "S6 · 桌宠补帧 · v1 · 设计初稿 — 3 倍帧数，动作快慢不变（蓝霜缪斯 · 奔跑）", font=FONT, fill=INK)


def cell(img, x, y, dashed=False):
    d.rounded_rectangle((x, y, x + cw, y + ch), radius=8, fill=PANEL)
    canvas.paste(img.resize((cw, ch), Image.Resampling.LANCZOS), (x, y), img.resize((cw, ch), Image.Resampling.LANCZOS))
    if dashed:
        for i in range(x, x + cw, 8):
            d.line((i, y, min(i + 4, x + cw), y), fill=ACCENT, width=2)
            d.line((i, y + ch, min(i + 4, x + cw), y + ch), fill=ACCENT, width=2)


y1, y2 = 80, 250
d.text((pad, y1 + 20), "现在", font=FONT, fill=INK)
d.text((pad, y1 + 52), "8 帧 · 380ms/帧", font=SMALL, fill=MUTED)
d.text((pad, y2 + 20), "补帧后", font=FONT, fill=INK)
d.text((pad, y2 + 52), "24 帧 · ≈127ms/帧", font=SMALL, fill=MUTED)
for k in range(shown):
    x = left + k * (cw + 6)
    if k % 3 == 0:
        cell(frames[k], x, y1)
    cell(frames[k], x, y2, dashed=k % 3 != 0)
    d.text((x + 4, y2 + ch + 6), "原" if k % 3 == 0 else "补", font=SMALL, fill=INK if k % 3 == 0 else ACCENT)
    d.text((x + 4, y1 + ch + 6), f"{round(k * 380 / 3)}ms" if k % 3 == 0 else "", font=SMALL, fill=MUTED)
notes = [
    "· 补帧用 RIFE 插帧模型由相邻两帧计算，不重新生成，角色与服装不漂移；首尾帧之间也补，循环无缝。",
    "· 只有正在播放的那一行解码；补帧素材未就绪时先用现有 8 帧播放，不出现空白。",
    "· 空闲、坐下、睡眠仍静止（S4 v2）；减少动态效果时停在首帧，与现在相同。",
]
for i, t in enumerate(notes):
    d.text((pad, y2 + ch + 44 + i * 24), t, font=SMALL, fill=MUTED)
canvas.save(OUT)
print(OUT, canvas.size)
