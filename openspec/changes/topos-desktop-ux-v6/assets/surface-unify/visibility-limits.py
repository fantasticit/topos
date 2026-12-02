"""按实际五张壁纸、全部四类表面计算最大安全整数可见度。"""
import json
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[5]
ASSETS = ROOT / 'packages/topos-plugin-app-theme/assets/wallpapers'


def luminance(rgb):
    linear = np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)
    return linear[..., 0] * .2126 + linear[..., 1] * .7152 + linear[..., 2] * .0722


results = []
for name in ['morning', 'moon-forest', 'afternoon', 'dusk', 'rain']:
    rgb = np.asarray(Image.open(ASSETS / f'{name}.webp').convert('RGB'), dtype=float) / 255
    for scheme in ['light', 'dark']:
        dark = scheme == 'dark'
        ink = float(luminance(np.array([.96 if dark else .08] * 3)))

        def ratio(value):
            base = rgb * value / 100 + (0 if dark else 1) * (1 - value / 100)
            # 在安全区间中，亮色黑8%选中行最暗，暗色白10%选中行最亮。
            bg = luminance(base * (.9 if dark else .92) + (.1 if dark else 0))
            return float(((np.maximum(bg, ink) + .05) / (np.minimum(bg, ink) + .05)).min())

        low, high = 0, 100
        while low < high:
            middle = (low + high + 1) // 2
            if ratio(middle) >= 4.5:
                low = middle
            else:
                high = middle - 1
        shared = 37 if dark else 46
        results.append(dict(wallpaper=name, scheme=scheme, maximum=low,
                            atMaximum=ratio(low), atNext=ratio(low + 1),
                            sharedMaximum=shared, atShared=ratio(shared)))
Path(__file__).with_name('visibility-limits.json').write_text(json.dumps(results, indent=2) + '\n')
for row in results:
    print(row['wallpaper'], row['scheme'], row['maximum'], round(row['atShared'], 4))
