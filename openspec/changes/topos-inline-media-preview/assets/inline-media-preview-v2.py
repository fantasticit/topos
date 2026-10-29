from PIL import Image, ImageDraw, ImageFont

OUT = 'openspec/changes/topos-inline-media-preview/assets/inline-media-preview-v2.png'
FONT = '/System/Library/Fonts/STHeiti Medium.ttc'
image = Image.new('RGB', (1600, 1130), '#eceef2')
draw = ImageDraw.Draw(image)

def label(x, y, text, size=20, color='#17202b'):
    draw.text((x, y), text, font=ImageFont.truetype(FONT, size), fill=color)

def panel(x, y, width, height, theme, state, tab=False):
    dark = theme == '暗色'
    surface = '#1b1c22' if dark else '#ffffff'
    edge = '#41444e' if dark else '#c6cad2'
    ink = '#f4f5f7' if dark else '#17202b'
    muted = '#aeb0bb' if dark else '#566170'
    visible_height = 78 if state == 'collapsed' else height
    draw.rounded_rectangle((x, y, x + width, y + visible_height), radius=14, fill=surface, outline=edge, width=2)
    label(x + 18, y + 13, '产品介绍片_导出.mp4', 19, ink)
    label(x + 18, y + 45, '视频文件  ·  60.7 MB', 15, muted)
    draw.line((x, y + 78, x + width, y + 78), fill=edge, width=2)
    if tab:
        label(x + 18, y + 90, '差异    改前    改后', 16, ink)
        top = y + 123
    else:
        top = y + 80
    if state == 'collapsed':
        return
    if state == 'loading':
        for offset, length in [(28, width - 48), (55, width - 150), (82, width - 250)]:
            draw.rounded_rectangle((x + 18, top + offset, x + length, top + offset + 10), radius=5, fill=edge)
        return
    if state == 'failed':
        label(x + 18, top + 23, '无法播放此媒体，当前设备可能不支持文件编码。', 16, ink)
        label(x + 18, top + 55, '请将文件下载到本地打开。', 16, muted)
        return
    if state == 'empty':
        label(x + 18, top + 35, '此文件没有可播放的内容。', 17, muted)
        return
    bottom = y + height - 14
    draw.rectangle((x + 2, top, x + width - 2, bottom), fill='#253e34' if dark else '#dce9df')
    center_x = x + width // 2
    center_y = (top + bottom) // 2
    draw.ellipse((center_x - 26, center_y - 26, center_x + 26, center_y + 26), fill=surface)
    draw.polygon([(center_x - 7, center_y - 13), (center_x - 7, center_y + 13), (center_x + 13, center_y)], fill=ink)
    draw.line((x + 20, bottom - 20, x + width - 20, bottom - 20), fill=ink, width=3)

label(35, 20, 'S-MEDIA-INLINE-01 · v2 评审补录', 28)
label(35, 65, '三帧：点击标题 → 从标题下沿展开（0ms，直接稳定视口）→ 媒体就绪；收起回到同一标题。', 18)
for index, (state, title) in enumerate([
    ('collapsed', '1  点击前 · 可展开'),
    ('loading', '2  过渡中 · 读取媒体'),
    ('ready', '3  展开后 · 可播放'),
]):
    x = 35 + index * 525
    label(x, 110, title, 19)
    panel(x, 145, 495, 292, '亮色', state, tab=index == 2)
    panel(x, 460, 495, 292, '暗色', state, tab=index == 2)
label(35, 775, '减少动态效果：同样直接展开；标题箭头换形，左侧描边标出所属关系。', 18)
label(35, 818, '状态补全（亮色示意；暗色沿用上图 token）：', 18)
panel(35, 855, 495, 238, '亮色', 'failed')
panel(555, 855, 495, 238, '亮色', 'empty')
panel(1075, 855, 495, 238, '暗色', 'ready', tab=True)
label(55, 1088, '失败', 15)
label(575, 1088, '空文件', 15)
label(1095, 1088, '有版本标签：播放器占剩余空间', 15)
image.save(OUT)
