"""日历风格适配初稿，可重复生成；示例事项均为虚构。"""
from pathlib import Path
import calendar
import sys
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent
VERSION = int(sys.argv[1]) if len(sys.argv) > 1 else 2
FONT = Path('C:/Windows/Fonts/msyh.ttc')
BOLD = Path('C:/Windows/Fonts/msyhbd.ttc')

def render(width, dark):
    narrow = width < 600
    height = 940 if narrow else 850
    bg, panel, text, subtle, border = ('#19191c', '#232326', '#eeeeef', '#9b9ba3', '#37373d') if dark else ('#fafafa', '#f0f0f2', '#252529', '#777780', '#dddddf')
    image = Image.new('RGB', (width, height), bg)
    draw = ImageDraw.Draw(image)
    def label(x, y, value, size=14, bold=False, color=None):
        font = ImageFont.truetype(str(BOLD if bold else FONT), size)
        draw.text((x, y), value, fill=color or text, font=font)
    def button(x, y, value, primary=False, size=14):
        font = ImageFont.truetype(str(FONT), size)
        length = int(draw.textlength(value, font=font)) + 24
        draw.rounded_rectangle((x, y, x+length, y+30), radius=8, fill=text if primary else bg, outline=None if primary else border)
        label(x+12, y+5, value, size, color=bg if primary else text)
        return length
    left = 20 if narrow else 246
    right = width - (20 if narrow else 40)
    if not narrow:
        draw.rectangle((0, 0, 198, height), fill=panel)
        label(26, 28, '小搭', 24, True)
        for i, name in enumerate(['新建任务', '我的文件', '日历', '技能', '插件']):
            y = 110+i*49
            if name == '日历': draw.rounded_rectangle((14,y-8,184,y+31),radius=10,fill=border)
            label(30,y,name,16)
    label(left, 26, '日历', 26, True)
    action_y = 132 if narrow and VERSION == 2 else 80
    tab_y = (80 if VERSION == 2 else 137) if narrow else 88
    action_x = left if narrow else right-280
    used = button(action_x, action_y, '邮箱日历同步')
    used2 = button(action_x+used+8, action_y, '＋ 新建事项', True)
    button(action_x+used+used2+16, action_y, '刷新')
    for x, name in [(left,'月历'),(left+67,'当日'),(left+134,'事项列表')]:
        label(x,tab_y,name,15,color=text if name == '月历' else subtle)
    line_y = 171 if narrow and VERSION == 2 else tab_y+34
    draw.line((left,line_y,right,line_y),fill=border,width=1)
    draw.line((left,tab_y+34,left+30,tab_y+34),fill=text,width=2)
    y = line_y+22
    label(left,y+3,'2026年10月',18,True)
    step = left+148
    button(step,y,'‹');button(step+40,y,'›');button(step+86,y,'回到今天')
    filter_y = y+44 if narrow else y
    filter_x = left if narrow else right-260
    b = button(filter_x,filter_y,'全部状态  ﹀')
    button(filter_x+b+8,filter_y,'AI 日程助手  ﹀')
    grid_y = filter_y+50
    cell_w = (right-left)/7
    cell_h = 100 if narrow else 105
    rows = calendar.Calendar(firstweekday=0).monthdatescalendar(2026,10)
    draw.rounded_rectangle((left,grid_y,right,grid_y+34+cell_h*len(rows)),radius=14,outline=border,width=1)
    for i,name in enumerate('一二三四五六日'):
        label(left+i*cell_w+cell_w/2-7,grid_y+7,name,13,color=subtle)
    for row, dates in enumerate(rows):
        for col, date in enumerate(dates):
            x,y0=left+col*cell_w,grid_y+34+row*cell_h
            if date.day == 26 and date.month == 10:
                draw.rectangle((x+1,y0+1,x+cell_w-1,y0+cell_h-1),fill=panel,outline=subtle)
                draw.ellipse((x+7,y0+7,x+32,y0+32),fill=text)
            draw.line((x,y0,x+cell_w,y0),fill=border)
            if col: draw.line((x,y0,x,y0+cell_h),fill=border)
            label(x+12,y0+9,str(date.day),13,color=bg if date.day==26 and date.month==10 else (text if date.month==10 else subtle))
            events={26:('需求评审','#de8397'),28:('项目进度…','#75a4e2'),30:('资料整理','#66b3a2')}
            if date.month==10 and date.day in events:
                title,color=events[date.day]
                label(x+5,y0+45,('› '+title) if not narrow else title[:3]+'…',12,color=color)
    label(left,height-30,f'A01 · v{VERSION} · 2026-10-26 · 设计初稿（示例事项）',11,color=subtle)
    prefix = 'v2-' if VERSION == 2 else ''
    image.save(ROOT/f'draft-{prefix}{ "dark" if dark else "light" }-{width}.png')

for scheme in [False, True]:
    for width in [1300, 430]: render(width, scheme)
