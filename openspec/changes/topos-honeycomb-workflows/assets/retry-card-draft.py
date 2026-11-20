from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

# 局部状态初稿，按同一张成员卡的三个时刻排列。
font = '/System/Library/Fonts/Hiragino Sans GB.ttc'
image = Image.new('RGB', (820, 590), '#f5f6f8')
draw = ImageDraw.Draw(image)


def label(position, text, size, color):
    draw.text(position, text, font=ImageFont.truetype(font, size), fill=color)


label((32, 20), '同一工作项的补跑状态', 29, '#18191d')
label((32, 62), '局部设计 · 各行代表不同时间', 17, '#505663')
states = (
    ('首次交付', '失败', '#b03443', '交付资料不完整。请重开原工作项。'),
    ('重开后', '运行中', '#5a46a0', '核对证据'),
    ('补跑完成及回放', '已完成', '#167044', '已补齐证据，可交给汇总组。'),
)
for index, (phase, status, tone, message) in enumerate(states):
    y = 108 + 155 * index
    label((32, y + 7), phase, 18, '#505663')
    draw.rounded_rectangle((230, y, 786, y + 117), 15, '#ffffff', '#d9dce2', 1)
    label((252, y + 18), '核对组', 23, '#18191d')
    label((625, y + 21), status, 19, tone)
    label((252, y + 65), message, 20, '#333744')

image.save(Path(__file__).with_suffix('.png'))

# 活动面板继续使用当前的一行状态和原提示位置。
image = Image.new('RGB', (820, 360), '#f5f6f8')
draw = ImageDraw.Draw(image)
label((32, 24), '汇总成员等待失败的前置', 29, '#18191d')
label((32, 66), '活动面板 · 提示位置示意', 17, '#505663')
draw.rounded_rectangle((32, 108, 785, 310), 15, '#ffffff', '#d9dce2', 1)
label((53, 124), '汇总组', 23, '#18191d')
label((605, 127), '前置已中止', 19, '#a72d3c')
label((53, 170), '等待资质核对结果', 19, '#505663')
label((53, 228), '请在对话中重开前置工作项，或请主理人检查依赖。', 19, '#333744')
image.save(Path(__file__).with_name('dependency-hint-draft.png'))
