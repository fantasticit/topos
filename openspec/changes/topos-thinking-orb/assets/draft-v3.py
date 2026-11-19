# -*- coding: utf-8 -*-
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import math
root=Path(__file__).parent;img=Image.new('RGB',(1280,1080),'#efeff2');d=ImageDraw.Draw(img);font='/System/Library/Fonts/STHeiti Light.ttc'
def text(x,y,s,size=21,ink='#27272a'):d.text((x,y),s,font=ImageFont.truetype(font,size),fill=ink)
text(40,28,'按钮 Orb · 真实阶段联动 v3',32)
text(40,78,'2026-11-18 · 同一圆钮 · 同一发送 / 停止语义 · 图形仅示意动静态关系',20)
for row,(label,mode,paused) in enumerate([('S1 排队','breathing',False),('S2 思考增量','solving',False),('S3 正文增量','composing',False),('S4 工具准备 / 执行 / 未知阶段','working',False),('S5 等待用户确认','breathing',True),('S6 完成 / 失败 / 取消','arrow',True)]):
 y=136+row*144;text(40,y,label+' → '+mode+(' · 静止' if paused and mode!='arrow' else ''),22)
 for col in range(3):
  x=40+col*410;top=y+38;d.rounded_rectangle((x,top,x+380,top+83),radius=20,fill='#ffffff');text(x+20,top+28,'工作区',18)
  cx=x+326;cy=top+42;d.ellipse((cx-18,cy-18,cx+18,cy+18),fill='#202024')
  if mode=='arrow':
   d.line((cx,cy+6,cx,cy-7),fill='#ffffff',width=2);d.line((cx-5,cy-2,cx,cy-7,cx+5,cy-2),fill='#ffffff',width=2)
  else:
   phase=0.5 if paused else col*0.8
   for k in range(24):
    a=k*math.pi/12+phase;r=7+math.sin(k*2+phase)
    px=cx+r*math.cos(a);py=cy+0.7*r*math.sin(a)
    d.ellipse((px-.65,py-.65,px+.65,py+.65),fill='#ffffff')
  text(x+258,top+32,'t'+str(col),15)
text(40,1028,'缺少当前运行标识时回退 working；只看本会话、本次运行、尚未结束的原生思考 / 正文 / 工具行。',18)
img.save(root/'draft-v3.png')
