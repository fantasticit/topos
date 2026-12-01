"""R37 阅读锚点约定示意，非产品截图；不修改产品外观。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

image = Image.new('RGB', (1000, 440), 'white')
draw = ImageDraw.Draw(image)
font = ImageFont.truetype('/System/Library/Fonts/STHeiti Light.ttc', 22)
small = ImageFont.truetype('/System/Library/Fonts/STHeiti Light.ttc', 18)
draw.text((24, 18), 'R37 · 阅读锚点初稿 v1 · 2026-12-01 · 示意图', fill='black', font=font)
for x, title, expanded in [(24, '展开前：视口位于底部', False), (510, '展开后：折叠头保持原位', True)]:
    draw.text((x, 64), title, fill='black', font=font)
    draw.rectangle((x, 110, x + 450, 380), outline='#666666', width=2)
    draw.text((x + 18, 130), '历史正文', fill='black', font=small)
    draw.line((x + 4, 205, x + 446, 205), fill='#777777', width=1)
    draw.text((x + 18, 212), '处理记录 / 思考 / 工具行', fill='black', font=small)
    if expanded:
        draw.text((x + 36, 258), '展开内容自然向下延伸', fill='black', font=small)
        draw.text((x + 36, 300), '节点连续存在，不强制贴底', fill='black', font=small)
    else:
        draw.text((x + 18, 340), '已完成的答复', fill='black', font=small)
draw.text((24, 403), '仅约定滚动行为；外观、文字沿用现状。新内容在贴底时继续跟随。', fill='black', font=small)
image.save(Path(__file__).with_suffix('.png'))
