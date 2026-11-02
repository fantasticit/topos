"""生成组内定位的局部 UX 初稿；运行后输出同目录 PNG。"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).parent
OUT = ROOT / "ux-01-reveal-offset.png"
FONT = "/System/Library/Fonts/Hiragino Sans GB.ttc"
image = Image.new("RGB", (1440, 910), "#f3f5f8")
draw = ImageDraw.Draw(image)


def font(size, bold=False):
    return ImageFont.truetype(FONT, size, index=1 if bold else 0)


def label(x, y, value, size=20, fill="#263449", bold=False):
    draw.text((x, y), value, font=font(size, bold), fill=fill)


def panel(x, title, after):
    draw.rounded_rectangle((x, 152, x + 638, 776), radius=20, fill="#ffffff", outline="#d5dce7", width=2)
    label(x + 32, 179, title, 27, bold=True)
    label(x + 32, 226, "活动面板：定位到第 3 张实例卡", 19, "#56647a")
    draw.rounded_rectangle((x + 32, 276, x + 606, 682), radius=13, fill="#e8edf3")
    draw.rounded_rectangle((x + 56, 306, x + 582, 652), radius=9, fill="#ffffff", outline="#afbbca", width=2)
    label(x + 78, 316, "对话可视区", 17, "#596a80")
    top = 320 if after else 440
    heights = [76, 112, 88]
    for index, height in enumerate(heights):
        card_top = top + sum(heights[:index]) + index * 12
        card_bottom = card_top + height
        if card_top > 639:
            break
        target = index == 2
        draw.rounded_rectangle(
            (x + 96, card_top, x + 542, min(card_bottom, 639)),
            radius=9,
            fill="#d8ebfa" if target and after else "#f1f4f8",
            outline="#3183c4" if target and after else "#d6dde7",
            width=3 if target and after else 1,
        )
        label(x + 118, card_top + 19, f"实例卡 {index + 1}", 21, "#1d527b" if target and after else "#415066", target and after)
    if not after:
        draw.rectangle((x + 57, 620, x + 581, 650), fill="#ffffff")
        label(x + 108, 607, "第 3 张仍在可视区下方 ↓", 19, "#a1483b", True)
    label(x + 32, 709, "落点：整组顶部" if not after else "落点：目标卡进入可视区", 21, "#a1483b" if not after else "#217553", True)


label(64, 47, "UX-01 · 实时实例卡组内定位", 33, bold=True)
label(65, 99, "局部行为初稿 v1 · 2026-11-02 · 卡片外观与文案沿用现状", 19, "#5c6c81")
panel(64, "修改前", False)
panel(738, "修改后", True)
label(64, 818, "同一入口：活动面板 / 会话定位；同一目标；仅滚动落点变化。", 20, "#34465d")
label(64, 853, "无有效位置时回退到整组顶部；未挂载时沿用现有未找到反馈。", 19, "#56647a")
image.save(OUT)
