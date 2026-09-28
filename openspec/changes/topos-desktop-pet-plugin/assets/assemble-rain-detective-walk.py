#!/usr/bin/env python3
"""把审定的雨夜侦探八帧步态装回普通与高清 v2 图集。

源图是 4×2 接触表：第 1 行为右向周期的前四相，第 2 行为后四相。
第 2 动作行用水平镜像生成左向周期，保证两个方向具有同一的尺寸、
脚底基线与时间相位。
"""

from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image


GRID = (4, 2)
FRAME_COUNT = GRID[0] * GRID[1]
ROWS = (1, 2)
ATLAS_COLUMNS = 8
ATLAS_ROWS = 11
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


def source_cells(source: Image.Image) -> list[Image.Image]:
    x_bounds = [round(index * source.width / GRID[0]) for index in range(GRID[0] + 1)]
    y_bounds = [round(index * source.height / GRID[1]) for index in range(GRID[1] + 1)]
    cells: list[Image.Image] = []
    for row in range(GRID[1]):
        for column in range(GRID[0]):
            frame = source.crop(
                (
                    x_bounds[column],
                    y_bounds[row],
                    x_bounds[column + 1],
                    y_bounds[row + 1],
                )
            )
            normalized = Image.new("RGBA", (max(cell.width for cell in cells) if cells else frame.width, frame.height))
            normalized.alpha_composite(frame)
            cells.append(normalized)
    return cells


def fitted_cells(source: Image.Image, cell_size: tuple[int, int]) -> list[Image.Image]:
    cells = source_cells(clean_alpha(source))
    boxes = [cell.getchannel("A").getbbox() for cell in cells]
    if any(box is None for box in boxes):
        raise SystemExit("walk contact sheet contains an empty frame")
    left = min(box[0] for box in boxes if box is not None)
    top = min(box[1] for box in boxes if box is not None)
    right = max(box[2] for box in boxes if box is not None)
    bottom = max(box[3] for box in boxes if box is not None)
    crop_width = right - left
    crop_height = bottom - top
    margin = max(4, round(cell_size[1] * 0.025))
    scale = min(
        (cell_size[0] - margin * 2) / crop_width,
        (cell_size[1] - margin * 2) / crop_height,
    )
    target_size = (round(crop_width * scale), round(crop_height * scale))
    result: list[Image.Image] = []
    for frame in cells:
        resized = frame.crop((left, top, right, bottom)).resize(
            target_size,
            Image.Resampling.LANCZOS,
        )
        canvas = Image.new("RGBA", cell_size, (0, 0, 0, 0))
        canvas.alpha_composite(
            resized,
            ((cell_size[0] - target_size[0]) // 2, cell_size[1] - margin - target_size[1]),
        )
        result.append(canvas)
    return result


def save_webp(image: Image.Image, path: Path) -> None:
    image.save(path, format="WEBP", lossless=True, quality=100, method=6, exact=True)


def update_atlas(source: Image.Image, atlas_path: Path, cell_size: tuple[int, int]) -> None:
    with Image.open(atlas_path) as opened:
        atlas = opened.convert("RGBA")
    expected = (cell_size[0] * ATLAS_COLUMNS, cell_size[1] * ATLAS_ROWS)
    if atlas.size != expected:
        raise SystemExit(f"unexpected atlas size for {atlas_path}: {atlas.size}")
    frames = fitted_cells(source, cell_size)
    for column, frame in enumerate(frames):
        atlas.paste(frame, (column * cell_size[0], ROWS[0] * cell_size[1]))
        atlas.paste(
            frame.transpose(Image.Transpose.FLIP_LEFT_RIGHT),
            (column * cell_size[0], ROWS[1] * cell_size[1]),
        )
    save_webp(atlas, atlas_path)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--pets-root", type=Path, required=True)
    args = parser.parse_args()
    with Image.open(args.source) as opened:
        source = opened.convert("RGBA")
    update_atlas(source, args.pets_root / "hd/rain-detective.webp", (576, 624))
    update_atlas(source, args.pets_root / "rain-detective.webp", (192, 208))


if __name__ == "__main__":
    main()
