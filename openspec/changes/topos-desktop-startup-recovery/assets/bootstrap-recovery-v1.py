from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

OUT = Path(__file__).with_suffix('.png')
FONT = '/System/Library/Fonts/STHeiti Medium.ttc'
REGULAR = '/System/Library/Fonts/STHeiti Light.ttc'
image = Image.new('RGB', (1500, 850), '#eef1f4')
draw = ImageDraw.Draw(image)

def label(x, y, value, size=22, color='#263345', bold=False):
    font = ImageFont.truetype(FONT if bold else REGULAR, size)
    draw.text((x, y), value, font=font, fill=color)

def panel(x, state, dark):
    bg = '#18232e' if dark else '#ffffff'
    sidebar = '#202d3a' if dark else '#f4f6f8'
    border = '#405264' if dark else '#dbe2e8'
    fg = '#eaf0f5' if dark else '#263345'
    muted = '#b4c2ce' if dark else '#667889'
    draw.rounded_rectangle((x, 120, x + 700, 735), radius=20, fill=bg, outline=border, width=2)
    draw.rounded_rectangle((x, 120, x + 700, 165), radius=18, fill=sidebar)
    label(x + 25, 129, '小搭', 20, fg, True)
    draw.line((x + 230, 165, x + 230, 735), fill=border, width=2)
    draw.rectangle((x + 1, 166, x + 229, 734), fill=sidebar)
    label(x + 24, 196, '工作区', 20, fg, True)
    label(x + 24, 245, '正在载入工作区与任务', 15, muted)
    label(x + 265, 195, '开始工作', 24, fg, True)
    label(x + 265, 235, '请描述您希望完成的工作。', 16, muted)
    if state == 'loading':
        draw.rounded_rectangle((x + 300, 330, x + 625, 510), radius=18, fill=sidebar)
        label(x + 331, 362, '正在启动', 25, fg, True)
        label(x + 331, 412, '正在连接后台服务，', 17, muted)
        label(x + 331, 440, '准备工作区与会话记录。', 17, muted)
    else:
        alert = '#3a2e20' if dark else '#fff7e7'
        accent = '#e6ad4d' if dark else '#bf7b1a'
        draw.rounded_rectangle((x + 260, 325, x + 665, 515), radius=12, fill=alert, outline=accent, width=2)
        label(x + 280, 344, '后台服务暂时未响应', 20, fg, True)
        label(x + 280, 387, '应用正在重新连接。', 16, fg)
        label(x + 280, 420, '若仍无法载入，请在系统托盘或菜单栏', 15, muted)
        label(x + 280, 449, '选择「退出小搭」，再重新打开应用。', 15, muted)

label(55, 40, 'S1 · 首次连接（亮色）', 26, bold=True)
label(800, 40, 'S2 · 请求超时后自动重连（暗色）', 26, bold=True)
panel(50, 'loading', False)
panel(795, 'reconnecting', True)
label(57, 770, '初稿 v1 · 2026-10-28 · 局部状态示意，不代表最终像素', 16, '#526273')
image.save(OUT)
