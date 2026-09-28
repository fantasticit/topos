#!/usr/bin/env python3
"""Build the repaired Astral Weaver atlas, HD atlas, and review motion strip."""

from __future__ import annotations

import argparse
import importlib.util
from pathlib import Path

from PIL import Image

CELL = (192, 208)
HD_CELL = (576, 624)


def load_helpers() -> object:
    path = Path(__file__).with_name("normalize-look-strip.py")
    spec = importlib.util.spec_from_file_location("normalize_look_strip", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def group_image(source: Image.Image, group: list[dict[str, object]]) -> Image.Image:
    left = min(component["bbox"][0] for component in group)
    top = min(component["bbox"][1] for component in group)
    right = max(component["bbox"][2] for component in group)
    bottom = max(component["bbox"][3] for component in group)
    output = Image.new("RGBA", (right - left, bottom - top), (0, 0, 0, 0))
    for component in group:
        for pixel_index in component["pixels"]:
            x, y = pixel_index % source.width, pixel_index // source.width
            output.putpixel((x - left, y - top), source.getpixel((x, y)))
    return output


def fit_hd_cell(sprite: Image.Image) -> Image.Image:
    target = Image.new("RGBA", HD_CELL, (0, 0, 0, 0))
    scale = min((HD_CELL[0] - 30) / sprite.width, (HD_CELL[1] - 30) / sprite.height)
    sprite = sprite.resize(
        (round(sprite.width * scale), round(sprite.height * scale)),
        Image.Resampling.LANCZOS,
    )
    target.alpha_composite(sprite, ((HD_CELL[0] - sprite.width) // 2, (HD_CELL[1] - sprite.height) // 2))
    return target


def extract_six(path: Path, helpers: object) -> list[Image.Image]:
    with Image.open(path) as opened:
        source = opened.convert("RGBA")
    groups = helpers.frame_groups(source, 6)
    if len(groups) != 6:
        raise SystemExit(f"expected six separated poses in {path}, found {len(groups)}")
    return [fit_hd_cell(group_image(source, group)) for group in groups]


def save_webp(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="WEBP", lossless=True, quality=100, method=6, exact=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--atlas", type=Path, required=True)
    parser.add_argument("--existing-hd", type=Path, required=True)
    parser.add_argument("--keyframes", type=Path, required=True)
    parser.add_argument("--one-third", type=Path, required=True)
    parser.add_argument("--two-thirds", type=Path, required=True)
    parser.add_argument("--atlas-output", type=Path, required=True)
    parser.add_argument("--hd-output", type=Path, required=True)
    parser.add_argument("--smooth-output", type=Path, required=True)
    args = parser.parse_args()

    with Image.open(args.atlas) as opened:
        atlas = opened.convert("RGBA")
    if atlas.size != (CELL[0] * 8, CELL[1] * 11):
        raise SystemExit(f"unexpected atlas size: {atlas.size}")
    save_webp(atlas, args.atlas_output)

    with Image.open(args.existing_hd) as opened:
        hd = opened.convert("RGBA")
    if hd.size != (HD_CELL[0] * 8, HD_CELL[1] * 11):
        raise SystemExit(f"unexpected HD atlas size: {hd.size}")
    for row in range(8, 11):
        source_row = atlas.crop((0, row * CELL[1], atlas.width, (row + 1) * CELL[1]))
        hd_row = source_row.resize((hd.width, HD_CELL[1]), Image.Resampling.LANCZOS)
        hd.paste(hd_row, (0, row * HD_CELL[1]))
    save_webp(hd, args.hd_output)

    helpers = load_helpers()
    keyframes = extract_six(args.keyframes, helpers)
    one_third = extract_six(args.one_third, helpers)
    two_thirds = extract_six(args.two_thirds, helpers)
    smooth = Image.new("RGBA", (HD_CELL[0] * 18, HD_CELL[1]), (0, 0, 0, 0))
    for index in range(6):
        for phase, frames in enumerate((keyframes, one_third, two_thirds)):
            smooth.alpha_composite(frames[index], ((index * 3 + phase) * HD_CELL[0], 0))
    save_webp(smooth, args.smooth_output)


if __name__ == "__main__":
    main()
