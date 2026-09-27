"""S24 桌宠高密度动作资产：独立姿势条带、秒级动作与静态降级。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "ux-04-high-density-motion.png"
WIDTH, HEIGHT = 1800, 1080
BG = "#F4F5F8"
CARD = "#FFFFFF"
INK = "#17191D"
MUTED = "#666C76"
LINE = "#D7DAE1"
BLUE = "#2563EB"
PURPLE = "#7C3AED"
GREEN = "#16803A"
AMBER = "#B45309"
RED = "#B42318"


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


def rounded(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    fill: str,
    outline: str = LINE,
    radius: int = 22,
) -> None:
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=2)


image = Image.new("RGB", (WIDTH, HEIGHT), BG)
draw = ImageDraw.Draw(image)
draw.text((72, 48), "S24 · 高密度真实动作资产", font=font(42, True), fill=INK)
draw.text(
    (72, 108),
    "每只宠物的每类动作使用独立高密度姿势；播放时不变形、不混帧，旧图集只负责安全降级。",
    font=font(21),
    fill=MUTED,
)

rounded(draw, (72, 176, 1728, 522), CARD)
draw.text((104, 204), "一次奔跑：12 个独立姿势，约 2 秒", font=font(27, True), fill=INK)
for index in range(12):
    column = index % 6
    row = index // 6
    left = 124 + column * 260
    top = 272 + row * 106
    color = BLUE if index % 2 == 0 else PURPLE
    rounded(draw, (left, top, left + 190, top + 76), "#F8F9FB", color, 14)
    draw.ellipse((left + 18, top + 15, left + 56, top + 53), fill=color)
    stride = 18 + (index % 4) * 7
    draw.line((left + 37, top + 50, left + 37 - stride, top + 66), fill=color, width=6)
    draw.line((left + 37, top + 50, left + 37 + stride, top + 66), fill=color, width=6)
    draw.text((left + 72, top + 24), f"姿势 {index + 1:02d}", font=font(16, True), fill=INK)
draw.text(
    (124, 474),
    "6 个独立姿势/秒；通过更多真实落脚、腾空与重心过渡获得流畅度，动作总时长仍保持秒级。",
    font=font(18),
    fill=MUTED,
)

rounded(draw, (72, 558, 1120, 1008), CARD)
draw.text((104, 588), "全部宠物统一资产契约", font=font(27, True), fill=INK)
rows = [
    ("待机", "8–12 姿势：呼吸、眨眼、轻微重心变化", GREEN),
    ("左右移动", "各 12 姿势：完整落脚、腾空、换腿周期", BLUE),
    ("挥手 / 跳跃", "各 10–12 姿势：起势、主动作、自然回势", PURPLE),
    ("等待 / 执行", "各 8–12 姿势：与任务阶段一一对应", AMBER),
    ("失败 / 复核", "各 10–12 姿势：独立语义、不中途借帧", RED),
]
for index, (label, detail, color) in enumerate(rows):
    y = 668 + index * 62
    draw.rounded_rectangle((108, y, 300, y + 40), radius=11, fill=color)
    draw.text((128, y + 7), label, font=font(16, True), fill="white")
    draw.text((332, y + 5), detail, font=font(17), fill=INK)

rounded(draw, (1160, 558, 1728, 1008), CARD)
draw.text((1192, 588), "运行与降级", font=font(27, True), fill=INK)
checks = [
    ("正式", "独立动作纹理或透明视频", BLUE),
    ("节拍", "真实姿势 6 fps；动作 1.6–2.4 秒", GREEN),
    ("渲染", "刷新周期只采样，不重绘 React", PURPLE),
    ("禁止", "光流、形变、叠帧、残影", RED),
    ("WebKit", "同一高密度纹理路径", AMBER),
    ("降级", "8×11 图集或首帧海报", MUTED),
    ("空闲", "阶段性播放，不永久循环", GREEN),
]
for index, (label, detail, color) in enumerate(checks):
    y = 658 + index * 48
    draw.rounded_rectangle((1194, y, 1286, y + 36), radius=10, fill=color)
    draw.text((1208, y + 6), label, font=font(15, True), fill="white")
    draw.text((1304, y + 6), detail, font=font(15), fill=INK)

image.save(OUT)
print(OUT)
