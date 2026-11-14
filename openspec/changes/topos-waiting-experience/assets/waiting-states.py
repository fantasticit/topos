"""生成等待体验的局部 UX 初稿；在 macOS 用 Pillow 运行。"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT = "/System/Library/Fonts/Hiragino Sans GB.ttc"
im = Image.new("RGB", (1160, 820), "#f2f2f5")
d = ImageDraw.Draw(im)


def label(x, y, value, size=14, color="#1b1b1e"):
    d.text((x, y), value, font=ImageFont.truetype(FONT, size), fill=color)


def box(x, y, w, h, fill, radius=10):
    d.rounded_rectangle((x, y, x + w, y + h), radius=radius, fill=fill)


label(32, 26, "小搭 · 等待状态", 29)
label(32, 68, "UX 初稿  V1     2026-11-14     局部示意 / 非运行截图", color="#50505a")


def frame(x, y, title, dark=False):
    fg = "#f2f2f5" if dark else "#1b1b1e"
    muted = "#b7b7c0" if dark else "#50505a"
    shape = "#343439" if dark else "#ebebef"
    box(x, y, 520, 212, "#202024" if dark else "#ffffff", 14)
    label(x + 16, y + 13, title, 17, fg)
    return fg, muted, shape


fg, muted, shape = frame(32, 106, "W1  首次打开 · 知识库")
label(48, 157, "当前工作区       刷新     交给 AI 整理", color=muted)
for j, w in enumerate((82, 103, 69)):
    box(48, 192 + j * 25, w, 10, shape, 5)
for j, w in enumerate((173, 272, 236)):
    box(184, 190 + j * 25, w, 12, shape, 6)
label(48, 280, "固定工具栏 → 300ms 后占位 → 正文原位出现", 13, muted)

fg, muted, shape = frame(584, 106, "W2  刷新及失败 · 日历", True)
label(600, 157, "11 月     今天     刷新", color=fg)
label(600, 193, "16         17  项目讨论         18", color=fg)
box(600, 224, 485, 38, shape)
label(611, 233, "无法刷新，仍显示上一次结果。", color=fg)
label(1016, 233, "重试", color="#9ce1c7")
label(600, 280, "已有内容、视图及焦点保留；反馈只在刷新入口", 13, muted)

fg, muted, shape = frame(32, 332, "W3  短提交 / 可回滚写入")
label(48, 384, "工作区名称       项目资料")
box(403, 373, 94, 35, shape)
label(427, 381, "保存")
label(48, 430, "项目资料                               正在保存", color=muted)
label(48, 465, "保存失败，名称已还原。      重试", color="#982827")
label(48, 505, "按钮等宽；保留草稿；重试回到操作位置", 13, muted)

fg, muted, shape = frame(584, 332, "W4  附件与跨页作业", True)
label(600, 386, "正在上传  项目资料", color=fg)
label(600, 415, "已上传 4 / 8 MB                      取消", color=muted)
box(600, 446, 424, 4, shape, 2)
box(600, 446, 212, 4, "#75c8aa", 2)
label(600, 474, "上传完成 → 原位显示附件", color=fg)
label(600, 505, "只有可停止的阶段显示取消；只报已确认的进度", 13, muted)

fg, muted, shape = frame(32, 558, "W5  对话 · 首字前与流式正文")
label(48, 614, "正在读取文件", color=muted)
label(48, 652, "已读取资料。接下来按时间顺序整理结论。", color=fg)
box(379, 650, 2, 20, "#29725d", 1)
label(48, 698, "复制      停止", color=muted)
label(48, 733, "真实阶段 → 正文向下生长 → 完成动作", 13, muted)

fg, muted, shape = frame(584, 558, "W6  减少动态效果 · 静态反馈", True)
label(600, 615, "目录正在更新", color=fg)
for j, w in enumerate((275, 182, 224)):
    box(600, 652 + j * 19, w, 9, shape, 5)
label(600, 733, "无移动光带、旋转或光标闪动；文案和状态仍在", 13, muted)

im.save(Path(__file__).with_suffix(".png"))
