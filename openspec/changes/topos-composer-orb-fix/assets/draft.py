from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import json,subprocess
root=Path(__file__).parent
rows=json.loads(subprocess.check_output(['node',str(root/'draft-source.mjs')]))
S=3; im=Image.new('RGB',(1200*S,830*S),'#efeff2');d=ImageDraw.Draw(im)
font='/System/Library/Fonts/STHeiti Light.ttc'
def text(x,y,t,n=20):d.text((x*S,y*S),t,font=ImageFont.truetype(font,n*S),fill='#27272a')
text(32,22,'按钮 Orb 修正 · 完整预设与真实阶段 v1',30)
text(32,70,'2026-11-20 · 设计初稿 · 保留 36px 按钮；64px 官方几何缩放为 32px',19)
text(32,107,'粒子位置取已安装官方引擎；下列为三帧静态设计，不代表实现已验收。',18)
for y,row in enumerate(rows):
 top=156+y*140;text(32,top,row['state'],23)
 for j,f in enumerate(row['frames']):
  x=220+j*310;cy=top+37
  for theme in range(2):
   cx=x+theme*108;bg=24 if theme==0 else 244
   d.ellipse(((cx-18)*S,(cy-18)*S,(cx+18)*S,(cy+18)*S),fill=(bg,bg,bg))
   for q in f['dots']:
    px=cx-16+q['x']/2;py=cy-16+q['y']/2;r=q['r']/2
    fg=235 if theme==0 else 32;a=q.get('a',1);v=round(bg+(fg-bg)*a)
    d.ellipse(((px-r)*S,(py-r)*S,(px+r)*S,(py+r)*S),fill=(v,v,v))
  text(x-20,cy+35,'t='+str(j*0.5)+'s',16)
text(32,731,'F1：工具 → 新思考 → 新正文；最近有效活动驱动，不被早先工具行锁住。',19)
text(32,765,'F2：同一运行的署名输出参与联动；跨运行仍排除。待确认静止；结束恢复箭头。',19)
im.resize((1200,830),Image.Resampling.LANCZOS).save(root/'draft-v1.png')
