"""连接恢复流程事前结构稿 v1；不包含真实账号或凭据。"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent
FONT = '/System/Library/Fonts/STHeiti Light.ttc'
image = Image.new('RGB', (1740, 780), '#ecefe9')
draw = ImageDraw.Draw(image)


def text(x, y, value, size=23, color='#202823'):
    draw.text((x, y), value, font=ImageFont.truetype(FONT, size), fill=color)


def button(x, y, label, dark=False, primary=False, width=180):
    fill = '#e6eaE5' if dark and primary else '#2e4939' if primary else '#333b34' if dark else '#e8ece7'
    foreground = '#171d19' if dark and primary else '#ffffff' if primary else '#e6eae5' if dark else '#202823'
    draw.rounded_rectangle((x, y, x + width, y + 48), radius=12, fill=fill)
    text(x + 18, y + 12, label, 21, foreground)


text(36, 30, '连接操作恢复路径 · v1 · 设计初稿（非实现截图）', 30)
panels = [(32, False), (608, True), (1184, False)]
for x, dark in panels:
    draw.rounded_rectangle((x, 100, x + 524, 736), radius=16, fill='#171d19' if dark else '#ffffff')

text(58, 126, 'S1  唯一配置入口', 26)
text(58, 194, '消息通道', 30)
text(58, 250, '未连接', 22)
text(58, 300, '此连接需要在配置页完成授权。', 22)
button(58, 360, '配置连接', primary=True)
text(58, 452, '点击后直接进入已有配置页', 22)
text(58, 493, '沿用该页的扫码与返回流程', 22)
text(58, 632, '不打开无效的确认弹窗', 22)

foreground = '#e6eae5'
text(634, 126, 'S2  连接未完成', 26, foreground)
text(634, 194, '连接消息通道', 30, foreground)
text(634, 264, '连接未完成，请检查配置后重试。', 22, foreground)
text(634, 312, '具体原因保留在当前弹窗。', 22, foreground)
button(634, 400, '打开连接设置', dark=True, primary=True, width=220)
button(634, 490, '取消', dark=True)
button(834, 490, '重试连接', dark=True)
text(634, 632, '不关闭弹窗，不显示成功', 22, foreground)

text(1210, 126, 'S3  多配置入口 / 窄窗', 25)
text(1210, 194, '选择配置入口', 30)
text(1210, 256, '需要进一步配置才能完成连接。', 22)
button(1210, 332, '连接设置甲', width=250)
button(1210, 400, '连接设置乙', width=250)
button(1210, 490, '取消')
text(1210, 596, '长原因与动作允许换行', 22)
text(1210, 637, 'Tab 可达，不自动选择目标', 22)

image.save(ROOT / 'connection-flow-draft.png')
