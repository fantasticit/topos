"""S24 桌宠完整慢动作时间线：三姿态每秒、唯一前台与原生透明。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "ux-03-slow-complete-motion.png"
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
draw.text((72, 48), "S24 · 完整慢动作时间线", font=font(42, True), fill=INK)
draw.text(
    (72, 108),
    "所有平台共享同一动作序列与秒级节奏；不混帧、不交叉叠人，窗口与画布保持透明。",
    font=font(21),
    fill=MUTED,
)

rounded(draw, (72, 176, 1728, 490), CARD)
draw.text((104, 204), "一次挥手：4 个独立姿势，7 个连续时间点，约 2.33 秒", font=font(27, True), fill=INK)
sequence = [1, 2, 3, 4, 3, 2, 1]
for index, pose in enumerate(sequence):
    left = 126 + index * 224
    color = BLUE if pose % 2 else PURPLE
    rounded(draw, (left, 276, left + 174, 414), "#F8F9FB", color, 16)
    draw.ellipse((left + 60, 296, left + 114, 350), fill=color)
    draw.line((left + 87, 347, left + 87, 382), fill=color, width=8)
    draw.text((left + 53, 382), f"姿势 {pose}", font=font(16, True), fill=INK)
    if index < len(sequence) - 1:
        draw.line((left + 182, 344, left + 214, 344), fill=LINE, width=4)
draw.text((126, 438), "3 个独立姿势/秒：比现状慢一倍；macOS 图集与 Chromium 视频使用完全相同的往返序列。", font=font(18), fill=MUTED)

rounded(draw, (72, 526, 1120, 1008), CARD)
draw.text((104, 556), "状态与动作", font=font(27, True), fill=INK)
rows = [
    ("空闲", "首帧停住；18–30 秒阶段性动一次", GREEN),
    ("左右移动", "8 姿势正向步态；按住期间循环", BLUE),
    ("挥手 / 跳跃", "完整往返到起势；一次点击只播一次", PURPLE),
    ("等待 / 执行", "任务阶段触发；新输入立即抢占", AMBER),
    ("失败 / 复核", "独立动作行；结束后恢复最新任务状态", RED),
]
for index, (label, detail, color) in enumerate(rows):
    y = 638 + index * 68
    draw.rounded_rectangle((108, y, 290, y + 42), radius=11, fill=color)
    draw.text((128, y + 8), label, font=font(17, True), fill="white")
    draw.text((320, y + 6), detail, font=font(18), fill=INK)

rounded(draw, (1160, 526, 1728, 1008), CARD)
draw.text((1192, 556), "合成与透明", font=font(27, True), fill=INK)
checks = [
    ("时间线", "视频与图集共享同一序列", BLUE),
    ("切换", "目标就绪后原子切换唯一前台", GREEN),
    ("禁止", "交叉淡化、光流、帧融合、残影", RED),
    ("窗口", "NSWindow 背景透明且无投影", PURPLE),
    ("WebView", "drawsBackground=false（KVC）", PURPLE),
    ("页面", "html / body / root / surface 透明", GREEN),
    ("清晰度", "384×416 媒体与 Retina 画布", AMBER),
]
for index, (label, detail, color) in enumerate(checks):
    y = 626 + index * 48
    draw.rounded_rectangle((1194, y, 1286, y + 36), radius=10, fill=color)
    draw.text((1210, y + 6), label, font=font(15, True), fill="white")
    draw.text((1304, y + 6), detail, font=font(15), fill=INK)

draw.text((1192, 972), "透明区域直接显示桌面，不绘制黑、白或灰色矩形底板。", font=font(15), fill=MUTED)

image.save(OUT)
print(OUT)
