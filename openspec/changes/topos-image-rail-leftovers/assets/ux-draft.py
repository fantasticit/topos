from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

out = Path(__file__).with_name('ux-draft-v0.1.png')
im = Image.new('RGB', (1440, 700), '#11161e')
d = ImageDraw.Draw(im)
font = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf'
regular = ImageFont.truetype(font, 25)
small = ImageFont.truetype(font, 19)
head = ImageFont.truetype(font, 32)

def label(x, y, value, color='#e7edf4', face=regular):
    d.text((x, y), value, fill=color, font=face)

def panel(x, title, desired):
    d.rounded_rectangle((x, 95, x+670, 650), radius=18, fill='#1c2530', outline='#3e4b59', width=2)
    label(x+30, 120, title, face=head)
    label(x+30, 190, '同轮图片轨道', face=regular)
    for j, n in enumerate(([7, 6, 5] if not desired else [1, 2, 3])):
        xx=x+30+j*205
        d.rounded_rectangle((xx, 240, xx+185, 350), radius=12, fill='#334456', outline='#66809b', width=2)
        label(xx+68, 270, str(n), face=head)
    d.ellipse((x+595, 270, x+635, 310), fill='#f3f6fa', outline='#5c7188')
    label(x+606, 272, '›', '#182431', regular)
    label(x+30, 380, '翻到末端：' + ('焦点落到页面' if not desired else '焦点留在轨道内'), face=small)
    label(x+30, 430, '点击后：' + ('翻页钮投影消失' if not desired else '投影与底面保持'), face=small)
    d.rounded_rectangle((x+30, 485, x+560, 545), radius=10, fill='#293441', outline='#64809b', width=2)
    label(x+48, 498, '无缩略图文件：' + ('内容被压窄' if not desired else '保持可读宽度'), face=small)
    label(x+30, 575, '键盘焦点：' + ('中断' if not desired else '可见描边，可继续操作'), face=small)

label(40, 25, 'UX-D · 图片画廊局部前后对照 · v0.1 · 2026-11-01', face=head)
panel(35, '当前问题态', False)
panel(735, '目标状态', True)
im.save(out)
