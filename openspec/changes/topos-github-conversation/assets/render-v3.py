from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).parent
font = "/System/Library/Fonts/STHeiti Medium.ttc"


def draw(name, dark, width, title, lines):
    bg, panel, ink, muted, rim, accent = (
        ("#191b20", "#22252d", "#f4f5f7", "#c3c9d4", "#424956", "#f4f5f7") if dark
        else ("#edf0f5", "#ffffff", "#192331", "#47566a", "#ccd4e1", "#192331")
    )
    im = Image.new("RGB", (width, 640), bg)
    canvas = ImageDraw.Draw(im)

    def txt(x, y, value, size, color):
        canvas.text((x, y), value, font=ImageFont.truetype(font, size), fill=color)

    if width > 550:
        txt(28, 32, "Topos  /  对话", 21, ink)
        txt(28, 104, "检查此版本的同步问题", 22, ink)
        txt(28, 145, "在侧栏选择要处理的条目。", 16, muted)
    x = width - 414 if width > 550 else 12
    canvas.rounded_rectangle((x, 12, width - 12, 628), 14, panel, rim)
    txt(x + 18, 27, "任务监控      GitHub      工作区文件", 16, muted)
    txt(x + 18, 62, title, 24, ink)
    y = 108
    for style, label in lines:
        if style == "line":
            canvas.line((x + 18, y, width - 30, y), fill=rim)
            y += 15
        elif style == "button":
            canvas.rounded_rectangle((x + 18, y, width - 30, y + 38), 8, outline=rim)
            txt(x + 31, y + 7, label, 16, accent)
            y += 49
        else:
            txt(x + 18, y, label, 17 if style == "main" else 14, ink if style == "main" else muted)
            y += 30
    canvas.line((x + 18, 558, width - 30, 558), fill=rim)
    canvas.rounded_rectangle((width - 119, 573, width - 30, 606), 7, fill=ink)
    txt(width - 107, 579, "下一页" if not dark else "启动修复", 15, panel)
    txt(x + 18, 579, "第 1 页" if not dark else "代码代理  Codex", 15, muted)
    im.save(root / (name + ".png"))



draw("v3-ink-light", False, 850, "acme / sync", [
    ("hint", "仓库                       更换仓库"), ("main", "Issue      PR"), ("line", ""),
    ("main", "修复离线恢复时的同步错误"), ("hint", "#42 · 未关闭"), ("line", ""),
    ("main", "增加版本变更提示"), ("hint", "#39 · 已关闭"), ("line", ""),
    ("main", "减少重复通知"), ("hint", "#37 · 已关闭"),
])
draw("v3-ink-dark", True, 360, "修复离线恢复时的同步错误", [
    ("hint", "返回列表                      在 GitHub 查看"), ("hint", "PR #42 · 未关闭"), ("line", ""),
    ("main", "复现步骤"), ("hint", "断开连接，再恢复同步。"),
    ("hint", "1. 创建一条离线记录"), ("hint", "2. 恢复连接并检查结果"),
])
