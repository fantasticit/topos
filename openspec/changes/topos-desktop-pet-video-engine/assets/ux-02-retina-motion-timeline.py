"""S23 桌宠 Retina 动作时间线：原生姿态节拍、无缝往返与透明双槽。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "ux-02-retina-motion-timeline.png"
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
draw.text((72, 48), "S23 · Retina 动作时间线", font=font(42, True), fill=INK)
draw.text(
    (72, 108),
    "保留每张独立姿态，不做人体混帧；用正确节拍和无断点序列解决卡顿、粘连与循环跳变。",
    font=font(21),
    fill=MUTED,
)

rounded(draw, (72, 176, 1728, 490), CARD)
draw.text((104, 204), "一次跑步动作：8 张独立姿态，约 1.33 秒", font=font(27, True), fill=INK)
for index in range(8):
    left = 108 + index * 194
    color = BLUE if index % 2 == 0 else PURPLE
    rounded(draw, (left, 276, left + 156, 414), "#F8F9FB", color, 16)
    draw.ellipse((left + 51, 299, left + 105, 353), fill=color)
    draw.line((left + 78, 350, left + 78, 382), fill=color, width=8)
    draw.text((left + 64, 382), str(index + 1), font=font(18, True), fill=INK)
    if index < 7:
        draw.line((left + 162, 344, left + 184, 344), fill=LINE, width=4)
draw.text((108, 438), "12 fps 媒体 × 0.5 倍播放 = 6 个独立姿态/秒；不再把一张图硬停 6 帧。", font=font(18), fill=MUTED)

rounded(draw, (72, 526, 1120, 1008), CARD)
draw.text((104, 556), "动作连续性", font=font(27, True), fill=INK)
rows = [
    ("方向移动", "1 → 2 → … → 8", "完整步态，不反转时间轴", BLUE),
    ("挥手", "1 → 2 → 3 → 4 → 3 → 2 → 1", "回到起势，片尾不跳帧", PURPLE),
    ("跳跃", "1 → 2 → 3 → 4 → 5 → 4 → 3 → 2 → 1", "起落完整，无地面阴影", GREEN),
    ("待机", "1 → … → 6 → … → 1", "阶段性播放一次，之后停住", AMBER),
    ("任务状态", "waiting / working / failed / review", "阶段变化触发，用户输入可抢占", BLUE),
]
for index, (label, sequence, detail, color) in enumerate(rows):
    y = 638 + index * 68
    draw.rounded_rectangle((108, y, 274, y + 42), radius=11, fill=color)
    draw.text((128, y + 8), label, font=font(17, True), fill="white")
    draw.text((300, y + 2), sequence, font=font(19, True), fill=INK)
    draw.text((640, y + 6), detail, font=font(16), fill=MUTED)

rounded(draw, (1160, 526, 1728, 1008), CARD)
draw.text((1192, 556), "清晰度与边界", font=font(27, True), fill=INK)
checks = [
    ("画布", "384×416，覆盖 2× Retina", GREEN),
    ("高清源", "优先读取 3× 图集，再缩至 2×", BLUE),
    ("标准源", "统一高质量放大，不改变构图", PURPLE),
    ("透明", "VP9 alpha；角落 alpha 必须为 0", GREEN),
    ("切换", "180ms 仅用于动作边界双槽淡入", AMBER),
    ("禁止", "光流、帧融合、残影、人物叠层", RED),
    ("减弱动态", "仅显示对应 2× 海报帧", PURPLE),
]
for index, (label, detail, color) in enumerate(checks):
    y = 626 + index * 48
    draw.rounded_rectangle((1194, y, 1286, y + 36), radius=10, fill=color)
    draw.text((1210, y + 6), label, font=font(15, True), fill="white")
    draw.text((1304, y + 6), detail, font=font(15), fill=INK)

draw.text((1192, 972), "暗色、亮色与独立窗口均不绘制背景、投影或底板。", font=font(15), fill=MUTED)

image.save(OUT)
print(OUT)
