from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

TITLE = '归档任务滚动布局'
ROWS = ['已归档任务', '搜索已归档任务             当前工作区              已列出 9 个     全部删除', '任务 A                                               恢复', '任务 B                                               恢复', '↓ 滚动后工具条随页面离开，任务行完整显示']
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


if __name__ == '__main__':
    render()
