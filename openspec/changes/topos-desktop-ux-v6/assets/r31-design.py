from PIL import Image, ImageDraw
im = Image.new('RGB', (920, 400), '#181818')
d = ImageDraw.Draw(im)
d.text((24, 16), 'R31 / DESIGN v1 / 2026-11-30 / before implementation', fill='white')
for left, width in [(24,260),(340,220)]:
 d.rectangle((left,52,left+width,300),outline='#888888')
 d.text((left+12,64), 'Workspace', fill='white')
 for i in range(5):
  y=96+i*36
  if i==1: d.rounded_rectangle((left+30,y,left+width-12,y+32),5,fill='#3b3b3b')
  d.text((left+40,y+10), 'Task '+str(i+1),fill='white')
  d.text((left+width-98,y+10),'16h',fill='#bbbbbb')
  d.rectangle((left+width-46,y+4,left+width-14,y+28),outline='#888888')
  d.text((left+width-42,y+10),'box',fill='white')
 d.text((left,312),str(width)+'px / x, width, order retained',fill='white')
d.text((600,80),'View: retain activity facts',fill='white')
d.text((600,110),'Focus: scrollLeft = 0',fill='white')
d.text((600,140),'Archive: inside row',fill='white')
d.text((600,170),'New activity: reorder',fill='white')
d.text((24,365),'Hover / selected / keyboard share the same geometry. No motion added.',fill='white')
im.save('openspec/changes/topos-desktop-ux-v6/assets/r31-design.png')
