# -*- coding: utf-8 -*-
"""标题栏对齐事前结构稿，不是实现截图。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
root = Path(__file__).parent
im = Image.new('RGB', (1300, 590), '#ecefe9')
d = ImageDraw.Draw(im)
font = '/System/Library/Fonts/STHeiti Light.ttc'
def text(x, y, s, size=22, color='#202823'):
    d.text((x,y), s, font=ImageFont.truetype(font,size), fill=color)
def strip(x,y,dark,aligned,collapsed=False):
    bg = '#202020' if dark else '#ffffff'
    fg = '#eeeeee' if dark else '#343434'
    d.rounded_rectangle((x,y,x+570,y+100),radius=16,fill=bg)
    cy = y+48 if aligned else y+28
    for i,c in enumerate(['#ff5f57','#febc2e','#28c840']):
        d.ellipse((x+24+i*42,cy-12,x+48+i*42,cy+12),fill=c)
    for bx in [x+180] + ([] if collapsed else [x+244,x+308]):
        if bx==x+180:
            d.rounded_rectangle((bx,y+36,bx+24,y+60),radius=2,outline=fg,width=2)
            d.line((bx+8,y+36,bx+8,y+60),fill=fg,width=2)
        else:
            forward=bx==x+308
            d.line((bx,y+48,bx+24,y+48),fill=fg,width=2)
            tip=bx+24 if forward else bx
            tail=tip-9 if forward else tip+9
            d.line((tail,y+40,tip,y+48,tail,y+56),fill=fg,width=2)
    d.line((x+16,y+48,x+545,y+48),fill='#64957e',width=1)
text(30,24,'标题栏中心线对齐 · v1 · 初稿（非实现截图）',30)
text(30,90,'当前：红绿灯高于工具按钮 10pt')
strip(30,135,False,False)
text(680,90,'S1：展开侧栏，中心线统一为24pt')
strip(680,135,False,True)
text(30,310,'S2：收起侧栏，同一中心线')
strip(30,355,True,True,True)
text(680,310,'S3：深色与窄窗，布局和功能不变')
strip(680,355,True,True)
text(30,515,'只移动原生红绿灯；保持标题栏高度、左右间距、按钮命中区与拖动行为。',23)
im.save(root/'titlebar-alignment-draft.png')
