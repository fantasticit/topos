from PIL import Image, ImageDraw
from pathlib import Path
im=Image.new('RGB',(760,240),'#17191d'); d=ImageDraw.Draw(im)
for y,label in [(30,'Before click'),(130,'After click / hover / focus / menu')]:
 d.text((12,y),label,fill='white'); d.rounded_rectangle((190,y,730,y+64),8,fill='#262930'); d.ellipse((201,y+8,249,y+56),fill='#63788c'); d.text((255,y+12),'Name',fill='white'); d.text((255,y+36),'Preview',fill='#b0b5bd'); d.text((670,y+12),'2 days',fill='#b0b5bd'); d.line((255,20,255,220),fill='#76c9aa')
im.save(Path(__file__).with_name('draft.png'))
