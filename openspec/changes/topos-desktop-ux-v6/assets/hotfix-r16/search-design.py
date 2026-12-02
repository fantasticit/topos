"""共享搜索修复前交互结构稿。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Songti.ttc', 21)
for scheme, bg, fg, surface in [('light','#f4f5ef','#252a22','#fdfdf8'),('dark','#202820','#e3e9df','#30382e')]:
    image = Image.new('RGB', (1000,360), bg)
    draw = ImageDraw.Draw(image)
    draw.text((24,20),'共享页头搜索 · 104追加 · 实施前结构稿',font=font,fill=fg)
    for y, label in [(90,'收起'),(166,'展开·空值'),(242,'展开·筛选中')]:
        draw.text((24,y),label,font=font,fill=fg)
        draw.ellipse((220,y,242,y+22),outline=fg,width=2)
        draw.line((239,y+20,247,y+29),fill=fg,width=2)
        if y > 90:
            draw.rounded_rectangle((266,y-8,506,y+32),20,fill=surface,outline=fg)
            draw.text((280,y-2),'搜索内容' if y > 166 else '',font=font,fill=fg)
            draw.line((478,y+3,491,y+16),fill=fg,width=2)
            draw.line((491,y+3,478,y+16),fill=fg,width=2)
    draw.text((550,100),'展开即聚焦；240px，可随页头收缩',font=font,fill=fg)
    draw.text((550,166),'Esc / × / 放大镜：清空并收起',font=font,fill=fg)
    draw.text((550,232),'外部失焦：空值收起，有值保留',font=font,fill=fg)
    image.save(Path(__file__).with_name(f'search-{scheme}.png'))
