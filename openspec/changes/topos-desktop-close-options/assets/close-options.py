"""渲染关闭选项的两种状态，系统外观仅作示意。"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

font_file = Path("C:/Windows/Fonts/msyh.ttc")
image = Image.new("RGB", (992, 362), "#e9ebef")
draw = ImageDraw.Draw(image)


def label(x, y, text, size, color):
    draw.text((x, y), text, font=ImageFont.truetype(str(font_file), size), fill=color)


def dialog(x, screen, caption, lines, primary, dark):
    panel, edge, ink, muted, button, focus = (
        ("#252830", "#555b67", "#f3f4f7", "#ccd1dc", "#333844", "#9bc2ff")
        if dark
        else ("#ffffff", "#9da5b4", "#1a2330", "#3f4e64", "#f5f7fa", "#235c9c")
    )
    label(x, 39, f"{screen}  {caption}", 17, "#344156")
    draw.rounded_rectangle((x, 79, x + 446, 311), 10, fill=panel, outline=edge)
    label(x + 19, 95, "关闭梅莉", 15, ink)
    label(x + 414, 93, "×", 19, ink)
    draw.line((x + 1, 129, x + 445, 129), fill=edge)
    for index, line in enumerate(lines):
        label(x + 22, 155 + index * 29, line, 17, muted)
    for offset, width, text, selected in (
        (128, 128, primary, True),
        (266, 90, "退出应用", False),
        (366, 60, "取消", False),
    ):
        left = x + offset
        draw.rounded_rectangle(
            (left, 251, left + width, 287), 5, fill=button,
            outline=focus if selected else edge, width=2 if selected else 1,
        )
        font = ImageFont.truetype(str(font_file), 14)
        label(left + (width - draw.textlength(text, font=font)) / 2, 258, text, 14, ink)


dialog(36, "C1", "系统托盘可用", (
    "缩小后，应用会继续运行。",
    "可从系统托盘重新打开窗口。",
), "缩小到系统托盘", False)
dialog(510, "C2", "系统托盘不可用", (
    "系统托盘不可用。",
    "最小化后，可通过系统窗口入口返回。",
), "最小化窗口", True)
image.save(Path(__file__).with_name("close-options-v1.png"))
