from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
root=Path(__file__).parent
font='packages/topos-app/src/assets/meyli/fonts/NotoSansSC-Variable.ttf'
image=Image.new('RGB',(1100,720),'#eeeeee'); d=ImageDraw.Draw(image)
def text(x,y,value,size=19,color='#202020'):
 d.text((x,y),value,font=ImageFont.truetype(font,size),fill=color)
text(24,16,'R27a 续 · C1 复制粘贴 · v1 · 2026-11-30 · 初稿待核对',25)
for x,dark in [(24,False),(566,True)]:
 bg,fg,border=('#202020','#eeeeee','#555555') if dark else ('#ffffff','#202020','#cccccc')
 d.rectangle((x,68,x+510,365),fill=bg,outline=border)
 text(x+16,82,'终端 1     +',19,fg)
 text(x+16,133,'PROMPT> printf hello',18,fg)
 d.rectangle((x+16,170,x+95,199),fill='#727272')
 text(x+16,171,'hello',18,'#ffffff')
 d.rounded_rectangle((x+110,187,x+296,279),8,fill=bg,outline=border)
 text(x+126,201,'复制',19,fg); text(x+126,239,'粘贴',19,fg)
 text(x+16,308,'无选区：复制禁用；退出后：粘贴禁用',16,fg)
for y,s in [(395,'入口：右键或 Shift+F10；键盘方向键导航，Escape 返回终端。'),(440,'⌘C / Ctrl+Shift+C：有选区才复制；无选区 ⌘C 放行；Ctrl+C 保持中断。'),(485,'⌘V / Ctrl+Shift+V：读取剪贴板后由 xterm 处理换行及括号粘贴。'),(530,'桌面 编辑→复制：继续支持原生 copy 事件，内容与 xterm 选区一致。'),(575,'失败：终端内显示“无法访问剪贴板，请检查系统权限后重试。”，PTY 保持可用。'),(620,'窄窗菜单不超出窗口；亮暗沿用主题；无新增动画，减少动态效果同默认。')]: text(24,y,s,18)
image.save(root/'clipboard-draft.png')
