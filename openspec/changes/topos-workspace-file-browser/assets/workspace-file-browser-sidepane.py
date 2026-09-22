from PIL import Image, ImageDraw, ImageFont

OUT = 'openspec/changes/topos-workspace-file-browser/assets/workspace-file-browser-sidepane.png'
FONT = '/System/Library/Fonts/Hiragino Sans GB.ttc'

image = Image.new('RGB', (1440, 760), '#e9eaed')
draw = ImageDraw.Draw(image)
small = ImageFont.truetype(FONT, 17)
body = ImageFont.truetype(FONT, 20)
title = ImageFont.truetype(FONT, 23)

draw.rounded_rectangle((20, 20, 1420, 740), radius=18, fill='#fff')
draw.rectangle((20, 20, 210, 740), fill='#f5f6f8')
draw.line((210, 20, 210, 740), fill='#dedfe4', width=2)
draw.text((49, 53), '工作区', font=title, fill='#22252b')
for y, label in [(116, '新建对话'), (191, '最近对话'), (238, '项目讨论'), (284, '设计评审')]:
    draw.text((45, y), label, font=body, fill='#5a5f68')

draw.text((250, 51), '项目讨论', font=title, fill='#22252b')
draw.rounded_rectangle((681, 39, 738, 86), radius=10, fill='#f1f2f4')
draw.rectangle((697, 53, 723, 72), outline='#30343a', width=2)
draw.line((697, 58, 706, 58), fill='#30343a', width=2)
draw.line((210, 100, 1420, 100), fill='#dedfe4', width=2)

draw.text((272, 161), '请检查工作区中的设计文件。', font=body, fill='#262a30')
draw.rounded_rectangle((265, 225, 702, 318), radius=14, fill='#f4f5f7')
draw.text((287, 250), '我正在整理文件，稍后给出结论。', font=body, fill='#33373e')
draw.rounded_rectangle((250, 609, 724, 706), radius=14, outline='#d9dce2', width=2)
draw.text((273, 634), '继续对话…', font=body, fill='#868b94')

draw.line((748, 100, 748, 740), fill='#d9dce2', width=2)
draw.rectangle((750, 101, 1420, 740), fill='#fff')
draw.text((774, 128), '工作区文件', font=title, fill='#24282e')
draw.text((911, 132), '只读', font=small, fill='#737981')
draw.text((1375, 129), '×', font=title, fill='#4a5058')
draw.line((750, 180, 1420, 180), fill='#dfe1e5', width=2)
draw.text((778, 209), '项目根目录', font=body, fill='#30343b')
for x, y, label in [(790, 252, 'src'), (810, 296, 'assets'),
                    (810, 340, 'components'), (830, 384, 'App.tsx'),
                    (790, 428, 'docs'), (810, 472, '.editorconfig'),
                    (810, 516, 'README.md')]:
    draw.text((x, y), label, font=body, fill='#545a63')
draw.text((775, 690), '按需展开目录 · 文件保持在右侧查看', font=small, fill='#7b8189')

image.save(OUT)
