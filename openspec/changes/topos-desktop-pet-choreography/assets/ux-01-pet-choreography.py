"""S1 桌宠编排初稿：动作链、点击、拖拽甩抛、任务状态、独立窗口与减少动态效果。

用内置宠物「麻衣学姐」的真实动作帧绘制；亮、暗两版各出一张。
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[3]
STRIPS = REPO / "packages/topos-plugin-desktop-pet/assets/pets/smooth/mai-senpai"
COUNTS = [54, 72, 72, 36, 45, 72, 54, 54, 54]
W, H = 1800, 1500

THEMES = {
    "light": dict(bg="#F4F5F8", card="#FFFFFF", ink="#17191D", muted="#5F6570", line="#D7DAE1"),
    "dark": dict(bg="#15171B", card="#1E2126", ink="#ECEEF2", muted="#A3A9B4", line="#343942"),
}
BLUE, GREEN, AMBER, RED, PURPLE = "#3B82F6", "#22A559", "#D98A1C", "#E0483A", "#8B5CF6"


def font(size, bold=False):
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


def frame(row, index, height=150):
    strip = Image.open(STRIPS / f"row-{row}.webp").convert("RGBA")
    cols = 12
    cw = strip.width // cols
    rows = (COUNTS[row] + cols - 1) // cols
    ch = strip.height // rows
    index = max(0, min(COUNTS[row] - 1, index))
    cell = strip.crop(((index % cols) * cw, (index // cols) * ch, (index % cols + 1) * cw, (index // cols + 1) * ch))
    return cell.resize((int(cw * height / ch), height), Image.LANCZOS)


def paste(img, sprite, x, y, scale_y=1.0, alpha=1.0):
    if scale_y != 1.0:
        sprite = sprite.resize((sprite.width, max(1, int(sprite.height * scale_y))), Image.LANCZOS)
    if alpha < 1.0:
        a = sprite.getchannel("A").point(lambda v: int(v * alpha))
        sprite = sprite.copy()
        sprite.putalpha(a)
    img.alpha_composite(sprite, (int(x), int(y - sprite.height)))


def card(d, t, box, title, note):
    d.rounded_rectangle(box, radius=22, fill=t["card"], outline=t["line"], width=2)
    d.text((box[0] + 28, box[1] + 22), title, font=font(26, True), fill=t["ink"])
    d.text((box[0] + 28, box[1] + 60), note, font=font(18), fill=t["muted"])


def chip(d, x, y, text, color):
    w = d.textlength(text, font=font(17)) + 24
    d.rounded_rectangle((x, y, x + w, y + 30), radius=15, outline=color, width=2)
    d.text((x + 12, y + 4), text, font=font(17), fill=color)
    return x + w + 10


def arrow(d, a, b, color, width=3):
    d.line([a, b], fill=color, width=width)
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = max(1.0, (dx * dx + dy * dy) ** 0.5)
    ux, uy = dx / n, dy / n
    d.polygon([b, (b[0] - 14 * ux + 7 * uy, b[1] - 14 * uy - 7 * ux), (b[0] - 14 * ux - 7 * uy, b[1] - 14 * uy + 7 * ux)], fill=color)


def render(theme):
    t = THEMES[theme]
    img = Image.new("RGBA", (W, H), t["bg"])
    d = ImageDraw.Draw(img)
    d.text((64, 40), "S1 · 桌宠编排（严格参照 dsh-pet）· v1 · 2026-09-27 · 初稿", font=font(38, True), fill=t["ink"])
    d.text((64, 96), "片段始终在播；片段播完才选下一段；只有点击、拖拽与任务状态可以打断。移动是真的位移，跑步片段只在位移时出现。", font=font(20), fill=t["muted"])

    # A 动作链
    card(d, t, (64, 150, 1736, 470), "A · 自主动作链（权重：待机 55 / 漫游 20 / 小动作 25）", "每段播完按权重抽下一段；同姿态族之间 140ms 交叉淡入，正面↔侧身硬切（不合成两种朝向的角色）。")
    seq = [(0, 20, "待机 · 一整段"), (3, 18, "小动作 · 挥手"), (0, 30, "待机"), (1, 20, "漫游 · 真实位移"), (0, 5, "待机")]
    x = 100
    for i, (row, idx, label) in enumerate(seq):
        dx = 260
        paste(img, frame(row, idx, 170), x, 440)
        if label:
            d.text((x, 446 - 200), label, font=font(18), fill=t["ink"])
        if i < len(seq) - 1:
            color = GREEN if (row in (0, 3) and seq[i + 1][0] in (0, 3)) else AMBER
            arrow(d, (x + 150, 330), (x + dx - 20, 330), color)
            if i == 3:
                arrow(d, (x + 20, 420), (x + 140, 420), BLUE, 4)
        x += dx
    chip(d, 1440, 250, "绿：交叉淡入 140ms", GREEN)
    chip(d, 1440, 290, "橙：跨姿态族硬切", AMBER)
    chip(d, 1440, 330, "蓝：跑步 2× 播放 + 窗口位移", BLUE)

    # B 点击
    card(d, t, (64, 500, 880, 860), "B · 点击：Q 弹挤压 + 回应片段", "按下不响应；松开且未超过 5px 拖动阈值才算点击。")
    base = frame(3, 0, 170)
    for i, (sy, lab) in enumerate([(1.0, "0ms"), (0.62, "100ms 压到最低"), (1.06, "160ms 回弹过冲"), (1.0, "220ms → 挥手")]):
        paste(img, base if i < 3 else frame(3, 16, 170), 100 + i * 195, 820, sy)
        d.text((100 + i * 195, 826), lab, font=font(16), fill=t["muted"])

    # C 拖拽甩抛
    card(d, t, (912, 500, 1736, 860), "C · 拖拽与甩抛", "拿起→悬空保持→弹簧跟手；快甩按抛物线飞行、撞边反弹、落地挤压；慢放原地放下。")
    paste(img, frame(4, 0, 130), 950, 800)
    d.text((950, 808), "拿起", font=font(16), fill=t["muted"])
    paste(img, frame(4, 18, 130), 1090, 700)
    d.text((1090, 708), "悬空跟手", font=font(16), fill=t["muted"])
    pts = [(1230 + k * 16, 790 - (100 - (k - 10) ** 2) * 1.6) for k in range(21)]
    d.line(pts, fill=PURPLE, width=3)
    paste(img, frame(4, 18, 100), 1340, 740, 1.0, 0.55)
    paste(img, frame(4, 40, 130), 1560, 800, 0.78)
    d.text((1540, 808), "落地挤压 → 待机", font=font(16), fill=t["muted"])

    # D 任务状态
    card(d, t, (64, 890, 880, 1180), "D · 任务状态接管动作链", "状态片段循环播放；互动结束后回到当时最新的状态；完成播一次挥手。")
    for i, (row, lab, col) in enumerate([(7, "运行中 · 工作循环", BLUE), (6, "排队 · 等待循环", BLUE), (8, "待确认 · 查看循环", AMBER), (5, "出错 · 播一次", RED)]):
        paste(img, frame(row, 20, 130), 110 + i * 195, 1170)
        d.text((100 + i * 195, 960 + 0), "", font=font(16))
        chip(d, 96 + i * 195, 1000, lab, col)

    # E 独立窗口
    card(d, t, (912, 890, 1736, 1180), "E · 独立窗口", "漫游与甩抛移动整个窗口，不越出当前屏幕工作区；右键打开快捷栏。")
    d.rectangle((1000, 995, 1250, 1165), outline=t["line"], width=2)
    paste(img, frame(0, 0, 150), 1060, 1150)
    d.rectangle((1075, 1010, 1175, 1152), outline=GREEN, width=3)
    d.text((1270, 1000), "绿框：可交互身体区", font=font(18), fill=GREEN)
    d.text((1270, 1036), "灰框：窗口，其余区域穿透到下层应用", font=font(18), fill=t["muted"])
    d.text((1270, 1072), "拖拽 / 快捷栏打开期间整窗可交互", font=font(18), fill=t["muted"])

    # F 减少动态效果
    card(d, t, (64, 1210, 1736, 1460), "F · 减少动态效果（prefers-reduced-motion: reduce）", "停在当前状态片段首帧；不漫游、不甩抛、不挤压、不淡入；拖拽仍可移动位置，点击仍给出文字反馈。")
    for i, row in enumerate([0, 7, 6, 8, 5]):
        paste(img, frame(row, 0, 150), 120 + i * 220, 1440)
    return img.convert("RGB")


for name in THEMES:
    render(name).save(ROOT / f"ux-01-pet-choreography-{name}.png")
