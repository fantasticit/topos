"""S11 桌宠动作编排初稿：清晰逐帧、阶段短动作、交互优先。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "ux-09-pet-motion-choreography.png"
WIDTH, HEIGHT = 1800, 1120
BG = "#F4F5F8"
CARD = "#FFFFFF"
INK = "#17191D"
MUTED = "#6A6F78"
LINE = "#D8DBE2"
BLUE = "#2563EB"
CYAN = "#0891B2"
GREEN = "#16803A"
AMBER = "#B45309"
PURPLE = "#7C3AED"


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


image = Image.new("RGB", (WIDTH, HEIGHT), BG)
draw = ImageDraw.Draw(image)
draw.text((72, 52), "S11 · 桌宠动作编排与高清渲染", font=font(42, True), fill=INK)
draw.text(
    (72, 112),
    "静止是常态；阶段动作短暂出现；用户交互优先；已补帧纹理保持清晰，不再二次混合。",
    font=font(23),
    fill=MUTED,
)


def card(box: tuple[int, int, int, int], title: str, subtitle: str) -> None:
    draw.rounded_rectangle(box, radius=24, fill=CARD, outline=LINE, width=2)
    draw.text((box[0] + 28, box[1] + 24), title, font=font(27, True), fill=INK)
    draw.text((box[0] + 28, box[1] + 64), subtitle, font=font(19), fill=MUTED)


card((72, 184, 1728, 554), "阶段动作时间线", "同一阶段内不循环；动作结束后停在代表该阶段的清晰帧")

timeline_y = 395
start, end = 126, 1672
draw.line((start, timeline_y, end, timeline_y), fill=LINE, width=5)
segments = [
    (126, 346, "进入阶段", BLUE),
    (346, 596, "完整动作", CYAN),
    (596, 1112, "静止停留", GREEN),
    (1112, 1302, "短暂再动", AMBER),
    (1302, 1672, "静止停留", GREEN),
]
for left, right, label, color in segments:
    draw.rounded_rectangle((left, timeline_y - 22, right, timeline_y + 22), radius=11, fill=color)
    text_box = draw.textbbox((0, 0), label, font=font(18, True))
    text_width = text_box[2] - text_box[0]
    draw.text(((left + right - text_width) / 2, timeline_y - 72), label, font=font(18, True), fill=color)

draw.text((126, 468), "长任务期间只在稀疏间隔触发一次短动作；不累计、不重叠。", font=font(20), fill=MUTED)

card((72, 594, 870, 1046), "交互优先级", "用户动作不会被阶段动画吞掉")
priority = [
    ("1", "点击 / 双击 / 触摸", PURPLE),
    ("2", "悬停观察", BLUE),
    ("3", "阶段进入与稀疏动作", AMBER),
    ("4", "静止停留", GREEN),
]
for index, (rank, label, color) in enumerate(priority):
    y = 700 + index * 78
    draw.ellipse((112, y, 152, y + 40), fill=color)
    draw.text((124, y + 5), rank, font=font(20, True), fill="white")
    draw.text((174, y + 4), label, font=font(22, True), fill=INK)
draw.text((112, 1000), "当前动作完整收尾后，回到最新阶段的静帧。", font=font(19), fill=MUTED)

card((910, 594, 1728, 1046), "渲染与资产门禁", "20 只内置宠物统一验收")
checks = [
    ("清晰", "3× 高清动作条带直接逐帧显示，禁用二次像素混合"),
    ("节奏", "使用完整补帧序列，同时恢复舒缓的动作总时长"),
    ("光效", "每只宠物都有独立主题参数，只在动作期间点亮"),
    ("身份", "星河织梦重做两行观察姿态，锁定肤色与脸部比例"),
]
for index, (label, value) in enumerate(checks):
    y = 690 + index * 82
    draw.rounded_rectangle((950, y, 1032, y + 42), radius=12, fill="#EEF2FF")
    draw.text((965, y + 7), label, font=font(18, True), fill=BLUE)
    draw.text((1050, y + 7), value, font=font(18), fill=INK)

image.save(OUT)
print(OUT)
