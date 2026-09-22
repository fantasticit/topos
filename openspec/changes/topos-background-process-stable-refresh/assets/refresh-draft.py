from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).parent
IMAGE = Image.new("RGB", (1512, 492), "#f4f5f8")
DRAW = ImageDraw.Draw(IMAGE)
FONT_PATH = "/System/Library/Fonts/Hiragino Sans GB.ttc"
FONT = ImageFont.truetype(FONT_PATH, 21)
SMALL = ImageFont.truetype(FONT_PATH, 16)
BOLD = ImageFont.truetype(FONT_PATH, 25)


def label(x, y, value, fill="#20232a", font=FONT):
    DRAW.text((x, y), value, font=font, fill=fill)


def frame(x, heading, note, changed=False):
    label(x, 24, heading, font=BOLD)
    label(x, 68, note, fill="#626875", font=SMALL)
    DRAW.rounded_rectangle((x, 108, x + 448, 417), radius=24, fill="white", outline="#d9dce3", width=2)
    label(x + 27, 130, "后台进程", font=BOLD)
    for index, command in enumerate(("pnpm dev", "python3 render.py")):
        top = 186 + index * 100
        DRAW.rounded_rectangle(
            (x + 24, top, x + 424, top + 87), radius=18, fill="white", outline="#dfe2e8", width=2
        )
        DRAW.ellipse((x + 43, top + 22, x + 55, top + 34), outline="#858b98", width=2)
        label(x + 68, top + 12, command)
        label(x + 68, top + 48, "已结束 · 退出码 0", fill="#858b98", font=SMALL)
    if changed:
        DRAW.rounded_rectangle((x + 25, 432, x + 423, 470), radius=12, fill="#e9efff")
        label(x + 41, 439, "仅在答复确认变化后更新列表", fill="#2b528f", font=SMALL)


frame(28, "1  已显示", "当前会话已有两条进程")
frame(531, "2  新消息到达", "查询期间保留同一份列表与位置")
frame(1034, "3  查询答复", "内容有变化才在原位更新", changed=True)
for x in (487, 990):
    DRAW.line((x, 246, x + 30, 246), fill="#8a90a0", width=3)
    DRAW.polygon(((x + 30, 246), (x + 20, 239), (x + 20, 253)), fill="#8a90a0")

IMAGE.save(ROOT / "refresh-draft.png")
