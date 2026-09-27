"""以无键色预乘补帧重建全部内置桌宠动作条带。

每个关键帧间生成八张 RIFE 中间帧，24 FPS 播放时保留约 3 秒的八帧跑步周期。
颜色在黑底预乘空间插值，透明度单独插值；流程不引入绿/蓝/品红键色，因此不会把
背景键色误写进鞋、腿、头发或服装。真实关键帧逐像素取自主图集。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import numpy as np
from PIL import Image


KEY_FRAME_COUNTS = (6, 8, 8, 4, 5, 8, 6, 6, 6)
MULTIPLIER = 9
HD_PET_IDS = {
    'azure-muse',
    'crimson-reverie',
    'rose-maid',
    'neon-rose',
    'blush-lady',
    'astral-weaver',
    'obsidian-secretary',
    'midnight-diva',
    'neon-agent',
    'crimson-hostess',
    'rain-detective',
    'starship-medic',
    'demon-manager',
    'lazy-landlady',
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--rife-root', type=Path, required=True)
    parser.add_argument('--quality', type=int, default=92)
    parser.add_argument('--workers', type=int, default=1)
    parser.add_argument('--pet', action='append', default=[])
    parser.add_argument('--row', action='append', type=int, default=[])
    return parser.parse_args()


def run_rife(frames: list[Image.Image], output_count: int, work: Path, name: str,
             binary: Path, model: Path) -> list[Path]:
    source = work / f'{name}-input'
    target = work / f'{name}-output'
    source.mkdir()
    target.mkdir()
    for index, frame in enumerate(frames + [frames[0]]):
        frame.save(source / f'{index:04d}.png')
    subprocess.run(
        [str(binary), '-i', str(source), '-o', str(target), '-m', str(model),
         '-n', str(output_count)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return sorted(target.glob('*.png'))


def premultiplied_inputs(cells: list[Image.Image]) -> tuple[list[Image.Image], list[Image.Image]]:
    colors: list[Image.Image] = []
    alphas: list[Image.Image] = []
    for cell in cells:
        background = Image.new('RGBA', cell.size, (0, 0, 0, 255))
        background.alpha_composite(cell)
        colors.append(background.convert('RGB'))
        alphas.append(cell.getchannel('A').convert('RGB'))
    return colors, alphas


def reconstruct(color_path: Path, alpha_path: Path) -> Image.Image:
    premultiplied = np.asarray(Image.open(color_path).convert('RGB'), dtype=np.float32) / 255
    alpha = np.asarray(Image.open(alpha_path).convert('RGB'), dtype=np.float32)[..., 0] / 255
    straight = np.clip(premultiplied / np.maximum(alpha[..., None], 0.04), 0, 1)
    alpha[alpha < 0.02] = 0
    rgba = np.dstack([straight * 255, alpha * 255]).round().astype(np.uint8)
    rgba[rgba[..., 3] == 0, :3] = 0
    return Image.fromarray(rgba, 'RGBA')


def paste_frame(canvas: Image.Image, frame: Image.Image, index: int, columns: int) -> None:
    width, height = frame.size
    canvas.paste(frame, ((index % columns) * width, (index // columns) * height))


def rebuild_row(pet_id: str, row: int, pets_root: Path, rife_root: Path,
                quality: int) -> dict[str, object]:
    density = 3 if pet_id in HD_PET_IDS else 1
    width, height = 192 * density, 208 * density
    atlas_path = pets_root / ('hd' if density == 3 else '') / f'{pet_id}.webp'
    atlas = Image.open(atlas_path).convert('RGBA')
    key_count = KEY_FRAME_COUNTS[row]
    cells = [
        atlas.crop((index * width, row * height, (index + 1) * width, (row + 1) * height))
        for index in range(key_count)
    ]
    colors, alphas = premultiplied_inputs(cells)
    frame_count = key_count * MULTIPLIER
    columns = 12
    rows = math.ceil(frame_count / columns)
    canvas = Image.new('RGBA', (columns * width, rows * height), (0, 0, 0, 0))
    with tempfile.TemporaryDirectory(prefix=f'topos-{pet_id}-row-{row}-') as temporary:
        work = Path(temporary)
        rife_count = MULTIPLIER * (key_count + 1)
        color_paths = run_rife(
            colors, rife_count, work, 'color', rife_root / 'rife-ncnn-vulkan',
            rife_root / 'rife-v4.6',
        )[:frame_count]
        alpha_paths = run_rife(
            alphas, rife_count, work, 'alpha', rife_root / 'rife-ncnn-vulkan',
            rife_root / 'rife-v4.6',
        )[:frame_count]
        for index, (color_path, alpha_path) in enumerate(zip(color_paths, alpha_paths)):
            frame = cells[index // MULTIPLIER] if index % MULTIPLIER == 0 else reconstruct(
                color_path, alpha_path,
            )
            paste_frame(canvas, frame, index, columns)
    destination = pets_root / 'smooth' / pet_id / f'row-{row}.webp'
    destination.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(destination, 'WEBP', quality=quality, method=6, exact=True)
    digest = hashlib.sha256(destination.read_bytes()).hexdigest()
    return {
        'pet': pet_id,
        'row': row,
        'keyFrames': key_count,
        'textureFrames': frame_count,
        'columns': columns,
        'width': canvas.width,
        'height': canvas.height,
        'bytes': destination.stat().st_size,
        'sha256': digest,
    }


def main() -> None:
    args = parse_args()
    pets_root = args.root / 'packages/topos-plugin-desktop-pet/assets/pets'
    available = sorted(path.name for path in (pets_root / 'smooth').iterdir() if path.is_dir())
    pet_ids = args.pet or available
    rows = args.row or list(range(9))
    if any(row < 0 or row >= len(KEY_FRAME_COUNTS) for row in rows):
        raise SystemExit('--row must be between 0 and 8')
    jobs = [(pet_id, row) for pet_id in pet_ids for row in rows]
    reports: list[dict[str, object]] = []
    with ThreadPoolExecutor(max_workers=args.workers) as executor:
        futures = {
            executor.submit(rebuild_row, pet_id, row, pets_root, args.rife_root, args.quality):
            (pet_id, row)
            for pet_id, row in jobs
        }
        for future in as_completed(futures):
            report = future.result()
            reports.append(report)
            print(
                f"{report['pet']} row-{report['row']}: {report['textureFrames']} 帧 "
                f"{report['width']}×{report['height']} {report['bytes']} bytes",
                flush=True,
            )
    output = args.root / 'openspec/changes/topos-desktop-pet-plugin/assets/qa-smooth-motion-24fps.json'
    if (args.pet or args.row) and output.exists():
        previous = json.loads(output.read_text(encoding='utf-8')).get('rows', [])
        replaced = set(jobs)
        reports.extend(
            report for report in previous
            if (report.get('pet'), report.get('row')) not in replaced
        )
    reports.sort(key=lambda item: (str(item['pet']), int(item['row'])))
    output.write_text(
        json.dumps({
            'schemaVersion': 1,
            'method': 'rife-v4.6-black-premultiplied-rgb-plus-alpha',
            'multiplier': MULTIPLIER,
            'fps': 24,
            'webpQuality': args.quality,
            'pets': len({str(report['pet']) for report in reports}),
            'rows': reports,
        }, ensure_ascii=False, indent=2) + '\n',
        encoding='utf-8',
    )
    print(output)


if __name__ == '__main__':
    main()
