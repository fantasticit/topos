"""对实际壁纸全图逐像素估算；不替代桌面文字抗锯齿和布局验收。"""
import json
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[5]
ASSETS = ROOT / 'packages/topos-plugin-app-theme/assets/wallpapers'


def luminance(rgb):
    linear = np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)
    return linear[..., 0] * .2126 + linear[..., 1] * .7152 + linear[..., 2] * .0722


def contrast(rgb, foreground):
    light = luminance(rgb)
    ink = luminance(np.array([foreground] * 3))
    return (np.maximum(light, ink) + .05) / (np.minimum(light, ink) + .05)


rows = []
for name in ['morning', 'moon-forest', 'afternoon', 'dusk', 'rain']:
    pixels = np.asarray(Image.open(ASSETS / f'{name}.webp').convert('RGB'), dtype=float) / 255
    for scheme, visibility, tint, foreground in [('light', .37, 1., .08), ('dark', .27, 0., .96)]:
        for setting in [visibility, 1.]:
            base = pixels * setting + tint * (1 - setting)
            card = base * .96 + tint * .04
            control = base * .92 + tint * .08
            card_ratio = contrast(card, foreground)
            control_ratio = contrast(control, foreground)
            rows.append({
                'wallpaper': name, 'scheme': scheme, 'visibility': setting,
                'bodyMinimum': float(card_ratio.min()),
                'secondaryMinimum': float(card_ratio.min()),
                'controlMinimum': float(control_ratio.min()),
                'bodyAtMeanRgb': float(contrast(card.mean(axis=(0, 1)), foreground)),
                'failingCardPixelPercent': float((card_ratio < 4.5).mean() * 100),
            })
output = Path(__file__).with_name('contrast-estimates.json')
output.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + '\n')
for row in rows:
    print(row['wallpaper'], row['scheme'], row['visibility'],
          *(round(row[key], 2) for key in ['bodyMinimum', 'secondaryMinimum', 'controlMinimum', 'failingCardPixelPercent']))
