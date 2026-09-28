"""把二十只 v2 图集的 11×8 姿态压成一张最终视觉验收图。"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


ASSETS = Path(__file__).resolve().parents[4] / "packages/topos-plugin-desktop-pet/assets/pets"
OUT = Path(__file__).resolve().parent / "qa-01-all-pets-motion.png"
IDS = [
    "mai-senpai",
    "obsidian-bunny",
    "cyber-succubus",
    "crimson-fox-agent",
    "nocturne-catgirl",
    "urban-witch",
    "azure-muse",
    "crimson-reverie",
    "rose-maid",
    "neon-rose",
    "blush-lady",
    "astral-weaver",
    "obsidian-secretary",
    "midnight-diva",
    "neon-agent",
    "crimson-hostess",
    "rain-detective",
    "starship-medic",
    "demon-manager",
    "lazy-landlady",
]
COLS = 4
TILE_WIDTH = 384
ATLAS_HEIGHT = 572
HEADER_HEIGHT = 42
GAP = 20
MARGIN = 28
ROWS = len(IDS) // COLS


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "STHeiti Medium.ttc" if bold else "STHeiti Light.ttc"
    return ImageFont.truetype(f"/System/Library/Fonts/{name}", size)


width = MARGIN * 2 + COLS * TILE_WIDTH + (COLS - 1) * GAP
height = MARGIN * 2 + ROWS * (HEADER_HEIGHT + ATLAS_HEIGHT) + (ROWS - 1) * GAP
canvas = Image.new("RGB", (width, height), "#111318")
draw = ImageDraw.Draw(canvas)

for index, pet_id in enumerate(IDS):
    column = index % COLS
    row = index // COLS
    x = MARGIN + column * (TILE_WIDTH + GAP)
    y = MARGIN + row * (HEADER_HEIGHT + ATLAS_HEIGHT + GAP)
    draw.rounded_rectangle(
        (x, y, x + TILE_WIDTH, y + HEADER_HEIGHT + ATLAS_HEIGHT),
        radius=14,
        fill="#20232A",
        outline="#3A3F49",
        width=2,
    )
    draw.text((x + 14, y + 8), pet_id, font=font(18, True), fill="#F4F6FA")
    atlas = Image.open(ASSETS / f"{pet_id}.webp").convert("RGBA")
    atlas.thumbnail((TILE_WIDTH, ATLAS_HEIGHT), Image.Resampling.LANCZOS)
    checker = Image.new("RGB", atlas.size, "#E8EAF0")
    checker_draw = ImageDraw.Draw(checker)
    cell = 13
    for cy in range(0, atlas.height, cell):
        for cx in range(0, atlas.width, cell):
            if (cx // cell + cy // cell) % 2 == 0:
                checker_draw.rectangle((cx, cy, cx + cell, cy + cell), fill="#F8F9FB")
    checker.paste(atlas, (0, 0), atlas)
    canvas.paste(checker, (x, y + HEADER_HEIGHT))

canvas.save(OUT)
print(OUT)
