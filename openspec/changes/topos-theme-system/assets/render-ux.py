from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).parent
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"


def font(size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT, size)


def draw_screen(name: str, dark: bool, glass: bool, available: bool = True) -> None:
    ink = "#f2f2f4" if dark else "#22232a"
    secondary = "#b5b8bf" if dark else "#60646e"
    canvas = "#151518" if dark else "#f7f7f8"
    paper = "#1d1d21" if dark else "#ffffff"
    sidebar = "#282934" if dark else "#e9eaf0"
    selected = "#393b48" if dark else "#d9dce7"
    border = "#464751" if dark else "#d4d5dc"
    image = Image.new("RGB", (1200, 760), canvas)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((40, 36, 1160, 724), radius=22, fill=paper, outline=border, width=2)
    draw.rounded_rectangle((40, 36, 282, 724), radius=22, fill=sidebar)
    draw.rectangle((260, 36, 282, 724), fill=sidebar)
    if glass:
        for y in range(38, 724):
            top = max(0, 1 - y / 290)
            bottom = max(0, (y - 505) / 215)
            color = (88, 111, 155) if dark else (151, 166, 211)
            base = (40, 41, 52) if dark else (233, 234, 240)
            strength = 0.11 * top + 0.09 * bottom
            mixed = tuple(round(base[i] * (1 - strength) + color[i] * strength) for i in range(3))
            draw.line((41, y, 281, y), fill=mixed)
    draw.line((282, 36, 282, 724), fill=border, width=1)
    for x, color in [(66, "#ff6258"), (89, "#ffbd2f"), (112, "#28c840")]:
        draw.ellipse((x, 58, x + 12, 70), fill=color)
    draw.text((65, 108), "小搭", fill=ink, font=font(26))
    draw.rounded_rectangle((56, 174, 266, 218), radius=11, fill=selected)
    draw.text((74, 183), "新建任务", fill=ink, font=font(17))
    for y, label in [(248, "最近任务"), (296, "工作区"), (344, "专家"), (392, "设置")]:
        draw.text((74, y), label, fill=ink, font=font(16))
    draw.text((328, 104), "外观", fill=ink, font=font(29))
    draw.text((329, 154), "选择界面配色，调整您的阅读体验。", fill=secondary, font=font(16))
    draw.text((330, 225), "主题", fill=ink, font=font(18))
    for index, label in enumerate(["浅色", "深色", "跟随系统"]):
        x = 330 + index * 187
        active = (dark and index == 1) or (not dark and index == 0)
        draw.rounded_rectangle((x, 265, x + 170, 318), radius=11, fill=selected if active else paper, outline=border)
        draw.text((x + 52, 279), label, fill=ink, font=font(16))
    draw.text((330, 384), "界面字号", fill=ink, font=font(18))
    draw.rounded_rectangle((330, 425, 506, 475), radius=11, fill=paper, outline=border)
    draw.text((358, 437), "−      14 px      +", fill=ink, font=font(16))
    draw.text((330, 550), "侧栏透明效果", fill=ink, font=font(18))
    hint = (
        "仅在系统支持时启用；降低透明度后自动改用实色。"
        if available
        else "当前设备或窗口不支持侧栏透明效果。"
    )
    draw.text((330, 588), hint, fill=secondary, font=font(15))
    draw.rounded_rectangle((999, 550, 1052, 578), radius=14, fill=selected, outline=border)
    knob_left = 1023 if available else 1003
    draw.ellipse((knob_left, 554, knob_left + 24, 574), fill=ink if available else secondary)
    image.save(ROOT / name)


draw_screen("ux-theme-light-v1.png", dark=False, glass=True)
draw_screen("ux-theme-dark-v1.png", dark=True, glass=True)
draw_screen("ux-theme-reduced-v1.png", dark=False, glass=False)
draw_screen("ux-theme-unavailable-v2.png", dark=False, glass=False, available=False)
