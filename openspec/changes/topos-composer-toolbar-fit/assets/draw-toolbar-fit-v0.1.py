from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

output = Path(__file__).with_name('toolbar-fit-v0.1.png')
image = Image.new('RGB', (1200, 600), '#181a1f')
draw = ImageDraw.Draw(image)
font = ImageFont.truetype('/System/Library/Fonts/Hiragino Sans GB.ttc', 25)
small = ImageFont.truetype('/System/Library/Fonts/Hiragino Sans GB.ttc', 19)


def label(x, y, value, color='#e7e8eb', face=font):
    draw.text((x, y), value, fill=color, font=face)


def pill(x, y, width, value, fill='#353943'):
    draw.rounded_rectangle((x, y, x + width, y + 45), radius=10, fill=fill)
    label(x + 12, y + 7, value, '#252830' if fill == '#d6dbea' else '#e7e8eb', small)


def composer(y, after):
    draw.rounded_rectangle((65, y, 960, y + 120), radius=22, fill='#262930', outline='#555a66', width=2)
    label(88, y + 14, '输入消息…', '#858b96', small)
    x = 88
    items = (
        [(42, '＋'), (42, '▣'), (100, '示例工作…'), (91, '完全访问'), (62, '扩展'),
         (155, 'layout-profile…'), (54, '思考'), (42, '↑'), (42, '⌄')]
        if after else
        [(42, '＋'), (42, '▣'), (155, '示例工作区'), (115, '完全访问'), (62, '扩展'),
         (230, 'layout-profile-long'), (54, '思考'), (42, '↑'), (42, '⌄')]
    )
    for index, (width, value) in enumerate(items):
        pill(x, y + 65, width, value, '#d6dbea' if value == '↑' else '#353943')
        x += width + (5 if after else -13)
    if not after:
        draw.line((384, y + 58, 384, y + 116), fill='#ed7c71', width=3)
        draw.line((790, y + 58, 790, y + 116), fill='#ed7c71', width=3)


label(65, 35, 'UX-01 · 输入框工具栏局部初稿 v0.1')
label(65, 105, '当前：长文字与相邻操作区域相交', '#aab0bb', small)
composer(142, False)
label(65, 314, '目标：按实际宽度分配空间，文字在自身按钮内省略', '#aab0bb', small)
composer(351, True)
label(65, 511, '保留现有控件顺序与操作；示意图沿用暗色材质，亮色使用同一布局。', '#aab0bb', small)
image.save(output)
