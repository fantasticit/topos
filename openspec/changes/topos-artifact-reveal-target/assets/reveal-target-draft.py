from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).parent
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"
image = Image.new("RGB", (1280, 610), "#f5f6f8")
draw = ImageDraw.Draw(image)


def label(x, y, value, size=25, color="#242830"):
    draw.text((x, y), value, font=ImageFont.truetype(FONT, size), fill=color)


def panel(x, title, subtitle):
    draw.rounded_rectangle((x, 75, x + 580, 545), 22, fill="white", outline="#d9dce2", width=2)
    label(x + 28, 101, title, 29)
    label(x + 28, 145, subtitle, 18, "#6c737e")
    draw.line((x + 28, 190, x + 552, 190), fill="#e5e7eb", width=2)
    label(x + 32, 219, "我的文件", 23)
    draw.rounded_rectangle((x + 28, 268, x + 552, 343), 10, fill="#f7f8fa")
    label(x + 47, 289, "报告.pdf", 24)
    label(x + 409, 295, "打开位置", 17, "#2770b8")


panel(35, "修复前", "原文件已移走，资料库快照仍可预览")
panel(665, "修复后 · S1 初稿", "原文件已移走，资料库快照仍可预览")

draw.rounded_rectangle((88, 384, 562, 491), 12, fill="#f4f5f7", outline="#d8dce2", width=2)
label(110, 401, "文件管理器打开了工作区根目录", 19)
label(110, 439, "无法定位刚才选择的产物", 18, "#717882")

draw.rounded_rectangle((718, 384, 1192, 491), 12, fill="#fff8ed", outline="#e5bb72", width=2)
label(742, 399, "原文件已不在记录的位置", 20, "#8d5510")
label(742, 438, "资料库仍有快照，请预览或下载。", 18, "#6c737e")

label(40, 567, "S1 · 2026-10-22 · 交互局部初稿：成功时仍在文件管理器选中原文件；失效时不打开其他目录。", 18, "#626974")
image.save(ROOT / "reveal-target-draft.png")
