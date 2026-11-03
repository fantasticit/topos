from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

WIDTH, HEIGHT = 1200, 720
OUT = Path(__file__).with_name('switch-states.png')
FONT = '/System/Library/Fonts/Hiragino Sans GB.ttc'

def font(size):
    return ImageFont.truetype(FONT, size)

def switch(draw, x, y, track, on=False, disabled=False):
    if disabled:
        track = tuple(round(c * .45 + bg * .55) for c, bg in zip(track, (28, 28, 31)))
    draw.rounded_rectangle((x, y, x+44, y+24), radius=12, fill=track)
    hand_x = x+22 if on else x+2
    draw.ellipse((hand_x, y+2, hand_x+20, y+22), fill=(255,255,255))

img = Image.new('RGB', (WIDTH, HEIGHT), '#edf0f1')
d = ImageDraw.Draw(img)
d.text((48, 33), '开关选中态 · 蓝绿色轨道', font=font(26), fill='#19191c')
d.text((48, 73), 'SW-01 · v1 · 2026-11-02 · 初稿  |  亮暗两档 × 关闭／开启／悬停／禁用', font=font(15), fill='#62646a')
labels = ['关闭', '开启', '悬停开启', '禁用开启']
for row, dark in enumerate((False, True)):
    for col, after in enumerate((False, True)):
        x, y = 48 + col*562, 128 + row*242
        bg = (28,28,31) if dark else (255,255,255)
        fg = '#f4f4f5' if dark else '#19191c'
        soft = '#a9a9ae' if dark else '#66666b'
        d.rounded_rectangle((x,y,x+542,y+218), radius=16, fill=bg, outline='#4b4b51' if dark else '#e0e1e3')
        d.text((x+24,y+19), ('暗色' if dark else '亮色') + (' · 修改后' if after else ' · 修改前'), font=font(18), fill=fg)
        d.text((x+24,y+53), '独立蓝绿色轨道' if after else ('近白轨道、白色手柄' if dark else '品牌灰阶轨道'), font=font(13), fill=soft)
        for i, label in enumerate(labels):
            sx = x+25+i*128
            d.text((sx,y+98), label, font=font(13), fill=soft)
            if after and i > 0:
                track = (26,147,143) if i == 2 else (23,130,126)
            elif dark and i > 0:
                track = (244,244,245)
            elif i > 0:
                track = (27,27,29)
            else:
                track = (83,83,87) if dark else (184,184,188)
            switch(d, sx, y+130, track, on=i>0, disabled=i==3)
        d.text((x+24,y+183), '手柄位置与文字共同表达状态', font=font(12), fill=soft)
d.text((48, 629), '交互、焦点、禁用透明度沿用 antd Switch；本图展示目标视觉，不替代桌面端真机验收。', font=font(14), fill='#62646a')
img.save(OUT)
