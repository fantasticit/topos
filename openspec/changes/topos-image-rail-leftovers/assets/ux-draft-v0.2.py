from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


out = Path(__file__).with_suffix('.png')
image = Image.new('RGB', (1600, 960), '#11161e')
draw = ImageDraw.Draw(image)
font_path = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf'
title_font = ImageFont.truetype(font_path, 32)
body_font = ImageFont.truetype(font_path, 23)
small_font = ImageFont.truetype(font_path, 19)


def text(x, y, value, color='#e7edf4', font=body_font):
    draw.text((x, y), value, fill=color, font=font)


def panel(x, y, width, height, heading):
    draw.rounded_rectangle((x, y, x + width, y + height), radius=16,
                           fill='#1c2530', outline='#3e4b59', width=2)
    text(x + 24, y + 20, heading, font=body_font)


def file_row(x, y, width, name, blocked=False):
    draw.rounded_rectangle((x, y, x + width, y + 64), radius=9,
                           fill='#293441', outline='#64809b', width=2)
    text(x + 16, y + 16, name, font=small_font)
    text(x + width - 95, y + 16, '打开', font=small_font)
    if blocked:
        draw.ellipse((x + width - 64, y + 14, x + width - 24, y + 54),
                     fill='#f3f6fa', outline='#5c7188')
        text(x + width - 54, y + 16, '›', color='#182431', font=body_font)


def image_tile(x, y, label):
    draw.rounded_rectangle((x, y, x + 170, y + 105), radius=9,
                           fill='#334456', outline='#66809b', width=2)
    text(x + 22, y + 32, label, font=small_font)


text(36, 22, 'UX-D · 图片与文件行局部修订 · v0.2 · 2026-11-02', font=title_font)
text(36, 76, '全为文件行：纵向堆叠；混排：保持可读；端点：焦点落到可操作控件', font=small_font)

panel(35, 130, 730, 370, '当前问题态 · 全为文件行')
file_row(60, 205, 645, '图片文件 01.png', blocked=True)
text(61, 290, '横向滚动后才能看到下一行，翻页钮盖住行尾操作',
     color='#f5b6a8', font=small_font)
draw.line((60, 340, 705, 340), fill='#66809b', width=3)
text(61, 363, '图片文件 02.png →', font=small_font)

panel(795, 130, 770, 370, '目标状态 · 全为文件行')
file_row(820, 205, 700, '图片文件 01.png')
file_row(820, 282, 700, '图片文件 02.png')
file_row(820, 359, 700, '图片文件 03.png')
text(820, 445, '全部可见 · 纵向堆叠 · 无横向滚动及翻页钮',
     color='#a7d8c5', font=small_font)

panel(35, 520, 730, 205, '混排 · 仍为横向轨道')
image_tile(60, 575, '图片 01')
file_row(245, 589, 330, '图片文件 02.png')
image_tile(590, 575, '图片 03')
text(60, 690, '文件行保持可读宽度，行尾操作可用',
     color='#a7d8c5', font=small_font)

panel(795, 520, 770, 205, '端点与窗口放大 · 焦点路径')
text(820, 590, '向右翻到末端 → 对侧钮挂载后聚焦「向左」', font=small_font)
text(820, 630, '减少动态效果：一次到头，落点相同', font=small_font)
text(820, 670, '窗口放大、两钮消失 → 聚焦第一张图', font=small_font)

panel(35, 745, 1530, 175, '交互约定')
text(60, 805, '缩略图加载、失败与取消查看沿用既有路径；文件行保持原有打开动作。', font=small_font)
text(60, 849, '键盘焦点须可见；轨道若接受程序焦点，也须显示焦点环。亮暗主题与窄窗口均需验收。', font=small_font)

image.save(out)
