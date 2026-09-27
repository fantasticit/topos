"""S18 独立桌宠透明层级初稿：角色命中区透明，只有展开后的工具栏保留实体表面。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[3]
ATLAS = REPO / "packages/topos-plugin-desktop-pet/assets/pets/obsidian-bunny.webp"
OUT = ROOT / "ux-12-standalone-transparency.png"
WIDTH, HEIGHT = 1600, 960


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


def checker(size: tuple[int, int]) -> Image.Image:
    image = Image.new("RGBA", size, "#E8EBF0")
    draw = ImageDraw.Draw(image)
    step = 28
    for y in range(0, size[1], step):
        for x in range(0, size[0], step):
            if (x // step + y // step) % 2 == 0:
                draw.rectangle((x, y, x + step - 1, y + step - 1), fill="#F7F8FA")
    return image


canvas = Image.new("RGB", (WIDTH, HEIGHT), "#F3F5F8")
draw = ImageDraw.Draw(canvas)
draw.text((64, 44), "S18 · 独立桌宠透明层级", font=font(40, True), fill="#181B20")
draw.text(
    (64, 100),
    "窗口、WebView、页面根节点与桌宠按钮四层都必须透明；只有用户展开的快捷工具栏绘制实体表面。",
    font=font(21),
    fill="#656B75",
)

atlas = Image.open(ATLAS).convert("RGBA")
pet = atlas.crop((0, 0, 192, 208))
pet.thumbnail((330, 360), Image.Resampling.LANCZOS)

panels = [
    ("当前缺陷", "命中按钮被组件库刷成实体底色", True),
    ("目标状态", "角色周围直接透出桌面；工具栏按需出现", False),
]
for index, (title, subtitle, broken) in enumerate(panels):
    left = 64 + index * 752
    top = 172
    panel = checker((704, 690))
    panel_draw = ImageDraw.Draw(panel)
    panel_draw.rounded_rectangle((0, 0, 703, 689), radius=24, outline="#CCD1D9", width=2)
    panel_draw.text((28, 24), title, font=font(28, True), fill="#181B20")
    panel_draw.text((28, 66), subtitle, font=font(17), fill="#656B75")
    stage = (142, 118, 562, 538)
    if broken:
        panel_draw.rounded_rectangle(stage, radius=28, fill="#141417")
        panel_draw.line((stage[0] + 105, stage[1], stage[0] + 105, stage[3]), fill="#34343A", width=2)
        panel_draw.line((stage[0] + 210, stage[1], stage[0] + 210, stage[3]), fill="#34343A", width=2)
    pet_x = (704 - pet.width) // 2
    panel.alpha_composite(pet, (pet_x, 148))
    panel_draw = ImageDraw.Draw(panel)
    toolbar = (112, 530, 592, 628)
    panel_draw.rounded_rectangle(toolbar, radius=49, fill="#18191E")
    for x in (232, 352, 472):
        panel_draw.line((x, 553, x, 605), fill="#44464F", width=2)
    for x in (172, 292, 412, 532):
        panel_draw.ellipse((x - 15, 564, x + 15, 594), outline="#F5F6F8", width=4)
    label = "× 不允许" if broken else "✓ 透明命中区"
    color = "#B42318" if broken else "#147A42"
    panel_draw.rounded_rectangle((28, 630, 210, 670), radius=20, fill="#FFFFFF")
    panel_draw.text((47, 638), label, font=font(17, True), fill=color)
    canvas.paste(panel, (left, top))

draw.text(
    (64, 888),
    "验收：工具栏关闭时只看见角色与光效；展开后仅工具栏不透明。亮色、暗色及任意宠物均使用同一透明规则。",
    font=font(20),
    fill="#4F5661",
)
canvas.save(OUT)
print(OUT)
