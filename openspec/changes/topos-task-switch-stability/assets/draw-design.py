from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

image = Image.new('RGB', (1500, 700), '#f4f3ef')
draw = ImageDraw.Draw(image)
font_path = '/System/Library/Fonts/STHeiti Medium.ttc'
font = ImageFont.truetype(font_path, 21)
small = ImageFont.truetype(font_path, 17)
draw.text((40, 24), 'S1 · 任务切换布局稳定性 · v2 · 2026-12-03 · 交互初稿', fill='#242b31', font=font)
for index, title in enumerate(['切换前：任务 A', '切换中：目标内容加载', '切换后：任务 B']):
    x = 40 + index * 490
    draw.text((x, 90), title, fill='#242b31', font=font)
    draw.rounded_rectangle((x, 135, x + 450, 570), 12, fill='#ffffff', outline='#b8bdc1')
    draw.rectangle((x + 1, 175, x + 95, 555), fill='#eaece9')
    draw.text((x + 12, 200), '任务 A', fill='#33454f', font=small)
    draw.text((x + 12, 242), '任务 B', fill='#33454f', font=small)
    draw.line((x + 325, 175, x + 325, 555), fill='#b8bdc1', width=2)
    draw.text((x + 340, 198), '文件', fill='#33454f', font=small)
    for row in range(5):
        y = 220 + row * 35
        draw.line((x + 115, y, x + 300, y), fill='#c7ced2', width=5)
    draw.rounded_rectangle((x + 110, 460, x + 310, 540), 12, outline='#89959c', width=2)
    draw.text((x + 124, 485), '输入任务描述', fill='#33454f', font=small)
    draw.text((x + 100, 595), '列宽与输入框位置保持稳定', fill='#33454f', font=small)
draw.text((40, 650), '已收起的处理记录不再展开；列宽保持稳定；首次读取前保留原对话，不新增动画。', fill='#33454f', font=font)
image.save(Path(__file__).with_name('task-switch-design.png'))
