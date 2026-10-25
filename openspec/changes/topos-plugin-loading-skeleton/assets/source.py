from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

TITLE = '插件页面固定加载骨架'
ROWS = ['页面标题位置  ▰▰▰▰', '▰▰▰▰▰▰▰▰▰▰', '▰▰▰▰▰▰      ▰▰▰▰▰▰', '▰▰▰▰▰▰▰▰▰▰', '加载完成后一次显示完整页面']
FONT = '/System/Library/Fonts/Hiragino Sans GB.ttc'


def render():
    image = Image.new('RGB', (1200, 680), '#e9edf2')
    draw = ImageDraw.Draw(image)
    font = lambda size: ImageFont.truetype(FONT, size)
    draw.rounded_rectangle((48, 52, 1152, 628), radius=22, fill='#ffffff', outline='#cdd5df', width=2)
    draw.text((86, 86), TITLE, font=font(30), fill='#1c2636')
    draw.line((86, 144, 1114, 144), fill='#d5dce5', width=2)
    for index, row in enumerate(ROWS):
        y = 177 + index * 78
        draw.rounded_rectangle((86, y, 1114, y + 60), radius=12, fill='#f5f7fa', outline='#dce2ea', width=1)
        draw.text((108, y + 14), row, font=font(20), fill='#38475d')
    image.save(Path(__file__).with_name('draft-v1.png'))


def render_v2():
    image = Image.new('RGB', (1200, 680), '#e9edf2')
    draw = ImageDraw.Draw(image)
    font = lambda size: ImageFont.truetype(FONT, size)
    draw.text((48, 36), '插件页面加载态  审查后修订 v2', font=font(30), fill='#1c2636')
    draw.text((48, 84), '页面与紧凑浮层分别保持稳定尺寸', font=font(21), fill='#526174')

    draw.rounded_rectangle((48, 136, 858, 594), radius=20, fill='#000000')
    draw.text((80, 164), '页面加载中', font=font(18), fill='#c9c9cd')
    draw.text((80, 212), '正在加载界面…', font=font(21), fill='#e4e4e6')
    for top, width in [(266, 710), (310, 520), (354, 710), (398, 710)]:
        draw.rounded_rectangle((80, top, 80 + width, top + 19), radius=9, fill='#49494d')
    draw.text((80, 534), '首批请求结算后一次显示内容', font=font(18), fill='#b7b7bd')

    draw.rounded_rectangle((890, 136, 1152, 290), radius=20, fill='#000000')
    draw.text((914, 164), '紧凑浮层', font=font(18), fill='#c9c9cd')
    draw.rounded_rectangle((908, 212, 1134, 276), radius=12, fill='#171719')
    draw.text((924, 231), '正在加载界面…', font=font(18), fill='#e4e4e6')
    draw.text((890, 321), '64px 预留高度', font=font(18), fill='#526174')
    image.save(Path(__file__).with_name('draft-v2.png'))


if __name__ == '__main__':
    render()
    render_v2()
