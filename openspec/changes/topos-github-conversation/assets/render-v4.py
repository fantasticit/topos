from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"
TITLES = ["修复离线恢复时的同步错误", "增加版本变更提示", "减少重复通知",
          "支持从历史记录恢复工作", "检查工作区首次加载", "更新同步失败提示"]


def draw(name, dark):
    width = 340 if dark else 460
    bg, ink, muted, line, soft = (
        ("#1e1f22", "#f2f2f3", "#a6a7ad", "#36373c", "#2a2b30") if dark
        else ("#fafafa", "#1e1f22", "#5f6269", "#e1e2e5", "#eeeff1")
    )
    image = Image.new("RGB", (width, 465), bg)
    canvas = ImageDraw.Draw(image)

    def text(x, y, value, size=14, color=ink):
        canvas.text((x, y), value, font=ImageFont.truetype(FONT, size), fill=color)

    text(16, 18, "任务监控       GitHub       工作区文件", color=muted)
    canvas.line((0, 48, width, 48), fill=line)
    text(16, 62, "仓库" if dark else "acme / sync", 15)
    text(width - 80, 62, "更换仓库", 13, muted)
    text(16, 104, "Issue")
    text(76, 104, "PR", color=muted)
    canvas.line((0, 130, width, 130), fill=line)
    canvas.line((16, 130, 49, 130), fill=ink, width=2)
    for i, title in enumerate(TITLES):
        y = 145 + i * 42
        if dark:
            canvas.ellipse((16, y+4, 29, y+17), fill=soft)
            canvas.rounded_rectangle((42, y+5, width-60-i%3*30, y+15), 4, fill=soft)
        else:
            canvas.ellipse((16, y+4, 29, y+17), outline=muted)
            if i > 1:
                canvas.line((19, y+10, 22, y+13, 26, y+7), fill=muted)
            text(40, y+2, f"#{42-i}", 13, muted)
            text(83, y, title)
        canvas.line((16, y+28, width-16, y+28), fill=line)
    canvas.line((0, 415, width, 415), fill=line)
    text(16, 432, "正在读取仓库…" if dark else "第 1 页", 13, muted)
    if not dark:
        text(width-122, 432, "上一页     下一页", 13, muted)
    image.save(ROOT / name)


draw("v4-list.png", False)
draw("v4-loading.png", True)
