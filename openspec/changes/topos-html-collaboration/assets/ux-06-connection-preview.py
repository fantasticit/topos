from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).parent
FONT = '/System/Library/Fonts/STHeiti Medium.ttc'
LIGHT = '#ffffff'
INK = '#202124'
MUTED = '#70747c'
LINE = '#d9dce2'
BLUE = '#635bdf'


def font(size):
    return ImageFont.truetype(FONT, size)


def text(draw, xy, value, size=16, fill=INK):
    draw.text(xy, value, font=font(size), fill=fill)


def box(draw, rect, fill=LIGHT, outline=LINE, radius=10):
    draw.rounded_rectangle(rect, radius=radius, fill=fill, outline=outline, width=1)


def field(draw, y, label, hint):
    text(draw, (504, y), label, 15)
    box(draw, (504, y + 30, 936, y + 74), radius=8)
    text(draw, (518, y + 40), hint, 14, MUTED)


def connection():
    image = Image.new('RGB', (1440, 900), '#f7f7f9')
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 1440, 80), fill=LIGHT)
    draw.line((0, 80, 1440, 80), fill=LINE, width=1)
    text(draw, (48, 29), '我的文件', 22)
    text(draw, (80, 120), '‹  返回我的文件', 15, MUTED)
    text(draw, (504, 188), '连接协作服务', 27)
    text(draw, (504, 231), '使用管理员提供的服务地址和账号，访问受邀页面。', 15, MUTED)
    field(draw, 294, '服务地址', 'https://…  或本机 http://127.0.0.1:端口')
    field(draw, 386, '邮箱', '请输入账号邮箱')
    field(draw, 478, '口令', '请输入账号口令')
    draw.rounded_rectangle((504, 586, 936, 634), radius=8, fill=BLUE)
    text(draw, (697, 598), '登录', 17, LIGHT)
    text(draw, (504, 658), '服务未部署或无法连接时，请联系管理员核对地址与服务状态。', 13, MUTED)
    box(draw, (504, 712, 936, 779), fill='#fff7f7', outline='#e2b9b9', radius=8)
    text(draw, (520, 724), '连接失败状态', 14, '#8e3434')
    text(draw, (520, 747), '无法连接协作服务。请核对地址与服务状态后重试。', 13, '#8e3434')
    image.save(ROOT / 'ux-06-connection-light.png')


def preview():
    image = Image.new('RGB', (1000, 380), '#f7f7f9')
    draw = ImageDraw.Draw(image)
    box(draw, (28, 28, 972, 352), radius=14)
    text(draw, (56, 65), '项目仪表盘.html', 18)
    text(draw, (56, 98), '可用  ·  HTML  ·  24 KB', 13, MUTED)
    box(draw, (631, 63, 783, 103), fill=LIGHT, radius=8)
    text(draw, (647, 73), '创建协作页面', 14)
    box(draw, (797, 63, 837, 103), fill=LIGHT, radius=8)
    text(draw, (810, 72), '↓', 20)
    box(draw, (850, 63, 890, 103), fill=LIGHT, radius=8)
    text(draw, (860, 75), '□', 16)
    box(draw, (903, 63, 943, 103), fill=LIGHT, radius=8)
    text(draw, (915, 70), '×', 22)
    draw.line((28, 137, 972, 137), fill=LINE, width=1)
    text(draw, (56, 178), 'HTML 页面预览', 19, MUTED)
    text(draw, (56, 223), '文字操作保留完整宽度；下载、定位、关闭为独立图标按钮。', 15, MUTED)
    image.save(ROOT / 'ux-07-preview-action-light.png')


def connection_dark():
    image = Image.new('RGB', (1440, 900), '#18181b')
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 1440, 80), fill='#18181b')
    draw.line((0, 80, 1440, 80), fill='#37373d', width=1)
    text(draw, (48, 29), '我的文件', 22, '#f4f4f5')
    text(draw, (80, 120), '‹  返回我的文件', 15, '#a5a5ad')
    text(draw, (504, 188), '连接协作服务', 27, '#f4f4f5')
    text(draw, (504, 231), '使用管理员提供的服务地址和账号，访问受邀页面。', 15, '#a5a5ad')
    for y, label, hint in [
        (294, '服务地址', '请输入管理员提供的服务地址'),
        (386, '邮箱', '请输入账号邮箱'),
        (478, '口令', '请输入账号口令'),
    ]:
        text(draw, (504, y), label, 15, '#f4f4f5')
        box(draw, (504, y + 30, 936, y + 74), fill='#252529', outline='#55555b', radius=8)
        text(draw, (518, y + 40), hint, 14, '#a5a5ad')
    box(draw, (504, 586, 936, 634), fill='#f4f4f5', outline='#f4f4f5', radius=8)
    text(draw, (697, 598), '登录', 17, '#18181b')
    text(draw, (504, 658), '无法连接时，请联系管理员核对服务地址与运行状态。', 13, '#a5a5ad')
    image.save(ROOT / 'ux-08-connection-dark.png')


connection()
preview()
connection_dark()
