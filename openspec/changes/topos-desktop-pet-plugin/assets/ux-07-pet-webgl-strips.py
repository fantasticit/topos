"""S7 WebGL 动作条带设计初稿：运行时只上传当前动作，React 不逐帧重渲染。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
SOURCE = Image.open(ROOT / "ux-06-pet-smooth-frames.png").convert("RGB")
OUTPUT = ROOT / "ux-07-pet-webgl-strips.png"
FONT = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 22)
SMALL = ImageFont.truetype("/System/Library/Fonts/Hiragino Sans GB.ttc", 15)
BG = (24, 24, 28)
PANEL = (36, 36, 42)
INK = (236, 236, 240)
MUTED = (160, 160, 170)
ACCENT = (120, 180, 255)
GOOD = (95, 190, 145)

width = max(SOURCE.width, 1360)
canvas = Image.new("RGB", (width, SOURCE.height + 430), BG)
canvas.paste(SOURCE, ((width - SOURCE.width) // 2, 0))
draw = ImageDraw.Draw(canvas)
top = SOURCE.height + 28
draw.text((28, top), "S7 · WebGL 动作条带 · v1 · 设计初稿", font=FONT, fill=INK)
draw.text(
    (28, top + 38),
    "同一动作节奏，移除 React 逐帧更新；启用中的宠物只解码并上传当前动作条带。",
    font=SMALL,
    fill=MUTED,
)

boxes = [
    ("状态", ("React 只发送动作与循环方式", "互动结束再通知状态层")),
    ("资源", ("按需解码 row-N.webp", "新纹理完成前保留当前画面")),
    ("时间轴", ("requestAnimationFrame 单调计时", "掉帧时校准，不累计漂移")),
    ("绘制", ("WebGL 纹理 UV 裁帧、透明混合", "逐帧不触发组件重渲染")),
]
left = 28
gap = 18
box_width = (width - left * 2 - gap * 3) // 4
box_top = top + 86
for index, (title, lines) in enumerate(boxes):
    x = left + index * (box_width + gap)
    draw.rounded_rectangle(
        (x, box_top, x + box_width, box_top + 142), radius=14, fill=PANEL, outline=ACCENT
    )
    draw.text((x + 16, box_top + 16), title, font=FONT, fill=INK)
    for line, text in enumerate(lines):
        draw.text((x + 16, box_top + 56 + line * 26), text, font=SMALL, fill=MUTED)
    if index < len(boxes) - 1:
        arrow_x = x + box_width + 5
        arrow_y = box_top + 70
        draw.line((arrow_x, arrow_y, arrow_x + 9, arrow_y), fill=GOOD, width=3)
        draw.polygon(
            ((arrow_x + 9, arrow_y), (arrow_x + 3, arrow_y - 5), (arrow_x + 3, arrow_y + 5)),
            fill=GOOD,
        )

notes = [
    "正常：画布 60Hz 合成，补帧条带约 8 FPS 切帧；动作时长保持不变。",
    "资源未就绪 / WebGL 不可用：常规图集保持当前首帧或原有动作，不出现透明空白。",
    "减少动态效果：不启动逐帧循环，只绘制当前动作首帧；设置页多宠物预览继续使用常规图集。",
    "内存边界：成熟系高清条带约 34 MB；不再解码约 121 MiB 的 4608×6864 整张高清图集。",
]
note_top = box_top + 176
for index, note in enumerate(notes):
    draw.text((left, note_top + index * 29), f"· {note}", font=SMALL, fill=INK if index == 0 else MUTED)

canvas.save(OUTPUT)
print(OUTPUT, canvas.size)
