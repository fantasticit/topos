"""S8 桌宠显示补帧初稿：现有 RIFE 条带在 GPU 上连续补间。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "ux-08-pet-display-interpolation.png"
WIDTH, HEIGHT = 1800, 1100
BG = "#F5F5F7"
INK = "#1D1D1F"
MUTED = "#6E6E73"
BLUE = "#0066CC"
CARD = "#FFFFFF"
LINE = "#D2D2D7"
GREEN = "#248A3D"


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


image = Image.new("RGB", (WIDTH, HEIGHT), BG)
draw = ImageDraw.Draw(image)
draw.text((72, 54), "S8 · GPU 连续补间 · Motion 初稿", font=font(42, True), fill=INK)
draw.text(
    (72, 112),
    "保留高清 RIFE 动作条带与动作时长，在每次屏幕刷新时合成相邻帧。",
    font=font(24),
    fill=MUTED,
)


def card(box: tuple[int, int, int, int], title: str) -> None:
    draw.rounded_rectangle(box, radius=24, fill=CARD, outline=LINE, width=2)
    draw.text((box[0] + 28, box[1] + 24), title, font=font(27, True), fill=INK)


card((72, 190, 1728, 560), "同一段动作：节奏不变，显示帧由约 8 FPS 提升到屏幕刷新率")

left, right, y = 126, 1670, 400
draw.line((left, y, right, y), fill=LINE, width=5)
for index, x in enumerate([126, 435, 744, 1053, 1362, 1670]):
    draw.ellipse((x - 12, y - 12, x + 12, y + 12), fill=BLUE)
    draw.text((x - 18, y + 30), f"R{index}", font=font(20, True), fill=INK)
draw.text((126, 280), "现有 RIFE 帧 · 127ms 一帧", font=font(22, True), fill=BLUE)

for x in range(left, right + 1, 22):
    draw.line((x, y - 72, x, y - 48), fill=GREEN, width=3)
draw.text((980, 320), "GPU 补间显示帧 · 约 16.7ms 一帧（60Hz）", font=font(22, True), fill=GREEN)
draw.text(
    (126, 490),
    "每个刷新点按绝对时间计算：当前帧 + 下一帧 + 进度；掉帧后直接追时钟，不积累延迟。",
    font=font(22),
    fill=MUTED,
)

card((72, 600, 870, 1020), "渲染预算")
budget = [
    ("纹理", "仍只上传当前动作的一条高清 WebP"),
    ("显存", "不新增 4–12 倍条带，不扩大解码峰值"),
    ("绘制", "仅活动动作按 requestAnimationFrame 绘制"),
    ("透明边缘", "以预乘 alpha 混合补间，避免白边/黑边"),
]
for row, (label, value) in enumerate(budget):
    yy = 686 + row * 72
    draw.text((108, yy), label, font=font(21, True), fill=BLUE)
    draw.text((218, yy), value, font=font(21), fill=INK)

card((910, 600, 1728, 1020), "本轮范围")
scope = [
    "启用：蓝霜缪斯、绯梦姬、蔷薇女仆",
    "启用：霓虹玫影、粉绫小姐、星河织梦",
    "冻结的六只保持现有素材与逐帧行为",
    "减少动态效果时仍停在首帧",
]
for row, value in enumerate(scope):
    yy = 686 + row * 72
    color = GREEN if row < 2 else MUTED
    draw.ellipse((946, yy + 7, 958, yy + 19), fill=color)
    draw.text((978, yy), value, font=font(20), fill=INK)

image.save(OUT)
print(OUT)
