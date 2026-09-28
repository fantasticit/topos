"""S22 透明视频桌宠引擎初稿：双槽预解码、单前台、阶段动作与用户抢占。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
OUT = ROOT / "ux-01-transparent-video-engine.png"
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


def rounded(
    draw: ImageDraw.ImageDraw,
    box: tuple[int, int, int, int],
    fill: str,
    outline: str = LINE,
) -> None:
    draw.rounded_rectangle(box, radius=22, fill=fill, outline=outline, width=2)


image = Image.new("RGB", (WIDTH, HEIGHT), BG)
draw = ImageDraw.Draw(image)
draw.text((72, 48), "S22 · 透明视频桌宠引擎", font=font(42, True), fill=INK)
draw.text(
    (72, 108),
    "替换精灵逐帧管线：动作是完整透明视频，双槽先解码再切换；React 不参与逐帧播放。",
    font=font(21),
    fill=MUTED,
)

rounded(draw, (72, 176, 1728, 500), CARD)
draw.text((104, 204), "一次动作切换的三帧", font=font(27, True), fill=INK)

frames = [
    ("点击前", "A 槽是唯一前台", "idle 静帧 / 最新阶段", BLUE),
    ("预解码中", "B 槽加载目标动作", "A 保持可见，不闪白", PURPLE),
    ("180ms 切换后", "B 成为唯一前台", "A 停播并移除 ended", GREEN),
]
for index, (title, detail, footer, color) in enumerate(frames):
    left = 108 + index * 530
    rounded(draw, (left, 266, left + 472, 454), "#F8F9FB", color)
    draw.text((left + 24, 292), title, font=font(22, True), fill=INK)
    draw.text((left + 24, 334), detail, font=font(18), fill=MUTED)
    draw.rounded_rectangle((left + 24, 382, left + 448, 426), radius=12, fill=color)
    draw.text((left + 42, 391), footer, font=font(16, True), fill="white")
    if index < 2:
        draw.line((left + 484, 360, left + 516, 360), fill=LINE, width=5)
        draw.polygon([(left + 516, 360), (left + 500, 348), (left + 500, 372)], fill=LINE)

rounded(draw, (72, 536, 1110, 1048), CARD)
draw.text((104, 566), "单一动作控制器", font=font(27, True), fill=INK)
steps = [
    ("1", "输入归一化", "左点 / 中心点 / 右点 / 拖动 / 键盘", BLUE),
    ("2", "优先级裁决", "用户输入 > 等待确认 > 失败 > 执行 > 稀疏待机", PURPLE),
    ("3", "签发 generation", "新输入使旧加载、旧 ended 与旧恢复全部失效", GREEN),
    ("4", "播放器接管时间", "视频解码时钟驱动帧；不 setInterval，不逐帧 setState", AMBER),
    ("5", "动作结束", "回到此刻最新任务阶段；空闲停住，不建立随机循环", BLUE),
]
for index, (number, title, detail, color) in enumerate(steps):
    y = 640 + index * 76
    draw.ellipse((110, y, 152, y + 42), fill=color)
    draw.text((124, y + 6), number, font=font(18, True), fill="white")
    draw.text((176, y + 1), title, font=font(21, True), fill=INK)
    draw.text((420, y + 5), detail, font=font(16), fill=MUTED)

rounded(draw, (1150, 536, 1728, 1048), CARD)
draw.text((1182, 566), "动作与降级", font=font(27, True), fill=INK)
checks = [
    ("视频", "WebM VP9-alpha；macOS 可登记 HEVC-alpha", GREEN),
    ("动作", "idle / running / waiting / failed / review", BLUE),
    ("互动", "run-left / run-right / waving / jumping", PURPLE),
    ("静止", "空闲不循环；仅阶段变化与用户输入触发", AMBER),
    ("降级", "缺少视频时显示该动作海报帧，不恢复旧 WebGL", AMBER),
    ("禁用", "精灵 setInterval、RIFE 人体光流、双角色叠加", RED),
    ("减弱", "海报帧切换；保留状态与输入确认", PURPLE),
]
for index, (label, detail, color) in enumerate(checks):
    y = 638 + index * 55
    draw.rounded_rectangle((1184, y, 1268, y + 36), radius=10, fill=color)
    draw.text((1198, y + 6), label, font=font(15, True), fill="white")
    draw.text((1284, y + 6), detail, font=font(15), fill=INK)

draw.text(
    (1182, 1010),
    "性能预算：最多两路视频元素；只有前台播放；隐藏与空闲时无动画时钟。",
    font=font(15),
    fill=MUTED,
)

image.save(OUT)
print(OUT)
