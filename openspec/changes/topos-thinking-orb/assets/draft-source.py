# -*- coding: utf-8 -*-
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import math
root=Path(__file__).parent
img=Image.new('RGB',(1280,940),'#efeff2'); draw=ImageDraw.Draw(img)
font='/System/Library/Fonts/STHeiti Light.ttc'
def text(x,y,s,size=21,ink='#27272a'):
    draw.text((x,y),s,font=ImageFont.truetype(font,size),fill=ink)
def orb(cx,cy,phase,ink):
    for row in range(-3,4):
        lat=row*0.25
        width=math.sqrt(max(0,1-lat*lat))
        for col in range(10):
            a=col*math.pi/5+phase+row*0.14
            x=cx+9*width*math.cos(a); y=cy+9*lat
            r=0.65 if math.sin(a)<0 else 1
            draw.ellipse((x-r,y-r,x+r,y+r),fill=ink)
text(40,28,'思考过程 · 20px Orb 初稿 v1',32)
text(40,78,'2026-11-18 · Operate · 保留现有段头、状态文字和真实判据',20)
for i,(title,dark,state,moving) in enumerate([
('O1 思考中 → solving；三帧展示',False,'思考中',True),
('O2 执行中 → working；暗色主题',True,'执行中',True),
('O3 减少动态效果 / 离屏 → 静止帧',False,'思考中',False),
('O4 历史已完成 / 已停止 → 原静态终态',False,'已停止',None),
]):
    y=140+i*180
    text(40,y,title,22)
    for j in range(3):
        x=40+j*410; top=y+42
        bg='#1c1c1f' if dark else '#ffffff'; ink='#eeeef2' if dark else '#27272a'
        draw.rounded_rectangle((x,top,x+380,top+112),radius=14,fill=bg)
        text(x+20,top+16,'小搭',20,ink)
        if moving is None:
            draw.ellipse((x+24,top+65,x+29,top+70),fill=ink)
            text(x+40,top+56,state,18,ink)
        else:
            orb(x+30,top+68,j*0.7 if moving else 0.7,ink)
            text(x+48,top+56,state,18,ink)
        text(x+276,top+64,'t'+str(j),15,ink)
text(40,884,'窄窗：Orb 固定 20px，不压缩；长状态沿用现有布局。结束即撤下动态指示，不新增大头像。',19)
img.save(root/'draft-v1.png')
