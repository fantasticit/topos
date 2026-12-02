from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
im = Image.new('RGB', (1000, 470), '#eeeeef')
d = ImageDraw.Draw(im)
f = ImageFont.truetype('/System/Library/Fonts/STHeiti Light.ttc', 18)
s = ImageFont.truetype('/System/Library/Fonts/STHeiti Light.ttc', 14)
d.text((24, 14), 'R27d · 事前设计 · 2026-11-30 · 头部局部 / 2 倍示意', font=f, fill='#202024')
for y, bg, fg, muted, label in [(60,'#ffffff','#202024','#727278','亮色 · 默认'), (180,'#101012','#f0f0f4','#aaaab2','暗色 · 悬停仅前景变色'), (300,'#ffffff','#202024','#727278','窄窗 · 插件停用 / 未安装')]:
 d.rounded_rectangle((24,y,976,y+94),10,fill=bg)
 d.text((42,y+34),label,font=f,fill=fg)
 if y != 300:
  x=800
  d.rectangle((x,y+16,x+64,y+80),outline=muted)
  d.line([(x+14,y+48),(x+24,y+48),(x+30,y+30),(x+38,y+65),(x+44,y+48),(x+52,y+48)],fill=fg if y==180 else muted,width=3)
  if y==180:
   d.rounded_rectangle((760,y+81,885,y+112),5,fill='#f1f1f5'); d.text((804,y+85),'轨迹',font=s,fill='#202024')
 x=888
 d.rounded_rectangle((x+16,y+30,x+48,y+62),3,outline=muted,width=3); d.line((x+37,y+30,x+37,y+62),fill=muted,width=3)
d.text((24,420),'32px 命中区；manifest 图标 / title；Tab → Enter 打开；Esc / 关闭 → 归焦原按钮。',font=s,fill='#202024')
d.text((24,446),'无贡献不占位；不恢复“更多”；沿用当前对话浮层及亮暗主题；无新增运动。',font=s,fill='#202024')
im.save(Path(__file__).with_name('draft.png'))
