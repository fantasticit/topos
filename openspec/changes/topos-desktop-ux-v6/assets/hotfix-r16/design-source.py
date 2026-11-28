"""R16 实施前结构稿的可编辑源；运行后生成亮暗 PNG。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
p = Path(__file__).parent
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Songti.ttc', 22)
regions = [((28,80,720,370), ['来源 [ 全部 | 腾讯 SkillHub | ClawHub ]', '分类 [ 全部分类 ▾ ]    排序 [ 下载量 ▾ ]', '真实目录卡片：由来源返回，失败时提供重试', '设置外壳透明；正文亮88% / 暗84%；减少透明时实底']), ((760,80,1170,700), ['技能详情 · 600px / 窄窗全宽', '名称 / 描述 / 版本元数据', '长说明在内容宽度内换行', '版本选择跟随内容宽度', '正文移除 YAML frontmatter', '代码块独立横向滚动 →']), ((28,420,720,700), ['空输入直接进入目标对话', '有草稿：返回编辑 / 保留草稿并离开', '按工作区与会话保留，返回原会话继续编辑', '打开失败由侧栏重试，不冒充离开确认'])]
for mode, bg, fg, card in [('light', '#e6e9dc', '#20251e', '#f8f9f4'), ('dark', '#202a23', '#e4e9df', '#2d352d')]:
    image = Image.new('RGB', (1200, 780), bg)
    draw = ImageDraw.Draw(image)
    draw.text((28,20), 'R16 热修 · 实施前结构稿 · 2026-11-27', font=font, fill=fg)
    for box, rows in regions:
        draw.rounded_rectangle(box, 12, fill=card, outline=fg)
        for index, text in enumerate(rows):
            draw.text((box[0]+20, box[1]+25+index*60), text, font=font, fill=fg)
    image.save(p / f'{mode}.png')
