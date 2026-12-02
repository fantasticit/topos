# -*- coding: utf-8 -*-
"""以卡片区域平均 RGB 估算叠层后的 WCAG 文字对比度，不代替真机像素验收。"""
from pathlib import Path
from PIL import Image, ImageStat
import json


def mix(a, b, alpha):
    return [x * alpha + y * (1 - alpha) for x, y in zip(a, b)]


def luminance(rgb):
    values = [x / 255 for x in rgb]
    linear = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in values]
    return sum(x * y for x, y in zip(linear, [0.2126, 0.7152, 0.0722]))


def contrast(a, b):
    low, high = sorted([luminance(a), luminance(b)])
    return round((high + 0.05) / (low + 0.05), 2)


rows = []
for name in ['morning', 'moon-forest', 'afternoon', 'dusk', 'rain']:
    image = Image.open('packages/topos-plugin-app-theme/assets/wallpapers/' + name + '.webp').convert('RGB')
    width, height = image.size
    average = ImageStat.Stat(image.crop((int(width * .3), int(height * .15), int(width * .9), int(height * .8)))).mean
    for dark in [False, True]:
        background = [24] * 3 if dark else [242, 242, 237]
        card = [31] * 3 if dark else [253, 253, 248]
        ink = [255] * 3 if dark else [0] * 3
        for visibility in ([.27, 1] if dark else [.37, 1]):
            surface = mix(card, mix(average, background, visibility), .78 if dark else .8)
            body = mix(ink, surface, .82 if dark else .88)
            secondary = [255 * .78] * 3 if dark else [255 * .32] * 3
            rows.append(dict(wallpaper=name, scheme='dark' if dark else 'light', visibility=visibility,
                             meanRGB=[round(x, 2) for x in average], body=contrast(body, surface),
                             secondary=contrast(secondary, surface)))
Path(__file__).with_name('contrast-estimate.json').write_text(json.dumps(rows, indent=2) + '\n')
for row in rows:
    print(row['wallpaper'], row['scheme'], row['visibility'], row['body'], row['secondary'])
