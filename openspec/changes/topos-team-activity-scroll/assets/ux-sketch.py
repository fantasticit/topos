from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


out = Path(__file__).with_name('S1-v2.png')
img = Image.new('RGB', (1200, 760), '#eef1f5')
d = ImageDraw.Draw(img)
font_path = '/System/Library/Fonts/Hiragino Sans GB.ttc'
font = ImageFont.truetype(font_path, 18)
small = ImageFont.truetype(font_path, 15)
strong = ImageFont.truetype(font_path, 25)

for x, heading in [(70, '修复前 · 视口停在 150px'), (640, '设计 · 视口继承上报高度')]:
    d.text((x, 30), heading, fill='#202b3a', font=strong)
    d.rounded_rectangle((x, 85, x + 490, 680), 12, fill='#ffffff', outline='#cbd3df', width=2)
    d.rectangle((x + 12, 98, x + 478, 145), fill='#e8edf3')
    d.text((x + 28, 109), '会话右栏 · 内嵌分区', fill='#223044', font=font)
    d.text((x + 27, 164), '上报高度 700px · 外层落点 700px', fill='#566273', font=small)

for x in (98, 668):
    for i in range(9):
        y = 220 + i * 43
        d.rounded_rectangle((x, y, x + 428, y + 32), 6, fill='#f1f4f8', outline='#d4dce6')
        d.text((x + 16, y + 4), f'界面内容 {i + 1}', fill='#334356', font=small)

d.rectangle((95, 370, 535, 678), fill='#ffffff')
d.line((95, 370, 535, 370), fill='#c95d59', width=4)
d.text((110, 396), 'iframe 下沿 · 150px', fill='#a3443f', font=font)
d.text((110, 435), '内容仍在，隔离视口无法显示', fill='#566273', font=small)
d.line((665, 642, 1102, 642), fill='#3d806b', width=4)
d.text((680, 652), 'iframe 下沿 · 700px，内容末端可见', fill='#27634f', font=small)
d.text((70, 710), 'S1 v2 · 平台通用高度链局部示意 · 2026-11-02 · 初稿', fill='#566273', font=small)
img.save(out)
