from PIL import Image, ImageDraw, ImageFont, ImageFilter
from pathlib import Path
import math

ROOT = Path(__file__).parent
font = '/System/Library/Fonts/STHeiti Light.ttc'
img = Image.new('RGB', (1440, 1040), '#ececee')
draw = ImageDraw.Draw(img)
def text(x, y, s, size=22, color='#27272a'):
    draw.text((x,y), s, font=ImageFont.truetype(font,size), fill=color)
text(48, 28, '输入框沿边流光 · UX 初稿 v1', 34)
text(48, 80, '2026-11-18 · 保留现有输入、附件和工具栏 · 示意数据', 20)
colors=['#ed6599','#5b9cf5','#66c399','#ac88e7','#eaae65']
for row,(label,dark,phase) in enumerate([
    ('S1 空闲 · 中性静态边框',False,-1),
    ('S2 聚焦 / 生成回复 · 三帧流光',False,0),
    ('S3 暗色聚焦 · 同一圆角与内容层级',True,1),
    ('S4 减少动态效果 · 静态边框与键盘焦点',False,-1),
]):
    top=140+row*212
    text(48,top,label,23)
    for col in range(3):
        x=48+col*460; y=top+44; w=428; h=142
        bg='#202023' if dark else '#fafafa'; fg='#eeeeef' if dark else '#27272a'
        draw.rounded_rectangle((x,y,x+w,y+h),radius=24,fill=bg,outline='#53535b' if dark else '#c9c9ce',width=1)
        if phase>=0:
            layer=Image.new('RGBA',img.size); ld=ImageDraw.Draw(layer)
            for step in range(180):
                angle=(step+col*60+phase*30)*math.pi/90
                px=x+w/2+(w/2-1)*math.cos(angle); py=y+h/2+(h/2-1)*math.sin(angle)
                if step%180<54:
                    ld.ellipse((px-2,py-2,px+2,py+2),fill=colors[(step//12)%5])
            img.paste(Image.alpha_composite(img.convert('RGBA'),layer.filter(ImageFilter.GaussianBlur(3))).convert('RGB'))
            draw=ImageDraw.Draw(img)
        text(x+18,y+18,'整理工作区中的配置与说明',19,fg)
        text(x+18,y+91,'+   工作区   权限',17,fg)
        draw.ellipse((x+w-48,y+91,x+w-18,y+121),fill=fg)
        text(x+w-41,y+90,'↑',20,bg)
        if phase>=0: text(x+178,y+91,f't{col} · {col*0.65:.2f}s',15,fg)
text(48,1000,'窄窗：宽度随现有输入坞收缩；流光不截断菜单，不遮挡输入。停止 / 发送状态仍由原按钮表达。',19)
img.save(ROOT/'draft-v1.png')
