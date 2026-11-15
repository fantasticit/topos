from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"


def draw(name, width, height, dark, view):
    bg, nav, ink, dim, border, active = (
        ("#1e1f22", "#242529", "#f0f0f2", "#b1b3bb", "#3c3d43", "#303137")
        if dark
        else ("#ffffff", "#f7f7f8", "#212228", "#62646e", "#e4e4e8", "#ededf0")
    )
    img = Image.new("RGB", (width, height), bg)
    ctx = ImageDraw.Draw(img)
    sidebar = 192 if width > 850 else 0

    def text(x, y, value, size=14, fill=ink):
        ctx.text((x, y), value, font=ImageFont.truetype(FONT, size), fill=fill)

    def box(x, y, w, h, fill, outline=None):
        ctx.rounded_rectangle((x, y, x + w, y + h), 7, fill=fill, outline=outline)

    ctx.rectangle((0, 0, width, 36), fill=nav)
    for i, fill in enumerate(("#ee6a60", "#e6b54d", "#56b963")):
        ctx.ellipse((16 + i * 17, 13, 26 + i * 17, 23), fill=fill)
    if sidebar:
        ctx.rectangle((0, 37, sidebar, height), fill=nav)
        ctx.line((sidebar, 36, sidebar, height), fill=border)
        text(22, 67, "团队工作区", 14)
        text(22, 109, "新建任务", 14)
        text(22, 149, "我的文件", 14, dim)
        text(22, 185, "日历", 14, dim)
        box(12, 209, sidebar - 24, 34, active)
        text(22, 218, "GitHub", 14)
        text(22, 265, "插件", 14, dim)
    x = sidebar + (40 if sidebar else 18)
    right = width - (40 if sidebar else 18)
    text(x, 65, "GitHub", 24)
    ctx.line((x, 108, right, 108), fill=border)
    if view == "list":
        text(x, 129, "example / sync-client", 15)
        box(right - 88, 119, 88, 30, bg, border)
        text(right - 74, 128, "更换仓库", 13)
        box(x, 169, 64, 30, active)
        text(x + 14, 178, "Issues", 13)
        text(x + 83, 178, "PR", 13, dim)
        for i, title in enumerate(("修复离线恢复时的同步错误", "检查工作区首次加载",
                                  "减少重复通知", "支持从历史记录恢复任务", "更新同步失败提示")):
            y = 225 + i * 48
            ctx.ellipse((x + 6, y + 3, x + 19, y + 16), outline=dim, width=2)
            text(x + 36, y + 1, f"#{93-i}", 13, dim)
            text(x + 82, y, title, 15)
            text(right - 60, y + 1, "昨天", 13, dim)
            ctx.line((x, y + 33, right, y + 33), fill=border)
        text(right - 63, height - 42, "第 1 页", 13, dim)
    elif view == "detail":
        text(x, 128, "返回 Issues", 13, dim)
        text(right - 91, 128, "在 GitHub 查看", 13, dim)
        text(x, 181, "#93 · 开放", 13, dim)
        text(x, 211, "修复离线恢复时的同步错误", 22)
        text(x, 267, "设备重新联网后，待处理记录未恢复同步。", 14, dim)
        text(x, 297, "应重新发送未确认的变更并保持原有顺序。", 14, dim)
        ctx.line((x, height - 72, right, height - 72), fill=border)
        box(x, height - 52, 112, 32, bg, border)
        text(x + 12, height - 42, "Codex", 13)
        box(right - 122, height - 52, 122, 32, ink)
        text(right - 108, height - 42, "创建修复对话", 13, bg)
    else:
        box(x, 124, 116, 32, bg, border)
        text(x + 12, 134, "选择本地仓库", 13)
        text(x, 221, "未关联 GitHub 仓库", 18)
        text(x, 254, "选择包含 GitHub 远端的本地目录。", 14, dim)
    img.save(ROOT / name, optimize=True)


draw("page-light.png", 1080, 600, False, "list")
draw("detail-dark-narrow.png", 390, 560, True, "detail")
draw("empty-light-narrow.png", 390, 430, False, "empty")

img = Image.new("RGB", (600, 285), "#ffffff")
canvas = ImageDraw.Draw(img)


def approval_text(x, y, value, size=14, color="#212228"):
    canvas.text((x, y), value, font=ImageFont.truetype(FONT, size), fill=color)


canvas.rounded_rectangle((16, 16, 583, 269), 10, outline="#e4e4e8")
approval_text(36, 37, "授权外部任务", 20)
approval_text(36, 76, "Codex  ·  修复 Issue #93")
approval_text(36, 116, "文件写入范围：任务工作树")
approval_text(36, 143, "网络访问：允许连接网络下载依赖和运行验证")
approval_text(36, 177, "修复结果将在对话中提供差异供你审阅。", color="#62646e")
approval_text(386, 230, "暂不执行")
canvas.rounded_rectangle((461, 217, 559, 251), 7, fill="#212228")
approval_text(475, 229, "授权并执行", color="#ffffff")
img.save(ROOT / "authorization-light.png", optimize=True)
