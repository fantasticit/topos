from pathlib import Path
from PIL import Image, ImageDraw, ImageFont


OUTPUT = Path(__file__).with_name('toolbar-fit-v0.2.png')
FONT_PATH = '/System/Library/Fonts/Hiragino Sans GB.ttc'
image = Image.new('RGB', (1400, 1160), '#17191e')
draw = ImageDraw.Draw(image)
title_font = ImageFont.truetype(FONT_PATH, 28)
body_font = ImageFont.truetype(FONT_PATH, 18)
small_font = ImageFont.truetype(FONT_PATH, 15)


def text(x, y, value, color='#e9ebef', font=body_font):
    draw.text((x, y), value, fill=color, font=font)


def icon(x, y, kind, color='#dce0e9'):
    if kind == 'plus':
        draw.line((x + 7, y, x + 7, y + 14), fill=color, width=2)
        draw.line((x, y + 7, x + 14, y + 7), fill=color, width=2)
    elif kind == 'file':
        draw.rounded_rectangle((x + 2, y, x + 13, y + 15), radius=2, outline=color, width=2)
        draw.line((x + 5, y + 5, x + 10, y + 5), fill=color, width=2)
    elif kind == 'grid':
        for dx in (1, 9):
            for dy in (1, 9):
                draw.rectangle((x + dx, y + dy, x + dx + 4, y + dy + 4), outline=color, width=1)
    elif kind == 'shield':
        draw.polygon((x + 7, y, x + 14, y + 3, x + 12, y + 11, x + 7, y + 15, x + 2, y + 11, x, y + 3), outline=color)
    elif kind == 'spark':
        draw.line((x + 7, y, x + 7, y + 15), fill=color, width=2)
        draw.line((x, y + 7, x + 14, y + 7), fill=color, width=2)
        draw.line((x + 2, y + 2, x + 12, y + 12), fill=color, width=1)
    elif kind == 'arrow':
        draw.line((x + 7, y + 14, x + 7, y), fill=color, width=2)
        draw.line((x + 2, y + 5, x + 7, y, x + 12, y + 5), fill=color, width=2)
    elif kind == 'chevron':
        draw.line((x + 1, y + 5, x + 7, y + 11, x + 13, y + 5), fill=color, width=2)


def button(x, y, width, label='', kind=None, accent=False, clipped=False):
    fill = '#dce2ef' if accent else '#343842'
    ink = '#20242c' if accent else '#e9ebef'
    draw.rounded_rectangle((x, y, x + width, y + 36), radius=9, fill=fill)
    if kind:
        icon(x + 11, y + 10, kind, ink)
    if label:
        start = x + (33 if kind else 11)
        text(start, y + 7, label, ink, small_font)
    if clipped:
        draw.line((x + width - 15, y + 8, x + width - 15, y + 28), fill=fill, width=4)
        text(x + width - 26, y + 6, '…', ink, small_font)
    return x + width + 5


def composer(x, y, width, fit):
    height = 123 if fit == 'wrapped' else 82
    draw.rounded_rectangle((x, y, x + width, y + height), radius=17, fill='#272a32', outline='#555b67', width=2)
    text(x + 20, y + 11, '输入消息…', '#a6abb7', small_font)
    row = y + 41
    left = x + 18
    left = button(left, row, 36, kind='plus')
    left = button(left, row, 36, kind='file')
    compact = fit != 'full'
    left = button(left, row, 108 if not compact else 36, '' if compact else '示例工作区', 'grid')
    left = button(left, row, 94 if not compact else 36, '' if compact else '完全访问', 'shield')
    chip_width = 130 if fit in ('full', 'icons') else 96
    left = button(left, row, chip_width, '示例专家小组' if chip_width == 130 else '示例专家…', clipped=chip_width == 96)
    if fit == 'wrapped':
        right = x + 18
        second = row + 41
    else:
        widths = {'full': 235, 'icons': 201, 'tight': 186}
        right = x + width - widths[fit] - 17
        second = row
    right = button(right, second, 92 if fit in ('full', 'icons') else 69,
                   'gpt-5' if fit in ('full', 'icons') else 'long…',
                   clipped=fit in ('tight', 'wrapped'))
    right = button(right, second, 72 if fit == 'full' else 36,
                   '思考' if fit == 'full' else '', 'spark')
    right = button(right, second, 36, kind='arrow', accent=True)
    button(right, second, 30, kind='chevron')
    return height


cards = [
    ('完整档 · full', '短模型名与完整标签同时可见；芯片名字完整。', 860, 'full'),
    ('图标档 · icons', '工作区、权限、思考只显示图标；读屏名称保留，芯片名字完整。', 680, 'icons'),
    ('紧凑档 · tight', '芯片至多 96px，模型名可省略；各固定操作仍可点击。', 530, 'tight'),
    ('折行档 · wrapped', '紧凑档的最低热区也放不下时，模型到第二行；高度随之增加。', 420, 'wrapped'),
]

text(54, 35, 'UX-01 · 输入框工具栏四档初稿 v0.2', font=title_font)
text(54, 78, '局部目标态 · 暗色主题示意 · 2026-11-02 · 非实现验收', '#a6abb7', small_font)

for index, (heading, description, width, fit) in enumerate(cards):
    top = 126 + index * 250
    draw.rounded_rectangle((54, top, 1346, top + 224), radius=16, fill='#20232a', outline='#3d424d', width=1)
    text(78, top + 17, heading, font=body_font)
    text(78, top + 51, description, '#acb2bf', small_font)
    composer(78, top + 88, width, fit)
    if fit == 'wrapped':
        text(78 + width + 25, top + 131, '右组下移', '#aeb9cb', small_font)
    else:
        text(78 + width + 25, top + 131, '单行', '#aeb9cb', small_font)

text(54, 1131, '选档只看当前内容与可用宽度；画幅宽度是示意，不是固定断点。', '#a6abb7', small_font)
image.save(OUTPUT)
