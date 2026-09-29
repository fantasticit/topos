"""S4 第二稿桌宠原生帧动画初稿的可编辑设计源：以真实图集帧说明「空闲不动，任务与互动时才动」。

运行：python3 ux-04-pet-native-motion-v2.py <常规图集 webp> <输出 png>
每一行是一种稳定状态或互动：静止的状态只画首帧并标注「静止」，播放的状态画前四帧并标注
行号与单帧时长。
"""
import sys

from PIL import Image, ImageDraw, ImageFont

ATLAS, OUT = sys.argv[1:3]
CELL = (192, 208)
FONT = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 22)
SMALL = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 16)
BG, PANEL, INK, MUTED, ON, OFF = (24, 24, 28), (36, 36, 42), (236, 236, 240), (160, 160, 170), (96, 200, 140), (150, 150, 160)

# (标签, 图集行, 是否播放, 说明)
ROWS = [
    ("空闲", 0, False, "停在待机首帧，不循环"),
    ("任务完成后坐下 / 睡眠", 0, False, "停在待机首帧，不循环"),
    ("任务运行中（含排队）", 7, True, "第 7 行循环 · 380ms/帧"),
    ("等待你的输入", 6, True, "第 6 行循环 · 460ms/帧"),
    ("出错", 5, True, "第 5 行循环 · 400ms/帧"),
    ("指针悬停", 8, True, "第 8 行循环 · 480ms/帧，移开后回到静止"),
    ("触摸（挥手 / 跳跃 / 奔跑等）", 3, True, "对应行播完一遍 · 380ms/帧，播完回到静止"),
]
atlas = Image.open(ATLAS).convert("RGBA")
scale = 0.6
cw, ch = int(CELL[0] * scale), int(CELL[1] * scale)
left, pad, frames = 360, 24, 4
width = left + frames * cw + pad * 2
height = 90 + len(ROWS) * (ch + 16) + 60
canvas = Image.new("RGB", (width, height), BG)
draw = ImageDraw.Draw(canvas)
draw.text((pad, 24), "S4 · 桌宠原生帧动画 · v2 · 设计初稿 — 空闲不动，任务与互动时才动", font=FONT, fill=INK)

y = 80
for label, row, plays, note in ROWS:
    draw.rounded_rectangle((pad, y, width - pad, y + ch + 8), radius=10, fill=PANEL)
    draw.text((pad + 16, y + 16), label, font=FONT, fill=INK)
    mark = "● 播放" if plays else "○ 静止"
    draw.text((pad + 16, y + 52), mark, font=SMALL, fill=ON if plays else OFF)
    draw.text((pad + 16, y + 78), note, font=SMALL, fill=MUTED)
    for i in range(frames if plays else 1):
        cell = atlas.crop((i * CELL[0], row * CELL[1], (i + 1) * CELL[0], (row + 1) * CELL[1]))
        cell = cell.resize((cw, ch), Image.Resampling.LANCZOS)
        canvas.paste(cell, (left + i * cw, y + 4), cell)
    y += ch + 16

draw.text((pad, y + 12), "减少动态效果：所有状态都停在当前动作首帧（与 v1 相同）。任务光效与主题光效不受本次修订影响。", font=SMALL, fill=MUTED)
canvas.save(OUT)
print(OUT, canvas.size)
