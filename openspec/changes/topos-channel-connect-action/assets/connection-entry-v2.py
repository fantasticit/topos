# -*- coding: utf-8 -*-
"""连接恢复流程事前结构稿 v1；不包含真实账号或凭据。"""

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent
FONT = '/System/Library/Fonts/STHeiti Light.ttc'
image = Image.new('RGB', (1740, 780), '#ecefe9')
draw = ImageDraw.Draw(image)


def text(x, y, value, size=23, color='#202823'):
    draw.text((x, y), value, font=ImageFont.truetype(FONT, size), fill=color)


def button(x, y, label, dark=False, primary=False, width=180):
    fill = '#e6eaE5' if dark and primary else '#2e4939' if primary else '#333b34' if dark else '#e8ece7'
    foreground = '#171d19' if dark and primary else '#ffffff' if primary else '#e6eae5' if dark else '#202823'
    draw.rounded_rectangle((x, y, x + width, y + 48), radius=12, fill=fill)
    text(x + 18, y + 12, label, 21, foreground)


text(36, 30, '插件页与设置页统一入口 · v2 · 设计初稿（非实现截图）', 30)
for x, dark in [(32, False), (608, True), (1184, False)]:
    draw.rounded_rectangle((x, 100, x + 524, 736), radius=16, fill='#171d19' if dark else '#ffffff')
text(58, 126, 'V2-S1  插件列表', 26)
text(58, 210, '连接插件甲    需要配置', 25)
button(58, 280, '配置', primary=True)
text(58, 390, '卡片标题仍可查看详情', 22)
text(58, 445, '已连接也保留配置入口', 22)
text(58, 620, '唯一入口直接到设置配置页', 22)
text(634, 126, 'V2-S2  插件详情', 26, '#e6eae5')
text(634, 210, '连接插件甲    已连接', 25, '#e6eae5')
button(634, 280, '配置连接', dark=True, primary=True)
text(634, 390, '未连接 / 已连接 / 状态读取失败', 22, '#e6eae5')
text(634, 445, '均复用同一配置导航', 22, '#e6eae5')
text(634, 620, '多入口由用户在详情选择', 22, '#e6eae5')
text(1210, 126, 'V2-S3  现有设置配置页', 26)
text(1210, 210, '连接与配置', 30)
text(1210, 280, '授权验证 → 工作区与消息路由', 22)
text(1210, 350, '已连接 → 接收 / 发送 / 重连 / 移除', 22)
button(1210, 445, '返回')
text(1210, 580, '沿用原有加载、错误、取消与返回', 22)
text(1210, 630, '不再维护第二套授权表单', 22)
image.save(ROOT / 'connection-entry-v2.png')
