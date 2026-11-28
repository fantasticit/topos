from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
out=Path('openspec/changes/topos-desktop-ux-v6/assets/r12c')
font='/System/Library/Fonts/STHeiti Medium.ttc'
for theme,bg,card,ink,muted,line,accent,on in [('light','#F2F2ED','#FDFDF8','#222222','#666660','#DCDCD6','#333333','#FFFFFF'),('dark','#181818','#1F1F1F','#EEEEEE','#AAAAAA','#343434','#E5E5E5','#181818')]:
 im=Image.new('RGB',(1200,920),bg); d=ImageDraw.Draw(im)
 def text(x,y,s,size=18,color=None):d.text((x,y),s,font=ImageFont.truetype(font,size),fill=color or ink)
 def box(rect,fill=card):d.rounded_rectangle(rect,radius=12,fill=fill)
 text(32,22,'R12c · 实现前设计 · 2026-11-27',22)
 box((24,70,1176,260)); text(48,90,'插件详情：保留真实状态，缺少连接契约时明确说明')
 text(60,135,'插件图标     名称与清单说明',24); box((930,131,1135,178),accent);text(970,140,'配置 / 启用',18,on)
 text(60,184,'未连接原因与下一步；不以启用状态代替连接状态',17,muted)
 text(60,222,'介绍     更新     权限     详细信息（来源 / 版本 / 依赖 / 文件校验值）',17)
 box((24,280,1176,480));text(48,300,'技能集合：与插件集合使用同一页头，不重复标题')
 text(60,350,'插件  |  技能',20);text(660,350,'搜索    导入技能    当前电脑 / 全局',18)
 d.line((48,391,1150,391),fill=line);text(60,409,'公开技能    本地技能                  按名称排序',18)
 text(60,448,'全部    分类筛选 → 真实目录内容 / 加载 / 失败 / 空态',16,muted)
 box((24,500,1176,865));text(48,520,'自动化：主操作使用明暗主题 token；两栏高度链由共享宿主补齐')
 text(60,570,'自动化',22);box((950,560,1135,605),accent);text(971,569,'＋ 新建自动化',18,on)
 d.line((48,628,1150,628),fill=line);d.line((350,628,350,843),fill=line)
 text(60,651,'真实任务列表',18);text(385,651,'所选任务详情 / 运行历史',18)
 text(385,705,'无任务：整页空态 + 一个新建操作',17,muted)
 text(32,884,'窄窗：工具栏换行；返回保留筛选与焦点。授权对话框待公开连接契约。',16,muted)
 im.save(out/f'draft-{theme}.png')
