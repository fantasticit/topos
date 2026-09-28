"""为九倍补帧条带生成正常显示尺寸的全宠物 QA 接触表。"""

from pathlib import Path
from functools import lru_cache

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[4]
PETS = ROOT / 'packages/topos-plugin-desktop-pet/assets/pets'
OUTPUT = Path(__file__).parent
FRAME_COUNTS = (54, 72, 72, 36, 45, 72, 54, 54, 54)
HD_IDS = {
    'azure-muse', 'crimson-reverie', 'rose-maid', 'neon-rose', 'blush-lady',
    'astral-weaver', 'obsidian-secretary', 'midnight-diva', 'neon-agent',
    'crimson-hostess', 'rain-detective', 'starship-medic', 'demon-manager',
    'lazy-landlady',
}


@lru_cache(maxsize=180)
def strip_image(pet_id: str, row: int) -> Image.Image:
    return Image.open(PETS / 'smooth' / pet_id / f'row-{row}.webp').convert('RGBA')


def frame(pet_id: str, row: int, index: int, size: tuple[int, int] = (96, 104)) -> Image.Image:
    density = 3 if pet_id in HD_IDS else 1
    width, height = 192 * density, 208 * density
    columns = 12
    strip = strip_image(pet_id, row)
    left = (index % columns) * width
    top = (index // columns) * height
    cell = strip.crop((left, top, left + width, top + height))
    return cell.resize(size, Image.Resampling.LANCZOS)


def background(width: int, height: int) -> Image.Image:
    image = Image.new('RGBA', (width, height), (27, 29, 34, 255))
    draw = ImageDraw.Draw(image)
    for y in range(0, height, 16):
        for x in range(0, width, 16):
            if (x // 16 + y // 16) % 2:
                draw.rectangle((x, y, x + 15, y + 15), fill=(34, 37, 43, 255))
    return image


def make_sheet(name: str, pet_ids: list[str], columns: list[tuple[int, int, str]]) -> None:
    label_width = 160
    cell_width, cell_height = 96, 124
    sheet = background(label_width + len(columns) * cell_width, 32 + len(pet_ids) * cell_height)
    draw = ImageDraw.Draw(sheet)
    for column, (_, _, label) in enumerate(columns):
        draw.text((label_width + column * cell_width + 4, 10), label, fill=(230, 232, 238, 255))
    for row_index, pet_id in enumerate(pet_ids):
        top = 32 + row_index * cell_height
        draw.text((8, top + 46), pet_id, fill=(230, 232, 238, 255))
        for column, (action, index, _) in enumerate(columns):
            sheet.alpha_composite(frame(pet_id, action, index), (label_width + column * cell_width, top))
    sheet.save(OUTPUT / name)


def make_preview(pet_id: str, row: int, label: str) -> None:
    frames = []
    for index in range(FRAME_COUNTS[row]):
        backdrop = background(192, 208)
        backdrop.alpha_composite(frame(pet_id, row, index, (192, 208)))
        frames.append(backdrop.convert('RGB'))
    frames[0].save(
        OUTPUT / f'qa-{pet_id}-{label}-24fps.webp',
        'WEBP',
        save_all=True,
        append_images=frames[1:],
        duration=42,
        loop=0,
        quality=88,
        method=4,
    )


pet_ids = sorted(path.name for path in (PETS / 'smooth').iterdir() if path.is_dir())
make_sheet(
    'qa-smooth-motion-actions.png',
    pet_ids,
    [(row, min(4, FRAME_COUNTS[row] - 1), f'row {row}') for row in range(9)],
)
make_sheet(
    'qa-smooth-motion-running.png',
    pet_ids,
    [(1, index, str(index)) for index in (0, 4, 9, 17, 26, 35, 44, 53, 62, 71)],
)
make_sheet(
    'qa-smooth-motion-jumping.png',
    pet_ids,
    [(4, index, str(index)) for index in (0, 4, 8, 9, 13, 17, 18, 22, 26, 27, 31, 35, 36, 40, 44)],
)
make_preview('nocturne-catgirl', 1, 'running')
make_preview('nocturne-catgirl', 4, 'jumping')
