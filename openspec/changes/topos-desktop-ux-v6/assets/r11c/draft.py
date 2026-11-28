from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
root=Path('openspec/changes/topos-desktop-ux-v6/assets/r11c')
font='/System/Library/Fonts/STHeiti Light.ttc'
for theme,bg,card,fg,muted in [('light','#F2F2ED','#FDFDF8','#252525','#666666'),('dark','#181818','#1F1F1F','#eeeeee','#aaaaaa')]:
 im=Image.new('RGB',(1120,720),bg);d=ImageDraw.Draw(im)
 def text(x,y,s,size=18): d.text((x,y),s,font=ImageFont.truetype(font,size),fill=fg)
 def box(x,y,w,h):d.rounded_rectangle((x,y,x+w,y+h),12,fill=card)
 text(30,20,'R11c · UX 初稿 · 自动化 / 模型供应商',24)
 box(24,70,522,310);box(570,70,526,310)
 text(46,90,'自动化',20);text(375,94,'＋ 新建自动化',16)
 text(208,175,'暂无自动化',22);text(130,215,'设置任务内容和执行时间',16)
 text(215,265,'＋ 新建自动化',16)
 text(590,90,'新建自动化',20);text(590,136,'名称  [                         ]',16)
 text(590,176,'任务内容  [                    ]',16)
 text(590,215,'项目 · 模型 · 运行会话 · 触发时间',16)
 text(590,258,'未配置模型时：说明原因 → 配置模型',16)
 text(590,332,'取消                         创建自动化',16)
 box(24,405,1072,285);text(46,425,'模型供应商',20)
 text(46,474,'拖动排序',14);text(46,514,'仅真实供应商',18);text(46,552,'空列表 → 添加供应商',16)
 text(310,480,'所选供应商详情 / 无供应商时的添加引导',18)
 text(310,610,'模型偏好：辅助模型 · 收藏模型（独立区域）',18)
 im.save(root/f'draft-{theme}.png')
