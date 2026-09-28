#!/usr/bin/env python3
"""Normalize one pose slot in an eight-frame chroma-key look strip."""

from __future__ import annotations

import argparse
import math
from pathlib import Path

from PIL import Image


def connected_components(image: Image.Image) -> list[dict[str, object]]:
    alpha = image.getchannel("A")
    width, height = image.size
    data = alpha.tobytes()
    visited = bytearray(width * height)
    components: list[dict[str, object]] = []
    for start, alpha_value in enumerate(data):
        if alpha_value <= 16 or visited[start]:
            continue
        stack = [start]
        visited[start] = 1
        pixels: list[int] = []
        bounds = [width, height, 0, 0]
        while stack:
            current = stack.pop()
            pixels.append(current)
            x, y = current % width, current // width
            bounds = [min(bounds[0], x), min(bounds[1], y), max(bounds[2], x), max(bounds[3], y)]
            for neighbor in (current - 1 if x else -1, current + 1 if x + 1 < width else -1,
                             current - width if y else -1, current + width if y + 1 < height else -1):
                if neighbor >= 0 and not visited[neighbor] and data[neighbor] > 16:
                    visited[neighbor] = 1
                    stack.append(neighbor)
        bbox = (bounds[0], bounds[1], bounds[2] + 1, bounds[3] + 1)
        components.append({"pixels": pixels, "area": len(pixels), "bbox": bbox,
                           "center_x": (bbox[0] + bbox[2]) / 2})
    return components


def frame_groups(image: Image.Image, count: int = 8) -> list[list[dict[str, object]]]:
    components = connected_components(image)
    largest = max(component["area"] for component in components)
    seeds = sorted(components, key=lambda component: component["area"], reverse=True)[:count]
    seeds.sort(key=lambda component: component["center_x"])
    groups: list[list[dict[str, object]]] = [[seed] for seed in seeds]
    seed_ids = {id(seed) for seed in seeds}
    for component in components:
        if id(component) in seed_ids or component["area"] < max(12, largest * 0.002):
            continue
        nearest = min(range(count), key=lambda i: abs(seeds[i]["center_x"] - component["center_x"]))
        groups[nearest].append(component)
    return groups


def normalize_slots(source: Image.Image, indices: list[int], scale: float) -> Image.Image:
    transparent = source.convert("RGBA")
    pixels = transparent.load()
    for y in range(transparent.height):
        for x in range(transparent.width):
            red, green, blue, _ = pixels[x, y]
            distance = math.sqrt(red**2 + (green - 255) ** 2 + blue**2)
            if distance <= 96:
                pixels[x, y] = (0, 0, 0, 0)

    groups = frame_groups(transparent)
    replacements: list[tuple[Image.Image, int, int]] = []
    for index in indices:
        group = groups[index]
        left = min(component["bbox"][0] for component in group)
        top = min(component["bbox"][1] for component in group)
        right = max(component["bbox"][2] for component in group)
        bottom = max(component["bbox"][3] for component in group)
        sprite = Image.new("RGBA", (right - left, bottom - top), (0, 0, 0, 0))
        for component in group:
            for pixel_index in component["pixels"]:
                x, y = pixel_index % source.width, pixel_index // source.width
                sprite.putpixel((x - left, y - top), transparent.getpixel((x, y)))
                transparent.putpixel((x, y), (0, 0, 0, 0))
        resized = sprite.resize(
            (round(sprite.width * 0.98), round(sprite.height * scale)),
            Image.Resampling.LANCZOS,
        )
        x = round((left + right - resized.width) / 2)
        y = bottom - resized.height
        replacements.append((resized, x, y))
    for resized, x, y in replacements:
        transparent.alpha_composite(resized, (x, y))
    background = Image.new("RGBA", source.size, (0, 255, 0, 255))
    background.alpha_composite(transparent)
    return background.convert("RGB")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--slots", default="all", help="comma-separated indices or all")
    parser.add_argument("--scale", type=float, default=0.96)
    args = parser.parse_args()

    with Image.open(args.input) as image:
        normalized = image.convert("RGBA")
    indices = range(8) if args.slots == "all" else [int(value) for value in args.slots.split(",")]
    if any(index not in range(8) for index in indices):
        raise SystemExit("slot indices must be between 0 and 7")
    normalized = normalize_slots(normalized, list(indices), args.scale)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    normalized.save(args.output)


if __name__ == "__main__":
    main()
