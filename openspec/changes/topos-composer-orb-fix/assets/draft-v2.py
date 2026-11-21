from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import json, subprocess
root=Path(__file__).parent
row=next(r for r in json.loads(subprocess.check_output(['node',str(root/'draft-source.mjs')])) if r['state']=='solving')
S=4; im=Image.new('RGB',(960*S,480*S),'#ececef');d=ImageDraw.Draw(im)
font='/System/Library/Fonts/STHeiti Light.ttc'
def text(x,y,t,n=18):d.text((x*S,y*S),t,font=ImageFont.truetype(font,n*S),fill='#27272a')
text(28,18,'Solving 固定球形粒子 · v2 设计初稿',28)
text(28,62,'2026-11-20 · 用户图2为视觉基准；忙碌统一 Solving；无实心圆底与外圈脉冲')
for k,(bg,fg,label) in enumerate([('#19191b',235,'深色主题'),('#ffffff',32,'浅色主题')]):
 y=112+k*170;text(28,y,label)
 for j,f in enumerate(row['frames']):
  x=200+j*245;d.rounded_rectangle((x*S,y*S,(x+210)*S,(y+142)*S),radius=18*S,fill=bg)
  for cx,cy,size in [(x+43,y+66,32),(x+142,y+66,108)]:
   for q in f['dots']:
    px=cx-size/2+q['x']*size/64;py=cy-size/2+q['y']*size/64;r=q['r']*size/64
    base=25 if k==0 else 255;a=q.get('a',1);v=round(base+(fg-base)*a)
    d.ellipse(((px-r)*S,(py-r)*S,(px+r)*S,(py+r)*S),fill=(v,v,v))
  text(x+30,y+148,'t='+str(j*0.5)+'s',14)
text(28,455,'左：32px 实际尺寸；右：放大核对形态。等待/减少动态效果冻结；结束恢复发送。',16)
im.resize((960,480),Image.Resampling.LANCZOS).save(root/'draft-v2.png')
