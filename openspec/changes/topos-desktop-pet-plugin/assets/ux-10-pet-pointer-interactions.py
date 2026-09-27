"""S13 桌宠指针互动初稿：悬停、左右拖动与本体点击使用不同动作。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "ux-10-pet-pointer-interactions.png"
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


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


image = Image.new("RGB", (WIDTH, HEIGHT), BG)
draw = ImageDraw.Draw(image)
draw.text((72, 52), "S13 · 桌宠指针互动", font=font(42, True), fill=INK)
draw.text(
    (72, 112),
    "输入直接映射到角色自己的动作行；一次动作完整收尾，随后回到最新阶段静帧。",
    font=font(23),
    fill=MUTED,
)


def card(box: tuple[int, int, int, int], title: str, subtitle: str, color: str) -> None:
    draw.rounded_rectangle(box, radius=24, fill=CARD, outline=LINE, width=2)
    draw.rounded_rectangle(
        (box[0] + 28, box[1] + 26, box[0] + 86, box[1] + 84), radius=16, fill=color
    )
    draw.text((box[0] + 108, box[1] + 25), title, font=font(27, True), fill=INK)
    draw.text((box[0] + 108, box[1] + 65), subtitle, font=font(18), fill=MUTED)


cards = [
    ((72, 184, 862, 432), "悬停关注", "进入复核动作；不随指针移动反复重启", BLUE),
    ((938, 184, 1728, 432), "向左拖动", "立即切换左跑动作；拖拽结束后完整收尾", CYAN),
    ((72, 472, 862, 720), "点击本体", "挥手与跳跃交替；连续点击进入互动队列", PURPLE),
    ((938, 472, 1728, 720), "向右拖动", "立即切换右跑动作；方向改变只切换一次", GREEN),
]
for box, title, subtitle, color in cards:
    card(box, title, subtitle, color)
    cx = (box[0] + box[2]) // 2
    cy = box[1] + 168
    draw.ellipse((cx - 34, cy - 58, cx + 34, cy + 10), fill="#E7E9EF", outline=color, width=4)
    draw.rounded_rectangle((cx - 48, cy + 4, cx + 48, cy + 72), radius=26, fill="#E7E9EF", outline=color, width=4)
    if "左" in title:
        draw.line((cx - 92, cy + 34, cx - 58, cy + 34), fill=color, width=8)
        draw.polygon([(cx - 92, cy + 34), (cx - 72, cy + 20), (cx - 72, cy + 48)], fill=color)
    elif "右" in title:
        draw.line((cx + 58, cy + 34, cx + 92, cy + 34), fill=color, width=8)
        draw.polygon([(cx + 92, cy + 34), (cx + 72, cy + 20), (cx + 72, cy + 48)], fill=color)
    elif "悬停" in title:
        draw.ellipse((cx + 70, cy - 38, cx + 88, cy - 20), fill=color)
        draw.arc((cx - 8, cy - 42, cx + 8, cy - 26), 0, 180, fill=color, width=3)
    else:
        draw.ellipse((cx + 56, cy + 8, cx + 78, cy + 30), fill=color)
        draw.ellipse((cx + 45, cy - 3, cx + 89, cy + 41), outline=color, width=3)

draw.rounded_rectangle((72, 760, 1728, 1014), radius=24, fill=CARD, outline=LINE, width=2)
draw.text((104, 792), "统一时序与优先级", font=font(27, True), fill=INK)
timeline_y = 910
segments = [
    (118, 390, "用户输入", PURPLE),
    (390, 780, "完整动作（秒级）", BLUE),
    (780, 1130, "动作收尾", CYAN),
    (1130, 1682, "最新阶段静帧", GREEN),
]
for left, right, label, color in segments:
    draw.rounded_rectangle((left, timeline_y - 22, right, timeline_y + 22), radius=11, fill=color)
    text_box = draw.textbbox((0, 0), label, font=font(18, True))
    text_width = text_box[2] - text_box[0]
    draw.text(((left + right - text_width) / 2, timeline_y - 68), label, font=font(18, True), fill=color)
draw.text(
    (118, 960),
    "用户互动 > 悬停关注 > 阶段动作 > 静止；减少动态效果时只保留状态与可访问反馈。",
    font=font(19),
    fill=MUTED,
)

image.save(OUT)
print(OUT)
