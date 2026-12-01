"""R29 事前交互结构稿，只使用测试数据。"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
version = sys.argv[1] if len(sys.argv) > 1 else 'v1'
for theme, bg, panel, fg, dim in [('dark','#141414','#232323','#eeeeee','#b8b8b8'),('light','#f7f7f7','#ffffff','#202020','#666666')]:
    im=Image.new('RGB',(1280,900),bg); d=ImageDraw.Draw(im)
    def text(x,y,s,size=18,color=None):
        d.text((x,y),s,font=ImageFont.truetype('/System/Library/Fonts/STHeiti Light.ttc',size),fill=color or fg)
    def box(r): d.rounded_rectangle(r,10,fill=panel,outline=dim)
    text(32,24,f'R29 · 事前初稿 {version} · 2026-11-30',28)
    text(32,67,'设计示意 / 测试数据 / 保留现有主题与透明侧栏，非真机截图',17,dim)
    for col,state in enumerate(['默认','悬停 / 选中','键盘焦点']):
        x=32+col*410; text(x,116,state,21); box((x,155,x+380,345))
        for j,title in enumerate(['整理测试资料','核对测试变更','生成测试报告']):
            y=180+j*50
            if j: d.rectangle((x+28,y+3,x+44,y+19),outline=fg,width=2)
            text(x+(54 if j else 28),y,title,18)
            text(x+234,y,'18 小时前',15,dim)
            if col: text(x+340,y,'×',18)
    text(32,365,'固定状态轨道 + 可选来源图标 + 可收缩标题 + 时间 + 固定动作槽；交互不移动坐标',18)
    text(32,400,'普通标题无来源占位；来源图标来自声明；多运行时采用最近实际任务，固定绑定优先',17,dim)
    if version in ('v2', 'v3'): text(32,425,'收件箱：双按钮固定预留 56px；已处理任务直接使用快照来源',17,dim)
    if version == 'v3': text(32,442,'时间列固定 5em，文字左对齐；时间更新不改变标题宽度，操作槽独立',15,dim)
    box((32,470 if version == 'v3' else 452,570,760)); text(52,472,'身份与执行过程',23)
    d.ellipse((54,519,86,551),fill=fg); text(100,524,'测试伙伴',18)
    text(52,574,'运行时回复正文（无过程事件时无入口）',18)
    text(52,620,'处理记录  ∨   2 项',18)
    text(72,662,'工具调用 → 参数 → 输出 → 完成状态',17,dim)
    text(52,708,'本轮用量独立脚注；读取失败 → 重试',17)
    box((600,452,1248,760)); text(620,472,'运行时读取与恢复',23)
    text(620,524,'读取中 → 当前档案已启用 → 本次任务范围',18)
    text(620,571,'读取失败：连接恢复后重试，保留稳定错误码',18)
    text(620,616,'[重新读取]    [Agent 运行时设置]',18)
    text(620,663,'设置 → 对应插件配置 → 授权运行 → 返回',18)
    text(620,708,'拒绝授权不执行；导航失败可见，可再次尝试',17,dim)
    text(32,806,'头像：内置资源去装饰边，圆框一次裁切；自定义头像不额外缩放。DPR 1 / 2 / 3 核对',18)
    text(32,846,'窄侧栏 220px：仅标题省略；时间与动作不互遮。无新增运动，减少动态效果保持一致',17,dim)
    im.save(Path(__file__).with_name(f'draft-{theme}.png' if version == 'v1' else f'draft-{version}-{theme}.png'))
