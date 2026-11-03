from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


out = Path(__file__).with_suffix('.png')
img = Image.new('RGB', (1200, 580), '#eef1f5')
d = ImageDraw.Draw(img)
font_path = '/System/Library/Fonts/Hiragino Sans GB.ttc'
regular = ImageFont.truetype(font_path, 18)
small = ImageFont.truetype(font_path, 15)
heading = ImageFont.truetype(font_path, 23)

d.text((48, 28), 'S2 · 脚注精确用量提示', fill='#202b3a', font=heading)
d.text((48, 68), 'v1 · 2026-11-02 · 初稿 · 局部行为示意，非真机截图', fill='#566273', font=small)

for left, title, description in [
    (48, '当前 · iframe 内浮层', '脚注只有一行；浮层越过下沿即被裁切。'),
    (622, '设计 · 按钮原生提示', '脚注仍是一行；精确值由原生提示呈现。'),
]:
    d.rounded_rectangle((left, 116, left + 530, 510), 12, fill='#ffffff', outline='#cbd3df', width=2)
    d.text((left + 28, 142), title, fill='#202b3a', font=heading)
    d.text((left + 28, 190), description, fill='#566273', font=small)
    d.rounded_rectangle((left + 28, 250, left + 502, 301), 6, fill='#f1f4f8', outline='#cbd3df')
    d.text((left + 43, 260), '↑ 10.0k   ↓ 235   token   缓存 94%', fill='#334356', font=regular)
    d.text((left + 28, 468), '框线：iframe 视口', fill='#566273', font=small)

d.line((76, 301, 550, 301), fill='#c95d59', width=3)
d.text((76, 333), '精确值提示在视口下方，无法读取', fill='#a3443f', font=regular)

d.rounded_rectangle((675, 325, 1101, 410), 8, fill='#f1f4f8', outline='#cbd3df', width=2)
d.text((691, 337), '输入 10,000 · 输出 235', fill='#334356', font=regular)
d.text((691, 370), '缓存读取 9,400 · 缓存写入 0', fill='#334356', font=regular)
d.text((650, 427), '图中仅示意可读范围；实际外观由宿主决定。', fill='#566273', font=small)

img.save(out)
