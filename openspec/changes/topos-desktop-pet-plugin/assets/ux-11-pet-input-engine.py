"""S17 桌宠输入与动作引擎初稿：左右点击、中心点击、触摸和拖动共用一条输入路径。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "ux-11-pet-input-engine.png"
WIDTH, HEIGHT = 1800, 1080
BG = "#F4F5F8"
CARD = "#FFFFFF"
INK = "#17191D"
MUTED = "#6A6F78"
LINE = "#D8DBE2"
BLUE = "#2563EB"
CYAN = "#0891B2"
PURPLE = "#7C3AED"
GREEN = "#16803A"
AMBER = "#B45309"


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


image = Image.new("RGB", (WIDTH, HEIGHT), BG)
draw = ImageDraw.Draw(image)
draw.text((72, 48), "S17 · 桌宠输入与动作引擎", font=font(42, True), fill=INK)
draw.text(
    (72, 108),
    "指针与触摸在抬起时直接确认动作；左右区域、中心区域与拖动方向互不复用语义。",
    font=font(22),
    fill=MUTED,
)

stage = (72, 174, 1728, 520)
draw.rounded_rectangle(stage, radius=24, fill=CARD, outline=LINE, width=2)
zone_width = (stage[2] - stage[0] - 64) // 3
zones = [
    ("左侧点击", "左跑 · 单次完整步态", CYAN),
    ("中心点击 / 触摸", "挥手与跳跃交替", PURPLE),
    ("右侧点击", "右跑 · 单次完整步态", GREEN),
]
for index, (title, subtitle, color) in enumerate(zones):
    left = stage[0] + 24 + index * (zone_width + 8)
    right = left + zone_width
    draw.rounded_rectangle((left, 202, right, 492), radius=20, fill="#F8F9FB", outline=color, width=3)
    draw.text((left + 28, 230), title, font=font(26, True), fill=INK)
    draw.text((left + 28, 272), subtitle, font=font(18), fill=MUTED)
    cx = (left + right) // 2
    draw.ellipse((cx - 32, 326, cx + 32, 390), fill="#E7E9EF", outline=color, width=4)
    draw.rounded_rectangle((cx - 46, 384, cx + 46, 460), radius=24, fill="#E7E9EF", outline=color, width=4)
    if index == 0:
        draw.line((cx - 104, 420, cx - 62, 420), fill=color, width=8)
        draw.polygon([(cx - 104, 420), (cx - 82, 405), (cx - 82, 435)], fill=color)
    elif index == 2:
        draw.line((cx + 62, 420, cx + 104, 420), fill=color, width=8)
        draw.polygon([(cx + 104, 420), (cx + 82, 405), (cx + 82, 435)], fill=color)
    else:
        draw.ellipse((cx + 58, 394, cx + 82, 418), fill=color)
        draw.ellipse((cx + 46, 382, cx + 94, 430), outline=color, width=3)

draw.rounded_rectangle((72, 558, 1728, 1014), radius=24, fill=CARD, outline=LINE, width=2)
draw.text((104, 590), "单一输入流水线", font=font(27, True), fill=INK)
steps = [
    ("pointerdown", "记录指针与起点", BLUE),
    ("pointerup", "触摸也在这里提交", PURPLE),
    ("动作控制器", "方向替换；普通动作串行", CYAN),
    ("关键帧渲染", "单帧单轮廓；不做光流形变", GREEN),
    ("恢复阶段", "回到最新任务静帧", AMBER),
]
left = 110
box_width = 288
for index, (title, subtitle, color) in enumerate(steps):
    top = 682
    draw.rounded_rectangle((left, top, left + box_width, top + 176), radius=18, fill="#F8F9FB", outline=color, width=3)
    draw.text((left + 22, top + 30), title, font=font(23, True), fill=INK)
    draw.text((left + 22, top + 78), subtitle, font=font(16), fill=MUTED)
    if index < len(steps) - 1:
        draw.line((left + box_width + 12, top + 88, left + box_width + 42, top + 88), fill=LINE, width=5)
        draw.polygon(
            [
                (left + box_width + 42, top + 88),
                (left + box_width + 28, top + 78),
                (left + box_width + 28, top + 98),
            ],
            fill=LINE,
        )
    left += box_width + 42

draw.text(
    (110, 912),
    "拖动超过 6px 才进入持续左右步态；轻触不会等待浏览器合成 click，也不会被窗口拖动吞掉。",
    font=font(19),
    fill=MUTED,
)
draw.text(
    (110, 952),
    "性能预算：每次只解码当前动作；禁用有形变缺陷的 RIFE 条带，素材重做前使用原始独立关键帧。",
    font=font(19),
    fill=MUTED,
)

image.save(OUT)
print(OUT)
