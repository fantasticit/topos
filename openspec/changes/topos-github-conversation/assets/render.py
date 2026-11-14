from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).parent
font = "/System/Library/Fonts/STHeiti Medium.ttc"


def draw(name, dark, width, title, lines):
    bg, panel, ink, muted, rim, accent = (
        ("#191b20", "#22252d", "#f4f5f7", "#c3c9d4", "#424956", "#a9c5ff") if dark
        else ("#edf0f5", "#ffffff", "#192331", "#47566a", "#ccd4e1", "#254a88")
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
    txt(x + 18, 27, "会话检视  /  GitHub", 16, muted)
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
    im.save(root / (name + ".png"))


draw("s1-light", False, 950, "acme / sync", [
    ("main", "Issue   ·   PR"), ("line", ""), ("hint", "打开的 Issue"),
    ("button", "#42 恢复同步后遗漏首条记录"), ("hint", "未关闭 · 同步"),
    ("button", "#39 增加离线恢复提示"), ("hint", "未关闭 · 界面"),
    ("button", "下一页"),
])
draw("s2-dark", True, 950, "恢复同步后遗漏首条记录", [
    ("hint", "acme / sync · Issue #42 · 未关闭"), ("line", ""),
    ("main", "断开并恢复连接后，第一条记录未同步。"),
    ("main", "请复现、修正并运行相关测试。"),
    ("button", "在 GitHub 查看"), ("line", ""),
    ("main", "使用代码代理修复"), ("button", "Codex  ▾"),
    ("hint", "从所选本地分支开始，修改保存在独立工作树。"),
    ("button", "启动修复"), ("button", "返回列表"),
])
draw("s3-narrow", False, 376, "连接 GitHub", [
    ("main", "打开仓库的 Issue 和 PR"), ("hint", "请先配置有权限读取仓库的访问令牌。"),
    ("button", "前往连接设置"), ("line", ""),
    ("hint", "已配置连接时，加载状态替换此区域。"),
    ("hint", "权限不足时，显示恢复说明及重试按钮。"),
])
