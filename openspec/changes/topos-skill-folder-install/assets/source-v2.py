from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent
FONT = '/System/Library/Fonts/Hiragino Sans GB.ttc'


def panel(draw, x, y, title, path, dark=False, busy=False, picking=False, error=False):
    background, text, muted, border, field = (
        ('#24262a', '#f4f5f7', '#b6bbc4', '#50545b', '#303338') if dark
        else ('#ffffff', '#202329', '#676d76', '#d9dce2', '#f8f9fb')
    )
    font = lambda size: ImageFont.truetype(FONT, size)
    draw.rounded_rectangle((x, y, x + 570, y + 362), radius=18, fill=background, outline=border, width=2)
    draw.text((x + 28, y + 22), title, font=font(22), fill=text)
    draw.ellipse((x + 28, y + 78, x + 42, y + 92), outline=muted, width=2)
    draw.text((x + 49, y + 72), '压缩包', font=font(17), fill=text)
    draw.ellipse((x + 166, y + 78, x + 180, y + 92), outline=text, width=2)
    draw.ellipse((x + 171, y + 83, x + 175, y + 87), fill=text)
    draw.text((x + 187, y + 72), '本地文件夹', font=font(17), fill=text)
    draw.text((x + 28, y + 114), '选择包含 SKILL.md 的文件夹。', font=font(16), fill=muted)
    draw.rounded_rectangle((x + 28, y + 153, x + 206, y + 199), radius=8, fill=field, outline=border)
    draw.text((x + 45, y + 163), '正在选择…' if picking else '选择文件夹…', font=font(16), fill=text if not busy else muted)
    draw.text((x + 28, y + 215), path, font=font(15), fill=muted)
    draw.text((x + 28, y + 251), '○ 如有同名技能，覆盖原有内容（不可撤销）', font=font(15), fill=text)
    if error:
        draw.text((x + 28, y + 284), '安装失败：检查来源或权限后重试。', font=font(14), fill='#d76a47')
    draw.text((x + 395, y + 319), '关闭', font=font(15), fill=muted)
    draw.text((x + 480, y + 319), '安装', font=font(15), fill=text if path != '尚未选择文件夹' else muted)


def render():
    image = Image.new('RGB', (1240, 1260), '#e9edf2')
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(FONT, 24)
    draw.text((40, 18), 'S-01 v2 · 本地文件夹选择器', font=font, fill='#202329')
    panel(draw, 40, 65, '亮色 · 初始', '尚未选择文件夹')
    panel(draw, 630, 65, '亮色 · 已选择', '已选：/home/user/skills/research')
    panel(draw, 40, 455, '亮色 · 选择中，保留原路径', '已选：/home/user/skills/research', picking=True)
    panel(draw, 630, 455, '暗色 · 安装中', '已选：/home/user/skills/research', dark=True, busy=True)
    panel(draw, 40, 845, '暗色 · 失败后可重试', '已选：/home/user/skills/research', dark=True, error=True)
    panel(draw, 630, 845, '减少动态效果 · 静态结果', '已选：/home/user/skills/research')
    image.save(ROOT / 'draft-v2.png')


if __name__ == '__main__':
    render()
