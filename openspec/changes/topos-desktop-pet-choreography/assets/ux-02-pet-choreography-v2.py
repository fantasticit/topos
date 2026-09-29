"""S1 第二稿桌宠编排初稿（实机验收后修订）：部位互动、关键帧节奏、两种舞台的拖拽、程序化跳跃、减少动态效果。

用内置宠物「麻衣学姐」（假跳）与「蔷薇女仆」（真跳）的图集真实关键帧绘制；亮、暗两版各出一张。
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
PETS = ROOT.parents[3] / "packages/topos-plugin-desktop-pet/assets/pets"
W, H = 1800, 1560
THEMES = {
    "light": dict(bg="#F4F5F8", card="#FFFFFF", ink="#17191D", muted="#5F6570", line="#D7DAE1"),
    "dark": dict(bg="#15171B", card="#1E2126", ink="#ECEEF2", muted="#A3A9B4", line="#343942"),
}
BLUE, GREEN, AMBER, RED, PURPLE = "#3B82F6", "#22A559", "#D98A1C", "#E0483A", "#8B5CF6"


def font(size, bold=False):
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


def key(pet, row, col, height=170):
    hd = PETS / "hd" / f"{pet}.webp"
    atlas = Image.open(hd if hd.exists() else PETS / f"{pet}.webp").convert("RGBA")
    cw, ch = atlas.width // 8, atlas.height // 11
    cell = atlas.crop((col * cw, row * ch, (col + 1) * cw, (row + 1) * ch))
    return cell.resize((int(cw * height / ch), height), Image.LANCZOS)


def paste(img, sprite, x, y, lift=0, scale_y=1.0):
    if scale_y != 1.0:
        sprite = sprite.resize((sprite.width, int(sprite.height * scale_y)), Image.LANCZOS)
    img.alpha_composite(sprite, (int(x), int(y - sprite.height - lift)))


def card(d, t, box, title, note):
    d.rounded_rectangle(box, radius=22, fill=t["card"], outline=t["line"], width=2)
    d.text((box[0] + 28, box[1] + 22), title, font=font(26, True), fill=t["ink"])
    d.text((box[0] + 28, box[1] + 60), note, font=font(18), fill=t["muted"])


def render(theme):
    t = THEMES[theme]
    img = Image.new("RGBA", (W, H), t["bg"])
    d = ImageDraw.Draw(img)
    d.text((64, 40), "S1 v2 · 桌宠编排（实机验收后修订）· 2026-09-27 · 初稿", font=font(38, True), fill=t["ink"])
    d.text((64, 96), "一律用图集真实关键帧、片段之间硬切；跑步原地；按人物部位回应；独立窗口拖拽 1:1 跟手、原地放下。", font=font(20), fill=t["muted"])

    # A 部位地图
    card(d, t, (64, 150, 880, 700), "A · 人物部位：点击与抚摸", "抚摸 = 不按键在同一部位累计划动 80px；路过不算，回应播放中不打断。")
    ox, oy, bw, bh = 160, 250, 300, 420
    pet = key("mai-senpai", 0, 0, bh)
    img.alpha_composite(pet, (ox + (bw - pet.width) // 2, oy))
    d.rectangle((ox, oy, ox + bw, oy + bh * 0.33), outline=BLUE, width=3)
    d.rectangle((ox + bw / 3, oy + bh * 0.33, ox + bw * 2 / 3, oy + bh * 0.7), outline=GREEN, width=3)
    d.rectangle((ox + bw / 3, oy + bh * 0.7, ox + bw * 2 / 3, oy + bh), outline=AMBER, width=3)
    d.rectangle((ox, oy + bh * 0.33, ox + bw / 3, oy + bh), outline=PURPLE, width=3)
    d.rectangle((ox + bw * 2 / 3, oy + bh * 0.33, ox + bw, oy + bh), outline=PURPLE, width=3)
    rows = [
        (BLUE, "头部（上 1/3）", "点击 / 抚摸：害羞（waiting）"),
        (GREEN, "身体", "抚摸：挥手；点击：挥手 / 跳跃 / 查看 随机"),
        (AMBER, "腿脚（下 30%）", "点击 / 抚摸：跳起来"),
        (PURPLE, "左右两侧", "点击：原地往那边跑；抚摸按身体算"),
    ]
    for i, (color, name, text) in enumerate(rows):
        y = 280 + i * 90
        d.rectangle((500, y, 520, y + 20), fill=color)
        d.text((532, y - 4), name, font=font(20, True), fill=t["ink"])
        d.text((532, y + 26), text, font=font(17), fill=t["muted"])

    # B 关键帧节奏
    card(d, t, (912, 150, 1736, 700), "B · 真实关键帧，片段之间硬切", "不用插值条带（插值帧会把肢体融成重影）；任何时刻只画一个角色。")
    d.text((940, 250), "挥手：正放再倒放，回到起始站姿（6 FPS）", font=font(18, True), fill=t["ink"])
    for i, col in enumerate([0, 1, 2, 3, 2, 1, 0]):
        paste(img, key("mai-senpai", 3, col, 150), 940 + i * 108, 440)
        d.text((975 + i * 108, 446), str(col), font=font(16), fill=t["muted"])
    d.text((940, 490), "跑步：8 张关键帧只正放、原地（10 FPS）", font=font(18, True), fill=t["ink"])
    for i in range(7):
        paste(img, key("mai-senpai", 2, i, 150), 940 + i * 108, 680)

    # C 拖拽
    card(d, t, (64, 730, 880, 1080), "C · 拖拽：两种舞台", "输入框旁：弹簧跟手、快甩有抛物线，夹在输入区上方；独立窗口：1:1 跟手、松手原地放下。")
    paste(img, key("rose-maid", 4, 2, 140), 110, 1010)
    d.text((110, 1016), "输入框旁：拎起停在腾空帧", font=font(16), fill=t["muted"])
    d.arc((260, 860, 520, 1100), 200, 340, fill=PURPLE, width=3)
    d.line((110, 1042, 540, 1042), fill=AMBER, width=2)
    d.text((300, 1046), "地面 = 锚点，不压输入区", font=font(15), fill=AMBER)
    d.rectangle((600, 850, 840, 1030), outline=t["line"], width=2)
    paste(img, key("mai-senpai", 0, 0, 150), 660, 1020)
    d.text((600, 1038), "独立窗口：停在待机姿势", font=font(15), fill=t["muted"])

    # D 程序化跳跃
    card(d, t, (912, 730, 1736, 1080), "D · 程序化跳跃（13 只跳跃素材不离地）", "跳跃帧被放大 1.2–1.7 倍、脚不离地 → 改为当前画面整体抛物线起落。")
    fake = key("mai-senpai", 4, 0, 150)
    paste(img, fake, 950, 1040)
    d.line((950, 900, 950 + fake.width, 1040), fill=RED, width=4)
    d.text((950, 1046), "不再播放", font=font(15), fill=RED)
    idle = key("mai-senpai", 0, 0, 150)
    for i, (lift, sy, label) in enumerate([(0, 0.88, "起跳前压"), (70, 1.04, "腾空"), (0, 0.9, "落地压")]):
        paste(img, idle, 1150 + i * 180, 1040, lift, sy)
        d.text((1150 + i * 180, 1046), label, font=font(15), fill=t["muted"])

    # E 减少动态效果
    card(d, t, (64, 1110, 1736, 1500), "E · 减少动态效果", "停在片段首帧；不甩抛、不挤压、不程序化跳跃；一次性回应在首帧停留 1.2 秒后回到当时的任务状态。")
    for i, (row, label) in enumerate([(0, "待机"), (3, "点击：挥手首帧"), (7, "1.2 秒后：运行中"), (6, "排队"), (8, "待确认")]):
        paste(img, key("mai-senpai", row, 0, 200), 130 + i * 300, 1460)
        d.text((130 + i * 300, 1466), label, font=font(16), fill=t["muted"])
    return img.convert("RGB")


for name in THEMES:
    render(name).save(ROOT / f"ux-02-pet-choreography-v2-{name}.png")
