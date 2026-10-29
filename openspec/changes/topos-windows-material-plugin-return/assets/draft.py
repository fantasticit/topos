from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1320, 730
im = Image.new('RGB', (W, H), '#f3f4f8')
d = ImageDraw.Draw(im)
font = '/System/Library/Fonts/Hiragino Sans GB.ttc'
regular = ImageFont.truetype(font, 20)
small = ImageFont.truetype(font, 16)
title = ImageFont.truetype(font, 28)

def text(x, y, value, color='#26314a', use=regular):
    d.text((x, y), value, fill=color, font=use)

def window(x, y, glass):
    # The colored desktop is deliberately visible behind the proposed sidebar.
    wall = Image.new('RGB', (575, 265), '#bfd9e8')
    wd = ImageDraw.Draw(wall)
    wd.ellipse((15, -90, 300, 210), fill='#92b7d2')
    wd.ellipse((260, 70, 650, 380), fill='#e7bdd1')
    wd.polygon([(0, 220), (290, 60), (575, 265)], fill='#b9c4e7')
    wall = wall.filter(ImageFilter.GaussianBlur(18))
    im.paste(wall, (x, y))
    d.rounded_rectangle((x, y, x + 575, y + 265), radius=16, outline='#bcc3d1', width=2)
    d.rectangle((x + 3, y + 3, x + 222, y + 262), fill='#e3e8f0' if not glass else '#e2e8f0c0')
    if glass:
        tint = Image.new('RGBA', (220, 260), '#ecf0f4b0')
        im.paste(tint, (x + 3, y + 3), tint)
        d.ellipse((x + 145, y + 65, x + 260, y + 205), fill='#e2d3e240')
    d.rectangle((x + 223, y + 3, x + 572, y + 262), fill='#fafbfc')
    d.rounded_rectangle((x + 240, y + 36, x + 548, y + 95), radius=12, fill='#eef0f5')
    text(x + 25, y + 29, '小搭', use=title)
    for i, label in enumerate(['新建任务', '工作区', '插件', '设置']):
        if i == 2:
            d.rounded_rectangle((x + 12, y + 114 + i * 34, x + 210, y + 145 + i * 34), radius=8, fill='#cbd9eb')
        text(x + 32, y + 117 + i * 34, label, use=small)

text(48, 35, 'S1  Windows 侧栏材质 · 初稿', use=title)
text(50, 85, '窗口底层启用系统材质，侧栏透出桌面色彩；正文保持实色以保护阅读。', use=small)
text(50, 130, '当前：侧栏是整块实色', use=regular)
text(690, 130, '目标：侧栏有受控透明度', use=regular)
window(48, 175, False)
window(688, 175, True)
text(48, 478, 'S2  设置弹窗内「外观」返回 · 三帧', use=title)
steps = [
    ('首次进入', '显示加载状态 → 页面就绪'),
    ('切到其他栏目', '隐藏既有内容并退出键盘导航'),
    ('切回「外观」', '直接显示保留的内容，不闪加载'),
]
for i, (head, body) in enumerate(steps):
    x = 48 + i * 420
    d.rounded_rectangle((x, 530, x + 390, 645), radius=12, fill='#ffffff', outline='#cbd1dd', width=2)
    text(x + 18, 545, head)
    text(x + 18, 586, body, use=small)
text(48, 675, '降低透明度／高对比度：侧栏恢复实底。减少动态效果：页面切换不增加动画。', use=small)
im.save('openspec/changes/topos-windows-material-plugin-return/assets/ux-draft-v2.png')
