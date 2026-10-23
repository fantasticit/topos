from PIL import Image, ImageDraw, ImageFont

W, H = 960, 460
im = Image.new('RGB', (W, H), '#f4f5f7')
d = ImageDraw.Draw(im)
font = '/System/Library/Fonts/STHeiti Medium.ttc'
f = lambda n: ImageFont.truetype(font, n)
d.rounded_rectangle((30, 30, 930, 430), 18, fill='white', outline='#d8dade', width=2)
d.text((60, 48), 'S1  输入 / 后显示技能候选', font=f(20), fill='#24262b')
d.rounded_rectangle((60, 100, 900, 335), 12, fill='#fff', outline='#d8dade', width=2)
d.text((82, 117), '命令', font=f(15), fill='#7a7d84')
d.text((82, 146), '⌘  /deploy', font=f(19), fill='#24262b')
d.line((82, 190, 878, 190), fill='#e7e8eb', width=2)
d.text((82, 203), '技能', font=f(15), fill='#7a7d84')
d.rounded_rectangle((70, 230, 890, 273), 8, fill='#e9f1ff')
d.text((88, 238), '◈  research', font=f(19), fill='#22252a')
d.text((390, 241), '调研与归纳资料', font=f(16), fill='#737780')
d.text((88, 286), '◈  plain-writing', font=f(19), fill='#22252a')
d.text((390, 289), '清晰撰写与编辑', font=f(16), fill='#737780')
d.rounded_rectangle((60, 355, 900, 402), 12, fill='#fff', outline='#d8dade', width=2)
d.text((82, 365), '请研究这个问题  /', font=f(19), fill='#24262b')
im.save(__file__.replace('.py', '.png'))
