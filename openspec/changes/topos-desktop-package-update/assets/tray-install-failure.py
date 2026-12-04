from pathlib import Path
base=Path(__file__).parent
from PIL import Image,ImageDraw,ImageFont
im=Image.new("RGB",(960,330),"#e8eaed")
d=ImageDraw.Draw(im)
font="C:/Windows/Fonts/msyh.ttc"
def text(x,y,content,sz=17,color="#202124"):
    d.text((x,y),content,font=ImageFont.truetype(font,sz),fill=color)
def dialog(x,title,body,actions):
    text(x,25,title,18)
    d.rounded_rectangle((x,61,x+433,297),radius=8,fill="#f9f9f9",outline="#c6c8cd")
    text(x+21,75,"更新未完成",15)
    text(x+397,75,"×",19,"#51545b")
    for i,line in enumerate(body):
        text(x+21,122+i*30,line)
    right=x+412
    for title,width,primary in reversed(actions):
        left=right-width
        d.rounded_rectangle((left,243,right,277),radius=5,fill="#174f9c" if primary else "#f1f2f5",outline="#174f9c" if primary else "#c6c8cd")
        text(left+(width-len(title)*15)//2,249,title,15,"white" if primary else "#202124")
        right=left-9
dialog(29,"U4 · 仍有已验证的安装包",["安装位置不可写，请检查权限与可用空间。"],[("打开下载目录",131,True),("关闭",70,False)])
dialog(493,"U5 · 安装包校验失效",["更新文件已更改，请重新检查并下载。"],[("关闭",70,True)])
im.save(base/"tray-install-failure.png",optimize=True)
