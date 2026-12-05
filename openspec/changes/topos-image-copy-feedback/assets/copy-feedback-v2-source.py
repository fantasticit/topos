from PIL import Image, ImageDraw, ImageFont
im=Image.new('RGB',(940,400),'#181818'); d=ImageDraw.Draw(im); f=ImageFont.truetype('/System/Library/Fonts/STHeiti Medium.ttc',22)
for y,label,ok in [(25,'复制前',False),(155,'复制成功',True),(285,'1.6 秒后',False)]:
 d.text((25,y+18),label,font=f,fill='white')
 for x,w,s in [(310,100,'关闭'),(430,170,'保存图片'),(620,240,'复制图片')]:
  d.rounded_rectangle((x,y,x+w,y+65),radius=30,fill='#eeeeee' if x==620 else '#282828')
  d.text((x+w/2+(12 if x==620 else 0),y+32),s,font=f,fill='#181818' if x==620 else '#eeeeee',anchor='mm')
 if ok:d.line([(650,y+32),(658,y+40),(675,y+23)],fill='#181818',width=3)
im.save('openspec/changes/topos-image-copy-feedback/assets/copy-feedback-v2.png')
