"""S1 视频片段桌宠初稿：片段契约、双缓冲衔接、交互、行走、任务状态、减少动态效果。

插图帧抽自参考实现 dsh-pet 的素材（MIT，见 reference-frames/NOTICE.md），亮、暗两版各出一张。
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
FRAMES = ROOT / "reference-frames"
W, H = 1800, 1640
THEMES = {
    "light": dict(bg="#F4F5F8", card="#FFFFFF", ink="#17191D", muted="#5F6570", line="#D7DAE1"),
    "dark": dict(bg="#15171B", card="#1E2126", ink="#ECEEF2", muted="#A3A9B4", line="#343942"),
}
BLUE, GREEN, AMBER, RED, PURPLE = "#3B82F6", "#22A559", "#D98A1C", "#E0483A", "#8B5CF6"


def font(size, bold=False):
    return ImageFont.truetype(f"/System/Library/Fonts/STHeiti {'Medium' if bold else 'Light'}.ttc", size)


def frame(name, width=260, mirror=False):
    im = Image.open(FRAMES / f"{name}.png").convert("RGBA")
    im = im.crop((140, 0, 500, 360))
    if mirror:
        im = im.transpose(Image.FLIP_LEFT_RIGHT)
    return im.resize((width, width), Image.LANCZOS)


def paste(img, sprite, x, y, alpha=1.0):
    if alpha < 1:
        sprite = sprite.copy()
        sprite.putalpha(sprite.getchannel("A").point(lambda v: int(v * alpha)))
    img.alpha_composite(sprite, (int(x), int(y)))


def card(d, t, box, title, note):
    d.rounded_rectangle(box, radius=22, fill=t["card"], outline=t["line"], width=2)
    d.text((box[0] + 28, box[1] + 22), title, font=font(26, True), fill=t["ink"])
    d.text((box[0] + 28, box[1] + 60), note, font=font(18), fill=t["muted"])


def arrow(d, a, b, color):
    d.line([a, b], fill=color, width=3)
    d.polygon([b, (b[0] - 12, b[1] - 7), (b[0] - 12, b[1] + 7)], fill=color)


def render(theme):
    t = THEMES[theme]
    img = Image.new("RGBA", (W, H), t["bg"])
    d = ImageDraw.Draw(img)
    d.text((64, 40), "S1 · 视频片段桌宠（严格参照 dsh-pet）· v1 · 2026-09-27 · 初稿", font=font(38, True), fill=t["ink"])
    d.text((64, 96), "每个动作是一段透明视频，首尾都是同一个标准站姿；双缓冲就绪后切换、180ms 淡入；播完按权重接下一段。", font=font(20), fill=t["muted"])

    card(d, t, (64, 150, 1736, 520), "A · 片段契约（素材验收门槛）", "640×360、24 FPS、3–10 秒；首帧与末帧 = 标准站姿（与待机首帧差 ≤ 8）；脚底线 y=330；人物居中；全程不越出 10% 安全边。")
    for i, (name, label) in enumerate([("idle0", "待机首帧 = 标准站姿"), ("click0", "点击回应首帧"), ("click_mid", "中段自由发挥"), ("click_end", "末帧回到标准站姿")]):
        paste(img, frame(name, 240), 110 + i * 330, 250)
        d.text((110 + i * 330, 494), label, font=font(17), fill=t["muted"])
    for i in range(3):
        arrow(d, (360 + i * 330, 380), (430 + i * 330, 380), GREEN if i != 1 else t["muted"])
    d.line((100, 470, 1400, 470), fill=AMBER, width=2)
    d.text((1420, 458), "脚底线 y=330", font=font(17), fill=AMBER)

    card(d, t, (64, 550, 880, 930), "B · 衔接：双缓冲 + 180ms 淡入", "新片段首帧可显示后才换前台；因首尾同一站姿，淡入读作过渡而不是重影。")
    paste(img, frame("click_end", 220), 110, 680)
    paste(img, frame("idle0", 220), 480, 680)
    paste(img, frame("click_end", 220), 300, 680, 0.5)
    paste(img, frame("idle0", 220), 300, 680, 0.5)
    d.text((110, 905), "旧片段末帧", font=font(16), fill=t["muted"])
    d.text((300, 905), "淡入中（两者几乎重合）", font=font(16), fill=t["muted"])
    d.text((480, 905), "新片段首帧", font=font(16), fill=t["muted"])

    card(d, t, (912, 550, 1736, 930), "C · 交互", "点击：挤压 + 随机回应；拖拽：拎起悬空 + 跟手；快甩仅输入框旁；右键：快捷栏。")
    paste(img, frame("click_mid", 220), 950, 680)
    d.text((960, 905), "点击回应", font=font(16), fill=t["muted"])
    paste(img, frame("drag", 220), 1200, 660)
    d.text((1210, 905), "被拎起悬空", font=font(16), fill=t["muted"])
    d.arc((1390, 700, 1700, 960), 200, 340, fill=PURPLE, width=3)
    d.text((1450, 880), "快甩（仅输入框旁）", font=font(16), fill=PURPLE)

    card(d, t, (64, 960, 1736, 1300), "D · 行走：首尾静止段 + 中段位移与画面同步", "输入框旁：按视频 currentTime 平移（前 leadSec、后 tailSec 静止）；独立窗口：原地播放，不移动窗口。朝向靠整体镜像。")
    for i, (name, label) in enumerate([("run_lead", "0–lead：原地起步"), ("run_mid", "中段：随画面平移"), ("run_mid2", "中段"), ("run_end", "尾段：原地收步")]):
        paste(img, frame(name, 220), 120 + i * 300 + i * 60, 1060)
        d.text((120 + i * 360, 1284), label, font=font(16), fill=t["muted"])
    arrow(d, (420, 1180), (1060, 1180), BLUE)

    card(d, t, (64, 1330, 1736, 1600), "E · 任务状态六档（循环播放）与减少动态效果", "排队=思考 · 运行中=忙碌 · 待确认=等待 · 出错=垂头（一次）· 完成=庆祝（一次）；减少动态效果：停在首帧、不淡入不挤压不甩抛，一次性片段 1.2 秒后收尾。")
    for i, (name, label) in enumerate([("think", "思考"), ("work", "忙碌"), ("wait", "等待确认"), ("success", "完成"), ("error", "出错")]):
        paste(img, frame(name, 170), 120 + i * 320, 1420)
        d.text((150 + i * 320, 1580), label, font=font(16), fill=t["muted"])
    return img.convert("RGB")


for name in THEMES:
    render(name).save(ROOT / f"ux-01-video-clips-{name}.png")
