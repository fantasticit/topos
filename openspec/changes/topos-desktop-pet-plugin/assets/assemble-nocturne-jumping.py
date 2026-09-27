#!/usr/bin/env python3
"""把审定的暗夜猫娘五帧跳跃条带装回 v2 图集。"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image

CELL = (192, 208)
ATLAS = (CELL[0] * 8, CELL[1] * 11)
JUMPING_ROW = 4
KEY_FRAMES = 5
ALPHA_FLOOR = 16


def clean_alpha(image: Image.Image) -> Image.Image:
    rgba = image.convert("RGBA")
    pixels = rgba.load()
    for y in range(rgba.height):
        for x in range(rgba.width):
            red, green, blue, alpha = pixels[x, y]
            if alpha < ALPHA_FLOOR:
                pixels[x, y] = (0, 0, 0, 0)
            else:
                pixels[x, y] = (red, green, blue, alpha)
    return rgba


def split_strip(source: Image.Image) -> list[Image.Image]:
    bounds = [round(index * source.width / KEY_FRAMES) for index in range(KEY_FRAMES + 1)]
    return [source.crop((bounds[index], 0, bounds[index + 1], source.height)) for index in range(KEY_FRAMES)]


def fit_cells(source: Image.Image) -> list[Image.Image]:
    frames = split_strip(clean_alpha(source))
    occupied = [frame.getchannel("A").getbbox() for frame in frames]
    if any(box is None for box in occupied):
        raise SystemExit("jump strip contains an empty frame")
    top = min(box[1] for box in occupied if box is not None)
    bottom = max(box[3] for box in occupied if box is not None)
    source_height = bottom - top
    target_height = CELL[1] - 8
    scale = target_height / source_height
    cells: list[Image.Image] = []
    for frame in frames:
        cropped = frame.crop((0, top, frame.width, bottom))
        resized = cropped.resize(
            (round(cropped.width * scale), target_height),
            Image.Resampling.LANCZOS,
        )
        cell = Image.new("RGBA", CELL, (0, 0, 0, 0))
        cell.alpha_composite(resized, ((CELL[0] - resized.width) // 2, 4))
        cells.append(cell)
    return cells


def save_webp(image: Image.Image, path: Path) -> None:
    image.save(path, format="WEBP", lossless=True, quality=100, method=6, exact=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--atlas", type=Path, required=True)
    args = parser.parse_args()

    with Image.open(args.source) as opened:
        source = opened.convert("RGBA")
    with Image.open(args.atlas) as opened:
        atlas = opened.convert("RGBA")
    if atlas.size != ATLAS:
        raise SystemExit(f"unexpected atlas size: {atlas.size}")

    cells = fit_cells(source)
    for column, cell in enumerate(cells):
        atlas.paste(cell, (column * CELL[0], JUMPING_ROW * CELL[1]))
    for column in range(KEY_FRAMES, 8):
        atlas.paste(
            Image.new("RGBA", CELL, (0, 0, 0, 0)),
            (column * CELL[0], JUMPING_ROW * CELL[1]),
        )
    save_webp(atlas, args.atlas)


if __name__ == "__main__":
    main()
