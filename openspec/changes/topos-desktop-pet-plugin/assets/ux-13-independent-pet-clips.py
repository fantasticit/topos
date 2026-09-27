"""S19 独立动作片段初稿：最新输入抢占、单一前台、无光流形变。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "ux-13-independent-pet-clips.png"
WIDTH, HEIGHT = 1800, 1120
BG = "#F4F5F8"
CARD = "#FFFFFF"
INK = "#17191D"
MUTED = "#666C76"
LINE = "#D7DAE1"
BLUE = "#2563EB"
PURPLE = "#7C3AED"
GREEN = "#16803A"
AMBER = "#B45309"
RED = "#B42318"


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


def rounded(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], fill: str, outline: str = LINE) -> None:
    draw.rounded_rectangle(box, radius=22, fill=fill, outline=outline, width=2)


image = Image.new("RGB", (WIDTH, HEIGHT), BG)
draw = ImageDraw.Draw(image)
draw.text((72, 48), "S19 · 独立动作片段与可中断播放", font=font(42, True), fill=INK)
draw.text(
    (72, 108),
    "参考 dsh-pet 的切换边界：每次只有一个前台动作；新输入立即使旧动作失效；素材帧不做整角色光流形变。",
    font=font(21),
    fill=MUTED,
)

rounded(draw, (72, 176, 1728, 514), CARD)
draw.text((104, 204), "输入与任务状态只产生动作请求", font=font(27, True), fill=INK)

requests = [
    ("任务阶段", "waiting / running / review / failed", "基础状态", BLUE),
    ("左侧点击", "左向动作 · 立即切换", "抢占动作", PURPLE),
    ("本体点击", "挥手 / 跳跃交替", "抢占动作", GREEN),
    ("右侧点击", "右向动作 · 立即切换", "抢占动作", AMBER),
]
for index, (title, detail, badge, color) in enumerate(requests):
    left = 108 + index * 398
    rounded(draw, (left, 274, left + 356, 446), "#F8F9FB", color)
    draw.text((left + 22, 300), title, font=font(22, True), fill=INK)
    draw.text((left + 22, 342), detail, font=font(16), fill=MUTED)
    draw.rounded_rectangle((left + 22, 389, left + 112, 423), radius=10, fill=color)
    draw.text((left + 34, 394), badge, font=font(14, True), fill="white")

rounded(draw, (72, 550, 1086, 1048), CARD)
draw.text((104, 580), "可中断动作控制器", font=font(27, True), fill=INK)
steps = [
    ("1", "签发 generation", "每次请求获得唯一序号", BLUE),
    ("2", "预备目标片段", "解码完成前保留当前画面", PURPLE),
    ("3", "切为唯一前台", "旧槽取消计时与完成回调", GREEN),
    ("4", "只收前台 ended", "过期完成事件直接丢弃", AMBER),
    ("5", "恢复最新任务阶段", "不回放旧队列，不自动漫游", BLUE),
]
for index, (number, title, detail, color) in enumerate(steps):
    y = 654 + index * 70
    draw.ellipse((110, y, 150, y + 40), fill=color)
    draw.text((124, y + 6), number, font=font(18, True), fill="white")
    draw.text((172, y + 2), title, font=font(21, True), fill=INK)
    draw.text((430, y + 5), detail, font=font(17), fill=MUTED)

rounded(draw, (1126, 550, 1728, 1048), CARD)
draw.text((1158, 580), "资产与渲染门禁", font=font(27, True), fill=INK)
checks = [
    ("删除", "RIFE 补帧与 GPU 双帧混合", RED),
    ("保留", "透明画布、高清整数缩放、绝对时间轴", GREEN),
    ("要求", "每个动作独立姿势帧，完整行验收", BLUE),
    ("禁止", "同一角色两张整身图之间做光流形变", RED),
    ("降级", "素材未重做时只播原始关键帧", AMBER),
    ("减弱动态", "固定动作首帧，交互仍有状态反馈", PURPLE),
]
for index, (label, detail, color) in enumerate(checks):
    y = 654 + index * 58
    draw.rounded_rectangle((1160, y, 1240, y + 36), radius=10, fill=color)
    draw.text((1174, y + 6), label, font=font(15, True), fill="white")
    draw.text((1260, y + 5), detail, font=font(16), fill=INK)

draw.text(
    (1158, 1000),
    "预算：空闲无 rAF；同一时刻只解码当前动作；旧动作不可继续回调。",
    font=font(16),
    fill=MUTED,
)

image.save(OUT)
print(OUT)
