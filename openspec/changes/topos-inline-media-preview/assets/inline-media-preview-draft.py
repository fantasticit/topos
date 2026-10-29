from PIL import Image, ImageDraw, ImageFont

OUT = 'openspec/changes/topos-inline-media-preview/assets/inline-media-preview-draft.png'
FONT = '/System/Library/Fonts/STHeiti Medium.ttc'

image = Image.new('RGB', (1280, 680), '#111217')
draw = ImageDraw.Draw(image)

def label(x, y, text, size=22, color='#e8e9ee'):
    draw.text((x, y), text, font=ImageFont.truetype(FONT, size), fill=color)

label(44, 28, 'S-MEDIA-INLINE-01  ·  内嵌与侧边预览一致', 28)
label(44, 80, '对话内嵌卡', 20, '#aeb0bb')
label(686, 80, '侧边文件预览', 20, '#aeb0bb')
for x, w in [(44, 590), (686, 550)]:
    draw.rounded_rectangle((x, 125, x + w, 610), radius=18, outline='#373942', width=2, fill='#1b1c22')
    label(x + 24, 148, '产品介绍片_导出.mp4', 24)
    label(x + 24, 190, '视频文件  ·  60.7 MB', 17, '#aeb0bb')
    draw.rectangle((x + 2, 232, x + w - 2, 550), fill='#263e32')
    draw.ellipse((x + w / 2 - 40, 343, x + w / 2 + 40, 423), fill='#23262b')
    draw.polygon([(x + w / 2 - 10, 359), (x + w / 2 - 10, 407), (x + w / 2 + 25, 383)], fill='#ffffff')
    draw.rectangle((x + 24, 525, x + w - 24, 529), fill='#e8e9ee')
    label(x + 24, 565, '播放 · 暂停 · 进度 · 音量', 16, '#aeb0bb')
label(44, 630, '展开即使用稳定媒体视口；切换到侧栏时收起内嵌卡。', 18, '#c6c8d0')
image.save(OUT)
