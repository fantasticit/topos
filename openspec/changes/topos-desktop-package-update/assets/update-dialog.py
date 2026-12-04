from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

im = Image.new("RGB", (1180, 800), "#dadadd")
draw = ImageDraw.Draw(im)
font_path = "C:/Windows/Fonts/msyh.ttc"
bold_path = "C:/Windows/Fonts/msyhbd.ttc"


def label(x, y, text, color, size=17, bold=False):
    draw.text((x, y), text, fill=color, font=ImageFont.truetype(bold_path if bold else font_path, size))


def panel(x, y, w, h, dark, caption, status, action=None, failed=False):
    bg, fg, muted, border, secondary = (
        ("#191919", "#ededed", "#b9b9b9", "#3e3e3e", "#252525")
        if dark else ("#ffffff", "#242424", "#5e5e5e", "#dedede", "#f3f3f3")
    )
    inversion = "#1d1d1d" if dark else "#ffffff"
    label(x, y - 32, caption, "#35353b", 17, True)
    draw.rounded_rectangle((x, y, x + w, y + h), 17, fill=bg, outline=border, width=1)
    label(x + 24, y + 20, "发现新版本 0.0.12", fg, 23, True)
    label(x + w - 36, y + 21, "×", muted, 22)
    label(x + 24, y + 64, "当前版本 0.0.11 → 0.0.12", muted, 15)
    label(x + 24, y + 109, status, fg)
    if failed:
        label(x + 24, y + 145, "请先保存未发送的草稿，再重试。", muted, 16)
    label(x + 24, y + 185, "本版更新", fg, 17, True)
    label(x + 24, y + 217, "•  改进应用更新流程。", muted, 16)
    right = x + w - 24
    for title, width, primary in ([("关闭", 65, False)] if not action else
                                  ([("关闭", 65, False), (action, 129, True)] if not failed else
                                   [("关闭", 61, False), ("打开下载目录", 125, False), (action, 105, True)]))[::-1]:
        left = right - width
        top = y + h - 59
        draw.rounded_rectangle((left, top, right, top + 36), 18, fill=fg if primary else secondary, outline=fg if primary else border)
        label(left + (width - len(title) * 16) / 2, top + 6, title, inversion if primary else fg, 16)
        right = left - 8


panel(32, 64, 540, 310, True, "U1 · 已校验", "更新已验证，重启后将自动完成安装。", "重启并安装")
panel(606, 64, 540, 310, False, "U2 · 安装准备中", "正在准备安装更新…")
panel(32, 440, 400, 324, True, "U3 · 安装受阻 · 窄窗", "更新已验证，可重启安装。", "重启并安装", True)
im.save(Path(__file__).with_name("update-dialog.png"), optimize=True)
