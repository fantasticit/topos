"""为缺少主题背景的十四只内置宠物生成确定性透明光效图层。"""

from __future__ import annotations

import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / "packages/topos-plugin-desktop-pet/assets/pets/aura"
SIZE = (576, 624)

THEMES = {
    "mai-senpai": ((103, 149, 220), (242, 193, 105), "petals"),
    "obsidian-bunny": ((116, 74, 178), (224, 185, 255), "diamonds"),
    "cyber-succubus": ((0, 219, 255), (255, 47, 175), "circuit"),
    "crimson-fox-agent": ((224, 52, 64), (255, 157, 54), "slashes"),
    "nocturne-catgirl": ((73, 75, 187), (178, 145, 255), "moons"),
    "urban-witch": ((129, 72, 189), (95, 221, 173), "stars"),
    "obsidian-secretary": ((72, 82, 104), (218, 178, 91), "grid"),
    "midnight-diva": ((18, 139, 110), (236, 190, 83), "notes"),
    "neon-agent": ((0, 210, 227), (151, 241, 99), "circuit"),
    "crimson-hostess": ((175, 45, 45), (250, 166, 65), "embers"),
    "rain-detective": ((37, 128, 157), (130, 206, 224), "rain"),
    "starship-medic": ((92, 190, 238), (231, 246, 255), "orbits"),
    "demon-manager": ((133, 31, 58), (244, 170, 66), "sparks"),
    "lazy-landlady": ((144, 124, 94), (132, 177, 128), "leaves"),
}


def rgba(color: tuple[int, int, int], alpha: int) -> tuple[int, int, int, int]:
    return (*color, alpha)


def halo(primary: tuple[int, int, int], secondary: tuple[int, int, int], seed: int) -> Image.Image:
    rng = random.Random(seed)
    glow = Image.new("RGBA", SIZE)
    glow_draw = ImageDraw.Draw(glow)
    for width, alpha in [(42, 22), (26, 34), (14, 52)]:
        glow_draw.ellipse((92, 52, 484, 570), outline=rgba(primary, alpha), width=width)
    glow = glow.filter(ImageFilter.GaussianBlur(18))
    crisp = Image.new("RGBA", SIZE)
    crisp_draw = ImageDraw.Draw(crisp)
    for index in range(5):
        inset = index * 3 + rng.randint(-2, 2)
        color = primary if index % 2 == 0 else secondary
        crisp_draw.arc(
            (105 + inset, 68 + inset, 471 - inset, 558 - inset),
            start=rng.randint(0, 80),
            end=rng.randint(260, 355),
            fill=rgba(color, 94 - index * 10),
            width=3,
        )
    return Image.alpha_composite(glow, crisp.filter(ImageFilter.GaussianBlur(1.2)))


def symbol(draw: ImageDraw.ImageDraw, pattern: str, x: int, y: int, size: int, color) -> None:
    if pattern in {"diamonds", "sparks", "stars"}:
        draw.polygon([(x, y - size), (x + size, y), (x, y + size), (x - size, y)], fill=color)
    elif pattern in {"rain", "slashes"}:
        draw.line((x - size // 2, y - size, x + size // 2, y + size), fill=color, width=max(2, size // 3))
    elif pattern in {"petals", "leaves"}:
        draw.ellipse((x - size, y - size // 2, x + size, y + size // 2), fill=color)
    elif pattern in {"circuit", "grid"}:
        draw.rectangle((x - size, y - size, x + size, y + size), outline=color, width=max(2, size // 4))
        draw.line((x + size, y, x + size * 2, y), fill=color, width=2)
    elif pattern == "orbits":
        draw.ellipse((x - size, y - size, x + size, y + size), outline=color, width=2)
        draw.ellipse((x - 2, y - 2, x + 2, y + 2), fill=color)
    elif pattern == "notes":
        draw.ellipse((x - size, y, x + size, y + size), fill=color)
        draw.line((x + size, y, x + size, y - size * 2), fill=color, width=2)
    elif pattern == "moons":
        draw.ellipse((x - size, y - size, x + size, y + size), fill=color)
        draw.ellipse((x - size // 3, y - size, x + size * 4 // 3, y + size), fill=(0, 0, 0, 0))
    else:
        draw.ellipse((x - size, y - size, x + size, y + size), fill=color)


def particles(
    primary: tuple[int, int, int],
    secondary: tuple[int, int, int],
    pattern: str,
    seed: int,
) -> Image.Image:
    rng = random.Random(seed)
    sharp = Image.new("RGBA", SIZE)
    draw = ImageDraw.Draw(sharp)
    for index in range(86):
        side = -1 if index % 2 == 0 else 1
        angle = rng.uniform(-1.15, 1.15)
        x = int(288 + side * rng.uniform(145, 244) + math.sin(angle) * 28)
        y = int(rng.uniform(62, 570))
        size = rng.randint(2, 7)
        color = primary if rng.random() < 0.58 else secondary
        symbol(draw, pattern, x, y, size, rgba(color, rng.randint(70, 190)))
    glow = sharp.filter(ImageFilter.GaussianBlur(6))
    return Image.alpha_composite(glow, sharp)


OUT.mkdir(parents=True, exist_ok=True)
for index, (pet_id, (primary, secondary, pattern)) in enumerate(THEMES.items()):
    halo(primary, secondary, 3100 + index).save(
        OUT / f"{pet_id}-halo.webp", "WEBP", lossless=True, method=6
    )
    particles(primary, secondary, pattern, 9100 + index).save(
        OUT / f"{pet_id}-particles.webp", "WEBP", lossless=True, method=6
    )

print(f"generated {len(THEMES) * 2} aura layers in {OUT}")
