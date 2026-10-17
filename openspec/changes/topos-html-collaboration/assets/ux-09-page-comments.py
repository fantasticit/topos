from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).parent
FONT = '/System/Library/Fonts/STHeiti Medium.ttc'


def label(draw, x, y, value, size=17, color='#202124'):
    draw.text((x, y), value, font=ImageFont.truetype(FONT, size), fill=color)


def box(draw, rect, fill, border='#d9dce2', radius=10):
    draw.rounded_rectangle(rect, radius=radius, fill=fill, outline=border, width=1)


def draft(name, dark=False, narrow=False):
    width, height = (430, 900) if narrow else (1440, 900)
    bg = '#18181b' if dark else '#f7f7f9'
    panel = '#242429' if dark else '#ffffff'
    ink = '#f4f4f5' if dark else '#202124'
    muted = '#a7a7b0' if dark else '#70747c'
    line = '#494951' if dark else '#d9dce2'
    accent = '#aaa5ff' if dark else '#635bdf'
    image = Image.new('RGB', (width, height), bg)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, width, 90), fill=panel)
    draw.line((0, 89, width, 89), fill=line)
    label(draw, 28, 18, '‹  协作页面', 15, muted)
    label(draw, 28, 47, '运营总览仪表盘.html', 20, ink)
    if narrow:
        label(draw, 28, 106, '版本 1 · 在线 2', 13, muted)
        box(draw, (28, 142, 180, 182), panel, line, 8)
        label(draw, 47, 151, '退出评论模式', 14, ink)
        box(draw, (196, 142, 402, 182), panel, line, 8)
        label(draw, 228, 151, '查看评论（2）', 14, ink)
        preview = (20, 208, 410, 780)
    else:
        label(draw, 1010, 31, '版本 1 · 在线 2', 14, muted)
        box(draw, (28, 112, 174, 154), panel, line, 8)
        label(draw, 47, 121, '退出评论模式', 14, ink)
        label(draw, 190, 124, '选择页面内容后添加评论；Esc 取消选区。', 14, muted)
        preview = (28, 178, 1010, 860)
    box(draw, preview, panel, line, 12)
    px, py, right, _ = preview
    label(draw, px + 28, py + 28, '运营总览', 28, ink)
    label(draw, px + 28, py + 76, '北岭云 · 企业协作版 · 全部区域', 15, muted)
    inner_right = right - 28
    box(draw, (px + 26, py + 128, inner_right, py + 300), panel, accent, 10)
    draw.rounded_rectangle((px + 26, py + 128, inner_right, py + 300), radius=10, outline=accent, width=3)
    label(draw, px + 48, py + 151, '经常性收入趋势', 19, ink)
    label(draw, px + 48, py + 192, 'MRR · 近 12 个月 · 单位万元', 15, muted)
    draw.line((px + 48, py + 250, inner_right - 30, py + 250), fill=accent, width=3)
    plus_x = min(inner_right - 42, width - 62)
    box(draw, (plus_x, py + 110, plus_x + 36, py + 146), accent, accent, 18)
    label(draw, plus_x + 10, py + 112, '+', 23, '#ffffff' if not dark else '#18181b')
    label(draw, px + 28, py + 337, '试用转化漏斗', 20, ink)
    label(draw, px + 28, py + 381, '访问  →  注册  →  激活  →  试用  →  付费', 14, muted)
    if narrow:
        label(draw, 28, 806, '评论详情打开时占满此区域，并提供“返回页面”。', 13, muted)
    else:
        side = (1028, 178, 1412, 860)
        box(draw, side, panel, line, 12)
        label(draw, 1054, 202, '评论', 22, ink)
        label(draw, 1054, 243, '已选：经常性收入趋势', 14, accent)
        box(draw, (1054, 281, 1386, 405), bg, line, 8)
        label(draw, 1070, 299, '这条趋势图请补充同比说明。', 16, ink)
        label(draw, 1070, 366, '查看位置  ·  标记已解决', 13, accent)
        box(draw, (1054, 431, 1386, 555), bg, line, 8)
        label(draw, 1070, 450, '新评论', 16, ink)
        label(draw, 1070, 484, '针对选中的页面区域输入意见…', 14, muted)
        box(draw, (1250, 576, 1386, 616), accent, accent, 8)
        label(draw, 1278, 585, '发表评论', 14, '#ffffff' if not dark else '#18181b')
    image.save(ROOT / name)


draft('ux-09-comment-selection-light.png')
draft('ux-10-comment-selection-dark.png', dark=True)
draft('ux-11-comment-selection-narrow.png', narrow=True)
