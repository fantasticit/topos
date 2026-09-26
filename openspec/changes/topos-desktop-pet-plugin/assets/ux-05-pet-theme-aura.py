"""S5 桌宠主题光效初稿的可编辑设计源：由光效图层与高清图集的待机首帧合成初稿图。

运行：python3 ux-05-pet-theme-aura.py <光效图层目录> <高清图集目录> <输出 png>
光效图层目录内为 <id>-halo.webp / <id>-particles.webp；高清图集目录内为 <id>.webp。
运动参数与规范一致：光晕 2.4s 呼吸（不透明度 0.7→1→0.7，缩放 0.97→1.03→0.97），
粒子 6s 上浮（纵向 +4%→-4%，两端淡入淡出，两份错开半周期叠放）。
"""
import sys

from PIL import Image, ImageDraw, ImageFont

AURA, HD, OUT = sys.argv[1:4]
PETS = [
    ("azure-muse", "蓝霜缪斯"),
    ("crimson-reverie", "绯梦姬"),
    ("rose-maid", "蔷薇女仆"),
    ("neon-rose", "霓虹玫影"),
    ("blush-lady", "粉绫小姐"),
    ("astral-weaver", "星河织梦"),
]
CELL = (288, 312)  # 单元格按 1.5 倍展示（逻辑 192×208）
DARK, LIGHT, INK_DARK, INK_LIGHT = (28, 26, 32), (244, 241, 245), (236, 232, 240), (40, 36, 44)
FONT = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 18)
SMALL = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 14)


def layer(pet: str, kind: str) -> Image.Image:
    return Image.open(f"{AURA}/{pet}-{kind}.webp").convert("RGBA").resize(CELL, Image.Resampling.LANCZOS)


def sprite(pet: str) -> Image.Image:
    atlas = Image.open(f"{HD}/{pet}.webp").convert("RGBA")
    return atlas.crop((0, 0, 576, 624)).resize(CELL, Image.Resampling.LANCZOS)


def faded(image: Image.Image, opacity: float) -> Image.Image:
    alpha = image.getchannel("A").point(lambda v: int(v * opacity))
    out = image.copy()
    out.putalpha(alpha)
    return out


def scaled(image: Image.Image, factor: float) -> Image.Image:
    w, h = image.size
    big = image.resize((round(w * factor), round(h * factor)), Image.Resampling.LANCZOS)
    out = Image.new("RGBA", image.size)
    out.alpha_composite(big, ((w - big.width) // 2, (h - big.height) // 2)) if factor >= 1 else out.alpha_composite(
        big, ((w - big.width) // 2, (h - big.height) // 2)
    )
    return out if factor < 1 else big.crop(((big.width - w) // 2, (big.height - h) // 2, (big.width + w) // 2, (big.height + h) // 2))


def shifted(image: Image.Image, dy: int) -> Image.Image:
    out = Image.new("RGBA", image.size)
    out.alpha_composite(image, (0, dy)) if dy >= 0 else out.alpha_composite(image.crop((0, -dy, image.width, image.height)), (0, 0))
    return out


def cell(pet: str, bg, *, halo=1.0, halo_scale=1.0, particles=1.0, dy=0, aura=True, ripple=False) -> Image.Image:
    out = Image.new("RGBA", CELL, bg + (255,))
    if aura:
        out.alpha_composite(faded(scaled(layer(pet, "halo"), halo_scale), halo))
        if particles > 0:
            out.alpha_composite(faded(shifted(layer(pet, "particles"), dy), particles))
    out.alpha_composite(sprite(pet))
    if ripple:
        d = ImageDraw.Draw(out)
        for r, a in ((16, 200), (28, 120), (40, 60)):
            d.ellipse((CELL[0] // 2 - r, 70 - r, CELL[0] // 2 + r, 70 + r), outline=(255, 255, 255, a), width=2)
    return out


PAD, TITLE, LABEL = 24, 44, 30
cols = 6
width = PAD * 2 + cols * CELL[0]
rows_h = [TITLE + CELL[1] + LABEL] * 2 + [TITLE + CELL[1] + LABEL + 26] * 2
canvas = Image.new("RGB", (width, sum(rows_h) + PAD * 2), DARK)
draw = ImageDraw.Draw(canvas)
y = PAD


def title(text, ink, bg):
    global y
    draw.rectangle((0, y, width, y + sum([TITLE + CELL[1] + LABEL])), fill=bg)
    draw.text((PAD, y + 10), text, font=FONT, fill=ink)


for bg, ink, name in ((DARK, INK_DARK, "暗色主题"), (LIGHT, INK_LIGHT, "亮色主题")):
    title(f"S5 · 桌宠主题光效 · v1 · 设计初稿 — 任务运行中（{name}）", ink, bg)
    for i, (pet, label) in enumerate(PETS):
        x = PAD + i * CELL[0]
        canvas.paste(cell(pet, bg).convert("RGB"), (x, y + TITLE))
        draw.text((x + 8, y + TITLE + CELL[1] + 4), label, font=SMALL, fill=ink)
    y += TITLE + CELL[1] + LABEL

states = [
    ("空闲：不显示光效", dict(aura=False)),
    ("任务运行中：光晕与粒子", dict()),
    ("互动中：光效＋触点波纹", dict(ripple=True)),
    ("减少动态效果：静态光晕，无粒子", dict(particles=0, halo=0.8)),
]
draw.rectangle((0, y, width, y + rows_h[2]), fill=DARK)
draw.text((PAD, y + 10), "状态（以蓝霜缪斯为例；通用能量环与粒子在有主题光效的宠物上隐藏）", font=FONT, fill=INK_DARK)
for i, (label, kw) in enumerate(states):
    x = PAD + i * (CELL[0] + 60)
    canvas.paste(cell("azure-muse", DARK, **kw).convert("RGB"), (x, y + TITLE))
    draw.text((x + 4, y + TITLE + CELL[1] + 4), label, font=SMALL, fill=INK_DARK)
y += rows_h[2]

frames = [
    ("0s：光晕 0.7 / 0.97×，粒子 +4%", dict(halo=0.7, halo_scale=0.97, particles=0.6, dy=12)),
    ("1.2s：光晕 1.0 / 1.03×，粒子 0%", dict(halo=1.0, halo_scale=1.03, particles=1.0, dy=0)),
    ("2.4s：光晕 0.7 / 0.97×，粒子 -4%", dict(halo=0.7, halo_scale=0.97, particles=0.6, dy=-12)),
]
draw.rectangle((0, y, width, y + rows_h[3]), fill=DARK)
draw.text((PAD, y + 10), "运动三帧：光晕 2.4s 呼吸循环；粒子 6s 上浮循环（两份错开半周期）；出现 240ms 淡入、消失 360ms 淡出", font=FONT, fill=INK_DARK)
for i, (label, kw) in enumerate(frames):
    x = PAD + i * (CELL[0] + 120)
    canvas.paste(cell("rose-maid", DARK, **kw).convert("RGB"), (x, y + TITLE))
    draw.text((x + 4, y + TITLE + CELL[1] + 4), label, font=SMALL, fill=INK_DARK)
canvas.save(OUT)
print(OUT, canvas.size)
