"""智能体能力开关 UX 初稿，可重新生成同目录 PNG。"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont


OUT = Path(__file__).with_name("agent-capability-gates.png")
FONT = "/System/Library/Fonts/Hiragino Sans GB.ttc"
image = Image.new("RGB", (1280, 650), "#f4f5f8")
draw = ImageDraw.Draw(image)


def label(x, y, value, size=18, color="#20242b"):
    draw.text((x, y), value, font=ImageFont.truetype(FONT, size), fill=color)


def panel(y, title, tabs, body, note):
    label(48, y, title, 19)
    draw.rounded_rectangle((48, y + 36, 1232, y + 263), radius=18, fill="white")
    label(78, y + 56, "智能体", 24)
    draw.line((78, y + 119, 1200, y + 119), fill="#d9dce3", width=2)
    x = 78
    for index, tab in enumerate(tabs):
        label(x, y + 88, tab, 17, "#20242b" if index == 0 else "#676d77")
        if index == 0:
            draw.line((x, y + 117, x + 116, y + 117), fill="#20242b", width=3)
        x += 175
    label(78, y + 150, body, 17)
    label(78, y + 198, note, 14, "#676d77")


panel(32, "A · 仅启用团队插件", ["Agent", "Agent 小队"],
      "保留 Agent 目录与小队管理。", "运行时页签、外部 Agent 配置与 @ 候选均不出现。")
panel(347, "B · 仅启用 Agent 运行时插件", ["Agent 运行时"],
      "保留本机命令行 Agent 的接入与配置。", "Agent 目录、小队管理与远程接入动作不出现；@ 外部 Agent 仍可用。")
image.save(OUT)
