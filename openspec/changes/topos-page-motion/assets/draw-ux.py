from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
W,H=1650,1290
im=Image.new('RGB',(W,H),'#f7f8f4');d=ImageDraw.Draw(im)
font='/System/Library/Fonts/Hiragino Sans GB.ttc'
f=lambda size:ImageFont.truetype(font,size)
d.text((40,25),'页面稳定性 · 操作前 / 加载或更新中 / 完成后',font=f(32),fill='#202823')
d.text((40,75),'UX 初稿 v1 · 2026-12-05 · 示意数据 · 沿用现有主题与布局',font=f(19),fill='#58635a')
rows=[('UX-01 任务切换',['任务 A','准备任务 B','任务 B'],['当前正文','保持当前内容，等待目标就绪','直接呈现目标正文与正确位置']),('UX-02 持续输出',['正在处理','正文增长','继续处理'],['当前阅读锚点','跟随或保留锚点在绘制前完成','输入区保持原位']),('UX-03 技能目录',['插件集合','技能目录加载','技能目录'],['选择技能入口','同高度正文占位','结果仅在正文区域滚动']),('UX-04 设置入口',['当前页面','设置加载','设置栏目'],['打开设置','设置外框、返回动作立即可见','栏目正文原位接替占位'])]
for i,(label,titles,notes) in enumerate(rows):
 y=130+i*280;d.text((40,y),label,font=f(22),fill='#202823')
 for j in range(3):
  x=40+j*540;yy=y+38
  d.rounded_rectangle((x,yy,x+510,yy+185),radius=12,fill='#ffffff',outline='#cdd5cd')
  d.rectangle((x+1,yy+1,x+105,yy+183),fill='#edf0e9')
  d.text((x+15,yy+18),'返回' if i==3 and j>0 else '导航',font=f(16),fill='#465747')
  d.text((x+125,yy+15),titles[j],font=f(19),fill='#202823')
  for k in range(3):
   d.rounded_rectangle((x+125,yy+55+k*22,x+450-(k%2)*45,yy+65+k*22),radius=3,fill='#dce3d7' if j==1 else '#bdcbb9')
  if i in [0,1]:d.rounded_rectangle((x+125,yy+140,x+484,yy+169),radius=8,outline='#8d9e88')
  if i==2:d.line((x+480,yy+52,x+480,yy+153),fill='#889b82',width=3)
  d.text((x+4,yy+194),notes[j],font=f(17),fill='#465747')
d.text((40,1260),'正常排版允许响应窄窗；错误、空态、返回与键盘路径保持可用。减少动态效果不使用整页位移。',font=f(17),fill='#58635a')
im.save(Path(__file__).with_name('ux-v1.png'))
