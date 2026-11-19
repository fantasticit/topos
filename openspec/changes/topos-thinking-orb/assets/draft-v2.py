# -*- coding: utf-8 -*-
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import math
root=Path(__file__).parent;img=Image.new('RGB',(1280,820),'#ededf0');draw=ImageDraw.Draw(img)
font='/System/Library/Fonts/STHeiti Light.ttc'
def text(x,y,s,size=21,ink='#27272a'):draw.text((x,y),s,font=ImageFont.truetype(font,size),fill=ink)
text(40,28,'底部发送 / 停止按钮 · Orb 初稿 v2',32)
text(40,80,'2026-11-18 · 用户截图指定位置 · 保留 36px 圆钮，内部为 20px Orb',20)
for row,(label,dark,busy,paused) in enumerate([('B1 空闲：原发送箭头',False,False,False),('B2 运行：working Orb 三帧；点击仍为停止',False,True,False),('B3 暗色：浅色圆钮内使用深色 Orb',True,True,False),('B4 减少动态效果：同一静止帧；停止入口保留',False,True,True)]):
 y=140+row*155;text(40,y,label,22)
 for col in range(3):
  x=40+col*410;top=y+40;bg='#1b1b1e' if dark else '#ffffff';ink='#eeeeef' if dark else '#202024'
  draw.rounded_rectangle((x,top,x+380,top+92),radius=20,fill=bg)
  text(x+20,top+34,'工作区',18,ink)
  cx=x+324;cy=top+46;draw.ellipse((cx-18,cy-18,cx+18,cy+18),fill=ink)
  if not busy:
   draw.line((cx,cy+6,cx,cy-7),fill=bg,width=2);draw.line((cx-5,cy-2,cx,cy-7,cx+5,cy-2),fill=bg,width=2)
  else:
   phase=0.5 if paused else col*0.7
   for band in range(3):
    for dot in range(12):
     a=dot*math.pi/6+phase+band*0.3;r=5+band*1.8
     px=cx+r*math.cos(a);py=cy+0.6*r*math.sin(a)+2*(band-1)
     draw.ellipse((px-.7,py-.7,px+.7,py+.7),fill=bg)
  draw.line((x+354,cy-2,x+359,cy+3,x+364,cy-2),fill=ink,width=1)
text(40,778,'有草稿时沿用原发送行为；停止 / 发送无障碍名称和键盘路径不变。段头不添加 Orb。',19)
img.save(root/'draft-v2.png')
