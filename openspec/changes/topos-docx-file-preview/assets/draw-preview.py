from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

root = Path(__file__).parent
font_path = '/System/Library/Fonts/Hiragino Sans GB.ttc'
font = lambda size: ImageFont.truetype(font_path, size)
image = Image.new('RGB', (1800, 1040), '#e7e8eb')
draw = ImageDraw.Draw(image)

def text(x, y, value, fill, size=22):
    draw.text((x, y), value, fill=fill, font=font(size))

def panel(x, y, title, mode, dark=False):
    bg = '#18191c' if dark else '#ffffff'
    fg = '#f4f4f5' if dark else '#191a1d'
    muted = '#a4a6ad' if dark else '#747780'
    line = '#36383d' if dark else '#d9dbe0'
    body = '#22252a' if dark else '#f5f5f6'
    draw.rounded_rectangle((x, y, x + 556, y + 410), 22, fill=bg)
    text(x + 28, y + 22, title, fg, 23)
    draw.line((x + 26, y + 76, x + 530, y + 76), fill=line, width=2)
    text(x + 28, y + 92, '项目说明.docx', fg, 20)
    text(x + 28, y + 132, 'Word 文档 · 44.3 KB', muted, 17)
    draw.line((x + 26, y + 171, x + 530, y + 171), fill=line, width=2)
    draw.rounded_rectangle((x + 28, y + 190, x + 528, y + 382), 12, fill=body)
    if mode == 'before':
        text(x + 67, y + 248, '点击文件后在此预览', muted, 19)
    if mode == 'loading':
        draw.rounded_rectangle((x + 63, y + 237, x + 447, y + 253), 7, fill=line)
        draw.rounded_rectangle((x + 63, y + 272, x + 365, y + 288), 7, fill=line)
        text(x + 63, y + 315, '正在准备文档预览…', muted, 18)
    if mode == 'ready':
        draw.rectangle((x + 125, y + 205, x + 430, y + 372), fill='#ffffff', outline=line)
        text(x + 151, y + 218, '项目说明', '#16181b', 20)
        for offset, length in [(255, 236), (280, 211), (305, 248), (330, 185)]:
            draw.rounded_rectangle((x + 151, y + offset, x + 151 + length, y + offset + 7), 3, fill='#c6c9d0')
    if mode == 'failed':
        text(x + 62, y + 233, '暂时无法生成预览', fg, 20)
        text(x + 62, y + 274, '原文件仍可下载。请检查文档渲染设置。', muted, 16)
        draw.rounded_rectangle((x + 61, y + 324, x + 192, y + 363), 9, outline=line, width=2)
        text(x + 75, y + 331, '下载原文件', fg, 16)

for n, label in enumerate(['① 点击前', '② 转换中', '③ 已就绪']):
    panel(30 + 590*n, 56, label, ['before','loading','ready'][n])
for n, label in enumerate(['暗色 · 点击前', '暗色 · 已就绪', '失败 · 可恢复']):
    panel(30 + 590*n, 535, label, ['before','ready','failed'][n], dark=True)
text(30, 12, 'S-DX-01  文件预览 · DOCX 转 PDF（设计初稿，2026-10-25）', '#303238', 22)
text(30, 1002, '过渡：原位呈现加载状态；转换完成后替换正文。减少动态效果时无位移与脉动。', '#454850', 17)
image.save(root / 'docx-preview-v1.png')
