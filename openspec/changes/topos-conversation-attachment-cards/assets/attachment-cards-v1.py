"""运行 python3 attachment-cards-v1.py 生成 UX 初稿（需要 Pillow）。"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

S = 2
image = Image.new("RGB", (1080 * S, 650 * S), "#e9e9ef")
draw = ImageDraw.Draw(image)
font_path = "/System/Library/Fonts/STHeiti Medium.ttc"


def box(x, y, w, h, r, color, border=None):
    draw.rounded_rectangle(
        tuple(v * S for v in (x, y, x + w, y + h)),
        r * S, color, border, S,
    )


def text(x, y, value, size, color):
    font = ImageFont.truetype(font_path, size * S)
    draw.text((x * S, y * S), value, font=font, fill=color, anchor="lt")


def panel(x, y, w, dark, draft):
    bg, ink, dim, line, well = (
        ("#202024", "#f3f3f6", "#c2c2ca", "#44444b", "#2c2c32") if dark
        else ("#ffffff", "#242428", "#54545f", "#d9d9e1", "#f1f1f5")
    )
    box(x, y, w, 200 if draft else 184, 18, bg, line)
    files = [("界面示例.png", "image"), ("操作演示.mp4", "video"), ("验收记录.pdf", "file")]
    if w < 450:
        files = [files[0], files[2]]
    for i, (name, kind) in enumerate(files):
        a, b = x + 16 + i * 142, y + 16
        box(a, b, 134, 102, 12, well, line)
        if kind != "file":
            box(a + 5, b + 5, 124, 66, 8, "#dbe5fa" if kind == "image" else "#cadfdb")
            box(a + 24, b + 16, 86, 43, 4, "#fcfcff")
            for j, width in enumerate([51, 61, 34]):
                box(a + 35, b + 24 + j * 9, width, 4, 2, "#707d99" if kind == "image" else "#527c77")
            text(a + 9, b + 79, name, 13, ink)
        else:
            box(a + 10, b + 31, 26, 28, 5, bg, line)
            text(a + 14, b + 41, "PDF", 9, dim)
            text(a + 43, b + 32, name, 13, ink)
            text(a + 43, b + 52, "文档", 11, dim)
        if draft:
            box(a + 106, b + 4, 24, 24, 12, bg, line)
            text(a + 113, b + 9, "×", 15, ink)
    text(x + 16, y + 137, "请核对附件并整理待确认事项。", 16, ink)
    if draft:
        text(x + 16, y + 171, "＋   添加附件", 13, dim)
        box(x + w - 55, y + 158, 35, 32, 10, "#2369c4")
        text(x + w - 49, y + 168, "发送", 12, "#ffffff")


text(28, 22, "对话附件预览", 26, "#242428")
text(28, 56, "UX-01 · v1 · 2026-11-07 · 初稿", 14, "#54545f")
text(28, 101, "A  输入框 · 亮色", 17, "#242428")
panel(28, 128, 578, False, True)
box(634, 91, 418, 244, 16, "#18181c")
text(650, 101, "B  输入框 · 暗色窄窗", 17, "#f3f3f6")
panel(650, 128, 386, True, True)
text(28, 370, "C  消息历史 · 亮色", 17, "#242428")
panel(28, 397, 578, False, False)
text(654, 403, "状态与交互", 18, "#242428")
text(654, 439, "上传中：沿用输入框的上传状态", 15, "#54545f")
text(654, 471, "无法显示画面：保留文件类型和名称", 15, "#54545f")
text(654, 503, "移除：仅从草稿中移除，不删除文件", 15, "#54545f")
text(654, 535, "打开：使用已有的工作区文件预览", 15, "#54545f")
text(654, 567, "键盘：Tab 聚焦，Enter 或空格执行", 15, "#54545f")
image.save(Path(__file__).with_name("attachment-cards-v1.png"), optimize=True)
