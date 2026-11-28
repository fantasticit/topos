from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
font='/System/Library/Fonts/STHeiti Light.ttc'
image=Image.new('RGB',(1000,620),'white')
d=ImageDraw.Draw(image)
for x,bg,fg,line in [(0,'#f7f9f4','#243429','#d5dbd0'),(500,'#202820','#e5eadf','#475242')]:
 d.rectangle((x,0,x+499,619),fill=bg)
 def label(y,text,size=19):
  d.text((x+28,y),text,font=ImageFont.truetype(font,size),fill=fg)
 label(20,'设计初稿 · 043 / 125 错误分支',17)
 label(62,'所选技能名称',26)
 label(108,'来源名称 · 作者显示名')
 label(146,'版本选择与统计（有真实数据才显示）',15)
 d.line((x+24,190,x+476,190),fill=line)
 label(218,'所选条目的已知简介')
 label(260,'保留列表摘要，长文本自然换行。',17)
 label(304,'技能预览暂时无法读取',21)
 label(348,'显示真实错误原因，并指引重试。',17)
 label(385,'未取得预览时，不提供安装入口。',17)
 d.line((x+24,510,x+476,510),fill=line)
 label(540,'重试预览                          取消',19)
 label(586,'固定页脚 · 正文滚动 · 窄窗全宽',14)
image.save(Path(__file__).with_name('layout-draft.png'))
