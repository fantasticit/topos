from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
out = Path(__file__).parent
for theme, bg, card, ink, line in [('light', '#f3f3ef', '#ffffff', '#252525', '#dcdcd6'), ('dark', '#181818', '#242424', '#eeeeee', '#444444')]:
    im = Image.new('RGB', (1100, 700), bg)
    d = ImageDraw.Draw(im)
    def text(x, y, value, size=18):
        d.text((x, y), value, font=ImageFont.truetype('/System/Library/Fonts/STHeiti Medium.ttc', size), fill=ink)
    def box(rect):
        d.rounded_rectangle(rect, radius=14, fill=card, outline=line)
    text(28, 20, 'R15 实施前结构稿 · 对话页残差', 24)
    box((24, 70, 1076, 120))
    d.ellipse((44, 82, 68, 106), outline=ink)
    text(80, 83, '对话名称')
    text(870, 83, '设置   …   右栏')
    text(46, 154, '身份对话默认收起右栏；开关按会话类型独立记忆。')
    text(46, 195, '更多菜单：真实应用、对话操作、分屏、重置布局；不可用项说明原因。', 16)
    box((100, 310, 980, 480))
    text(120, 332, '继续输入…')
    text(122, 436, '＋   工具')
    d.ellipse((880, 441, 896, 457), outline=ink, width=2)
    d.ellipse((922, 432, 954, 464), outline=ink)
    text(931, 436, '↑', 16)
    text(110, 495, '16px 用量环位于发送左侧；悬停或聚焦提示真实比例，点击明细。', 16)
    box((100, 545, 980, 650))
    text(122, 562, '终端：需要授权 · 允许在工作区执行命令')
    text(122, 598, '点击后走现有授权弹窗；拒绝不启动进程，说明原因并保留重试入口。', 16)
    im.save(out / f'draft-{theme}.png')
