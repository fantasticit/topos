from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
# 结构初稿：灰度仅表达区域关系，不是产品配色；产品实现消费现有主题 token。
p = Path(__file__).parent
im = Image.new('RGB', (1000, 530), 'white')
d = ImageDraw.Draw(im)
d.font = ImageFont.truetype('/System/Library/Fonts/STHeiti Light.ttc', 15)
d.text((20, 16), 'R34 / 设计 v1 / 2026-11-30 / 实现前初稿（结构不变，中文标注）', fill='black')
for x, title, w in [(20, '320 / 620px：上下堆叠', 296), (420, '默认宽度：一级菜单右侧', 300)]:
 d.text((x, 50), title, fill='black')
 d.rectangle((x, 80, x+w, 340), outline='black', width=2)
 d.text((x+12, 95), '智能体 | 小队    固定顶栏', fill='black')
 d.rectangle((x+12, 120, x+w-12, 150), outline='black')
 d.text((x+20, 130), '搜索（固定）', fill='black')
 for i in range(3):
  y=164+52*i
  d.rectangle((x+12, y, x+w-25, y+44), outline='gray')
  d.text((x+22,y+14), '候选项 '+str(i+1),fill='black')
 d.rectangle((x+w-18,164,x+w-12,310),outline='black')
 d.text((x,365),'仅列表滚动，支持十二项以上',fill='black')
 d.text((x,389),'上下键：聚焦并滚动到可见',fill='black')
 d.text((x,413),'回车选择；Esc 关闭',fill='black')
d.text((20,470),'亮暗主题复用现有 token；减少动态效果：立即滚动。',fill='black')
d.text((20,496),'各行左右不超界；裁剪行通过列表滚动查看。',fill='black')
im.save(p / 'design.png')
