from PIL import Image, ImageDraw, ImageFont

image = Image.new('RGB', (1320, 760), '#e8e9ec')
draw = ImageDraw.Draw(image)
font_path = '/System/Library/Fonts/STHeiti Medium.ttc'


def font(size):
    return ImageFont.truetype(font_path, size)


def text(x, y, value, size=24, color='#1b1d22'):
    draw.text((x, y), value, font=font(size), fill=color)


draw.rounded_rectangle((140, 80, 1180, 680), radius=24, fill='#ffffff')
text(190, 122, '授权本机程序', 32)
text(190, 184, 'Codex 将使用以下本机程序检查状态并执行任务。', 23)
draw.line((190, 235, 1130, 235), fill='#dedfe3', width=2)
text(190, 270, '程序路径', 19, '#666b74')
text(190, 305, '/Applications/ChatGPT.app/…/codex', 21)
text(190, 367, 'SHA-256', 19, '#666b74')
text(190, 402, '1afb28c0…9f9c84fe', 21)
text(190, 467, '允许的操作：检查版本与登录状态；在当前工作区执行任务。', 20)
text(190, 507, '程序或插件更新后，需要重新授权。', 20, '#666b74')
draw.rounded_rectangle((742, 586, 894, 643), radius=10, fill='#f3f4f6')
text(787, 597, '取消', 22)
draw.rounded_rectangle((913, 586, 1130, 643), radius=10, fill='#1b1d22')
text(942, 597, '授权并检查', 22, '#ffffff')
text(140, 22, '界面初稿  S-UI-02  ·  2026-10-17', 22, '#555b65')
image.save('openspec/changes/topos-ui-trajectory-runtime-shortcut/assets/ux-draft-v2.png')
