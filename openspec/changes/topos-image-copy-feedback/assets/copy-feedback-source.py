from PIL import Image,ImageDraw,ImageFont
im=Image.new('RGB',(900,300),'#181818');d=ImageDraw.Draw(im);f=ImageFont.truetype('/System/Library/Fonts/STHeiti Medium.ttc',22)
for y,label,ok in [(30,'复制前',False),(170,'复制成功后',True)]:
 d.text((25,y),label,font=f,fill='white')
 for x,w,s in [(310,100,'关闭'),(430,170,'保存图片'),(620,190,'复制图片')]:
  d.rounded_rectangle((x,y,x+w,y+65),radius=30,fill='#eee' if x==620 else '#282828')
  if x==620 and ok:d.line([(695,y+33),(706,y+44),(732,y+20)],fill='#181818',width=4)
  else:d.text((x+w/2,y+32),s,font=f,fill='#181818' if x==620 else '#eee',anchor='mm')
im.save('openspec/changes/topos-image-copy-feedback/assets/copy-feedback-v1.png')
