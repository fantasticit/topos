"""R36 事前初稿；颜色从既有生成 token 读取，版本号为示意。"""
from pathlib import Path
import colorsys
import re
from PIL import Image, ImageDraw, ImageFont
root = Path.cwd()
out = Path(__file__).parent
palette = (root / 'packages/topos-app/src/shared/theme/palette.generated.css').read_text()
font_path = str(root / 'packages/topos-app/src/assets/meyli/fonts/NotoSansSC-Variable.ttf')
font = lambda size: ImageFont.truetype(font_path, size)
icon = Image.open(root / 'packages/topos-app/src/assets/meyli/meyli-app-icon-128.png').convert('RGBA')

def render(scheme, narrow=False, motion=False):
    section = palette.split(":root[data-scheme='dark']")[1] if scheme == 'dark' else palette.split(":root[data-scheme='dark']")[0]
    def color(name):
        raw = re.search(r'--' + name + r': ([\d.]+) ([\d.]+)% ([\d.]+)%;', section)
        h, s, l = map(float, raw.groups())
        return tuple(round(x * 255) for x in colorsys.hls_to_rgb(h/360, l/100, s/100))
    bg, fg, card, sub = [color(x) for x in ['background','foreground','card','subtle']]
    image = Image.new('RGB', (1050, 790 if motion else 640), bg)
    d = ImageDraw.Draw(image)
    d.text((24,18), f'R36 · 2026-12-01 · 事前初稿 v1 · {scheme}', font=font(22), fill=fg)
    def panel(x,y,width,visible=True,offset=0):
        d.rounded_rectangle((x,y,x+width,y+480),12,fill=card,outline=color('border'))
        d.text((x+16,y+18),'任务',font=font(18),fill=fg)
        for i in range(4):
            d.line((x+18,y+70+i*30,x+width-22,y+70+i*30),fill=color('border'),width=3)
        if visible:
            cy = y+224+offset
            d.rounded_rectangle((x+12,cy,x+width-12,cy+232),12,fill=bg,outline=color('border'))
            image.paste(icon.resize((36,36)),(x+28,cy+16),icon.resize((36,36)))
            d.text((x+width-38,cy+8),'×',font=font(26),fill=sub)
            d.text((x+28,cy+65),'已更新到 0.1.150',font=font(18),fill=fg,stroke_width=0)
            d.text((x+28,cy+97),'重启以应用更新',font=font(15),fill=sub)
            d.text((x+28,cy+130),'查看更新公告',font=font(15),fill=fg)
            d.line((x+28,cy+152,x+118,cy+152),fill=fg)
            d.rounded_rectangle((x+26,cy+174,x+width-26,cy+214),8,fill=fg)
            d.text((x+width/2-36,cy+182),'立即重启',font=font(18),fill=bg)
    if motion:
        for i,(label,visible,offset) in enumerate([('出现前 / 退出后',False,0),('出现 90ms / 消失 80ms',True,4),('出现 180ms / 消失前',True,0)]):
            x=24+i*340
            d.text((x,66),label,font=font(18),fill=fg)
            panel(x,106,300,visible,offset)
        d.text((24,615),'进入：向上 8px，180ms，(.2,0,0,1)；退出：向下 8px，160ms，(.4,0,1,1)。',font=font(18),fill=fg)
        d.text((24,657),'减少动态效果：直接出现 / 移除；独立卡片边界保留状态归属，不补间、不位移。',font=font(18),fill=fg)
    else:
        panel(24,90,224 if narrow else 260)
        d.text((330,100),'关于',font=font(28),fill=fg)
        d.text((330,178),'自动更新',font=font(20),fill=fg)
        d.rounded_rectangle((820,176,870,204),14,fill=fg)
        d.ellipse((846,180,866,200),fill=card)
        d.text((330,270),'卡片位于侧栏底部的文档流中；任务列表独立滚动。',font=font(18),fill=sub)
        d.text((330,312),'后台检查、下载和失败均不额外显示文字。',font=font(18),fill=sub)
        d.text((330,354),'窄窗保持侧栏内完整换行；关闭后焦点返回设置入口。',font=font(18),fill=sub)
    name = 'motion' if motion else ('narrow' if narrow else scheme)
    image.save(out / f'r36-{name}.png')
render('light')
render('dark')
render('light', narrow=True)
render('light', motion=True)
