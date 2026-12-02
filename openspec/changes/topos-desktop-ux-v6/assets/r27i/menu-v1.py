from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
out=Path('openspec/changes/topos-desktop-ux-v6/assets/r27i')
font='/System/Library/Fonts/Supplemental/Arial Unicode.ttf'
def f(n):return ImageFont.truetype(font,n)
im=Image.new('RGB',(1100,650),'#eee'); d=ImageDraw.Draw(im)
for x,bg,fg,muted,hover in [(24,'#fff','#222','#626262','#ededed'),(570,'#1e1e1e','#eee','#aaa','#323232')]:
 d.rounded_rectangle((x,20,x+506,626),16,fill=bg)
 def t(y,s,size=18,color=None):d.text((x+24,y),s,font=f(size),fill=color or fg)
 t(40,'R27i · 模型选择 / 事前设计 v1',20)
 t(88,'搜索模型…',16,muted);t(128,'全部       支持思考       图像输入',16)
 t(181,'深度求索',16,muted)
 d.rounded_rectangle((x+12,215,x+494,279),8,fill=hover)
 t(223,'DeepSeek-V4.1-Flash');t(249,'1.05M · 思考',14,muted)
 d.line([(x+454,246),(x+460,252),(x+472,239)],fill=fg,width=2)
 t(291,'DeepSeek-V4-Pro');t(317,'1.05M · 思考',14,muted)
 t(373,'思考档位',16,muted);t(410,'默认      低      中      高',18)
 t(474,'模型设置',18)
 t(537,'工具行：+  工作区  权限  模型 · 高  ◯  发送',14)
 t(576,'无思考模型：隐藏档位及简记，不发送思考参数',14,muted)
im.save(out/'menu-v1.png')
