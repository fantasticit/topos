"""生成事前设计的四个静帧。需要 Pillow 和支持中文的字体。"""

from math import exp, hypot
from pathlib import Path
from random import Random
import sys

from PIL import Image, ImageDraw, ImageFont

font_path = sys.argv[1]
short = "--short" in sys.argv


def font(size):
    return ImageFont.truetype(font_path, size)


def draw_panel(dark, narrow, time):
    width, height = (430, 380) if narrow else (620, 280 if short else 380)
    panel = Image.new("RGB", (width, height), "#19191b" if dark else "#f9f9fa")
    draw = ImageDraw.Draw(panel)
    fore = (232, 233, 237) if dark else (38, 39, 46)
    sidebar = 45 if narrow else 91
    draw.rectangle((0, 0, sidebar, height), fill="#232326" if dark else "#ededf0")
    draw.text((16, 47), "+" if narrow else "＋ 新建任务", font=font(12), fill=fore)
    draw.line((sidebar + 1, 35, width, 35), fill="#262629" if dark else "#e4e4e8")
    left, right = sidebar + 30, width - 30
    draw.text((left, 96), "今天想推进什么？", font=font(25), fill=fore)
    draw.text((left, 137), "象外会结合当前工作区、文件与能力，持续完成这项工作", font=font(11), fill=fore)
    draw.rounded_rectangle((left, 169, right, 244), radius=15, fill="#242427" if dark else "#ffffff", outline="#353538" if dark else "#d8d8dd")
    draw.text((left + 12, 181), "输入任务描述", font=font(11), fill=fore)
    draw.text((left + 12, 217), "＋", font=font(14), fill=fore)
    draw.text((right - 61, 219), "模型   ↑", font=font(11), fill=fore)
    draw.text((left + 12, 253), "工作区    完全访问", font=font(11), fill=fore)
    if time is None:
        return panel

    pointer = (width - 132, 130 if short else 301)
    background = panel.getpixel(pointer)
    rng = Random(37)
    for y in range(44, height - 4, 6):
        for x in range(sidebar + 4, width - 4, 5):
            glyph = rng.choice("abcdefghijklmnopqrstuvwxyz0123456789")
            density = rng.uniform(0.25, 1.0)
            if short and ((left - 6 <= x <= left + 272 and 88 <= y <= 156) or (left - 6 <= x <= right + 6 and 163 <= y <= 250)):
                continue
            if not short and left - 7 <= x <= right + 7 and 88 <= y <= 273:
                continue
            radius = 9 + time * 166
            distance = hypot(x - pointer[0], y - pointer[1])
            ring = exp(-((distance - radius) / (13 + time * 24)) ** 2)
            inner = 0.44 * exp(-((distance - radius * 0.74) / 22) ** 2)
            opacity = max(ring, inner) * density * 0.29 * (1 - time) ** 1.1
            fill = tuple(round(a + (b - a) * opacity) for a, b in zip(background, fore))
            draw.text((x, y), glyph, font=font(5), fill=fill)
    x, y = pointer
    draw.polygon([(x, y), (x + 2, y + 12), (x + 5, y + 8), (x + 10, y + 6)], fill=fore)
    return panel


sheet = Image.new("RGB", (1320, 916), "#e5e5e8")
labels = ImageDraw.Draw(sheet)
for index, (label, dark, narrow, time) in enumerate([
    ("R1 · 划过空白区 / 暗色", True, False, 0.04),
    ("R2 · 字符环向外扩散 / 暗色", True, False, 0.38),
    ("R3 · 波纹消退 / 亮色", False, False, 0.73),
    ("R4 · 减少动态效果 / 430 px 窄窗", False, True, None),
]):
    x, y = 28 + index % 2 * 644, 39 + index // 2 * 442
    labels.text((x, y - 26), label, font=font(15), fill="#292a31")
    sheet.paste(draw_panel(dark, narrow, time), (x, y))
sheet.save(Path(__file__).with_name("ripple-v2-short.png" if short else "ripple-v1.png"), optimize=True)
