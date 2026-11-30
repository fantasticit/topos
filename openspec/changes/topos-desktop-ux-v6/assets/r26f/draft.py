"""事前局部线框图；示意主题、布局与换行规则，不是实现截图。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

image = Image.new('RGB', (1200, 780), '#111317')
draw = ImageDraw.Draw(image)
font_path = '/System/Library/Fonts/STHeiti Light.ttc'

def text(x, y, value, size=19, color='#dce0e5'):
    draw.text((x, y), value, font=ImageFont.truetype(font_path, size), fill=color)

def box(rect, fill='#202329', outline='#4a5059', radius=9):
    draw.rounded_rectangle(rect, radius, fill=fill, outline=outline)

def button(x, y, width, label, primary=False):
    box((x, y, x + width, y + 32), '#376bc7' if primary else '#292e36')
    if label == '↻':
        draw.arc((x + 9, y + 8, x + 23, y + 23), 25, 310, fill='#dce0e5', width=2)
        draw.line((x + 23, y + 7, x + 23, y + 13, x + 17, y + 13), fill='#dce0e5', width=2)
    else:
        text(x + 10, y + 3, label, 16)

def card(x, y, width, narrow=False):
    box((x, y, x + width, y + 294), '#191c21', radius=14)
    text(x + 20, y + 18, 'Codex', 24)
    text(x + 20, y + 53, '尚未检查', 15, '#acb2bd')
    for offset, title, value in [(89, '程序路径', 'codex'), (164, '模型', 'gpt-6-astra')]:
        text(x + 20, y + offset, title, 15, '#acb2bd')
        box((x + 20, y + offset + 25, x + width - 20, y + offset + 57))
        text(x + 30, y + offset + 28, value, 16)
    fy = y + 242
    button(x + 20, fy, 32, '…')
    button(x + 60, fy, 32, '↻')
    button(x + 100, fy, 104, '授权运行')
    button(x + width - 84, fy + (44 if narrow else 0), 64, '保存', True)

text(40, 26, 'R26f · 图154 · 事前初稿 v1', 28)
text(40, 70, '宽窗：自适应网格；底栏左次右主，同高同中线', 20)
card(40, 114, 420)
card(480, 114, 420)
text(40, 442, '窄窗：单列；不足时整组换行，保存仍靠右；反馈另占一行', 20)
box((40, 490, 540, 734), '#191c21', radius=14)
text(60, 508, 'Codex', 24)
button(60, 564, 32, '…')
button(100, 564, 32, '↻')
button(140, 564, 104, '授权运行')
button(456, 564, 64, '保存', True)
text(60, 616, '已保存（仅保存成功后出现）', 16, '#acb2bd')
text(590, 508, '极窄卡片底栏', 22)
button(590, 564, 32, '…')
button(630, 564, 32, '↻')
button(670, 564, 104, '授权运行')
button(710, 608, 64, '保存', True)
text(590, 668, '32px 图标控件；普通授权按钮；不裁切内容', 17)
text(40, 750, '2026-11-29 · 设计示意，非浏览器或桌面验收证据 · 无新增动效', 16)
image.save(Path(__file__).with_name('draft.png'))
