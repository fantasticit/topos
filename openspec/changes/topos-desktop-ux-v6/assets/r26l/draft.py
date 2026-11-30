from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
font = ImageFont.truetype('/System/Library/Fonts/STHeiti Light.ttc', 20)
small = ImageFont.truetype('/System/Library/Fonts/STHeiti Light.ttc', 16)
image = Image.new('RGB', (1120, 490), '#f5f5f5')
draw = ImageDraw.Draw(image)
draw.text((24, 16), 'R26l · 终端失败原因 · 局部事前设计 v1', font=font, fill='#202124')
reasons = ['命令执行授权已失效，请重新授权后重试。', '终端组件缺少执行权限，请重新安装依赖或重新打包。', '工作区目录不可用，请确认目录存在且有访问权限后重试。', '未找到可用的命令解释器，请安装后重新检测。', '终端进程意外结束，请重试以重新启动终端。']
for index, reason in enumerate(reasons):
    y = 60 + index * 80
    draw.rounded_rectangle((24, y, 1096, y + 68), radius=7, fill='#ffffff', outline='#d2d4d7')
    draw.text((40, y + 8), '终端 2 · 失败', font=small, fill='#202124')
    draw.text((40, y + 34), reason, font=small, fill='#5c3030')
    draw.rounded_rectangle((988, y + 16, 1076, y + 53), radius=5, outline='#8b8f95')
    draw.text((1015, y + 23), '重试', font=small, fill='#202124')
image.save(Path(__file__).with_name('terminal-v1.png'))
