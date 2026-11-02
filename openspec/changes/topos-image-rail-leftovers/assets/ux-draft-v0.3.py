from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).with_suffix('.png')
W, H = 1800, 810
im = Image.new('RGB', (W, H), '#101820')
d = ImageDraw.Draw(im)
font_path = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf'
F = {size: ImageFont.truetype(font_path, size) for size in (16, 18, 20, 22, 28, 38)}


def txt(x, y, value, size=20, color='#e9eef3'):
    d.text((x, y), value, font=F[size], fill=color)


def box(x, y, w, h, fill='#1c2934', edge='#405365', radius=12):
    d.rounded_rectangle((x, y, x + w, y + h), radius=radius, fill=fill, outline=edge, width=2)


def file_row(x, y, w, name):
    box(x, y, w, 72, '#263541', '#597086', 9)
    box(x + 13, y + 16, 40, 40, '#48596b', '#647d92', 7)
    txt(x + 23, y + 25, '▧', 22)
    txt(x + 65, y + 10, name)
    txt(x + 65, y + 40, 'PNG 图像  ·  256 KB  ·  新增', 16, '#b4c2cf')
    box(x + w - 76, y + 19, 58, 35, '#334653', '#617487', 7)
    txt(x + w - 54, y + 23, '›', 22)


def placeholder(x, y, w, kind, name):
    box(x, y, w, 72, '#2b3944', '#597086', 9)
    txt(x + 15, y + 4, name, 18)
    if kind == 'failed':
        txt(x + 15, y + 26, '未取到这张图的内容  ·  256 KB', 16, '#b4c2cf')
        txt(x + 15, y + 47, '未取到该文件的内容快照：它可能已被清理，或当前无法读取。请稍后重试。', 16, '#b4c2cf')
    else:
        txt(x + 15, y + 26, '无法生成这张图的缩略图  ·  256 KB', 16, '#b4c2cf')
        txt(x + 15, y + 47, '在预览栏中打开原图', 16, '#a9d2ee')


def skeleton(x, y, w):
    # ImageFileTile 的 pending 只有整格骨架，无文字或附加图形。
    box(x, y, w, 72, '#38434d', '#597086', 9)


def panel(x, y, w, h, title, note):
    box(x, y, w, h)
    txt(x + 25, y + 18, title, 28)
    txt(x + 25, y + 54, note, 18, '#aebdca')


txt(40, 22, 'UX-D  ·  图片画廊局部初稿  ·  v0.3  ·  2026-11-02', 38)
txt(40, 76, '已有文件行且没有已加载图片 → 纵向堆叠；首次出现已加载图片 → 直接回到横向轨道', 20, '#b6c7d3')

panel(40, 130, 835, 610, 'A · 堆叠态：多种状态共存', '同一内容列，所有行均为 72px；沿用现有组件内容')
file_row(70, 224, 775, '图像文件 01.png')
file_row(70, 303, 775, '图像文件 02.png')
skeleton(70, 382, 775)
placeholder(70, 461, 775, 'failed', '图像文件 04.png')
placeholder(70, 540, 775, 'unavailable', '图像文件 05.png')
skeleton(70, 619, 775)

panel(925, 130, 835, 330, 'B · 有图成功：回到横向轨道', '状态变化时直接切换；普通模式和减少动态效果一致')
box(955, 230, 220, 134, '#355165', '#7292a9', 9)
box(984, 251, 162, 65, '#58768a', '#7292a9', 7)
txt(975, 328, '图像文件 03.png', 18)
file_row(1190, 260, 350, '图像文件 01.png')
box(1555, 230, 170, 134, '#355165', '#7292a9', 9)
box(1580, 251, 120, 65, '#58768a', '#7292a9', 7)
txt(1564, 328, '图像文件 06.png', 18)
txt(955, 399, '横向滚动 · 端点翻页钮沿用既有规则', 18, '#b5c9d6')

panel(925, 480, 835, 260, '尺寸决定与验收边界', '堆叠时取消 16:9；骨架、失败、不可用格与文件行同高')
txt(955, 572, '堆叠：内容列宽 × 72px；横轨：沿用现有卡片尺寸。', 20)
txt(955, 610, '加载期间保留行位；终态替换内容，不抬高所在行。', 20)
txt(955, 648, '直接切换，不做位移或缩放；两种动态效果设置一致。', 20)
txt(955, 686, '亮 / 暗主题、窄窗、长文件名、键盘焦点均需验收。', 20)

im.save(OUT)
print(f'{OUT}: {im.size[0]}x{im.size[1]}')
