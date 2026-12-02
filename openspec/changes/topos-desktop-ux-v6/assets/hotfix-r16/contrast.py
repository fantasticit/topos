"""读取当前主题与修复样式，以 RGB 立方体采样核算卡片正文对比度；不是设备验收。"""
import colorsys
import itertools
import json
import re
from pathlib import Path

palette = Path('packages/topos-app/src/shared/theme/palette.generated.css').read_text()
surfaces = Path('packages/topos-app/src/shared/theme/wallpaper-surfaces.css').read_text()
values = re.findall(r'--card: ([\d.]+) ([\d.]+)% ([\d.]+)%;', palette)
alphas = [float(x) for x in re.findall(r'--wallpaper-card-fill: hsl\(var\(--card\) / ([\d.]+)\)', surfaces)]

def luminance(rgb):
    linear = [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in rgb]
    return sum(x * y for x, y in zip(linear, [.2126, .7152, .0722]))

def ratio(a, b):
    low, high = sorted([luminance(a), luminance(b)])
    return (high + .05) / (low + .05)

rows = []
for index, scheme in enumerate(['light', 'dark']):
    h, s, light = map(float, values[index])
    card = colorsys.hls_to_rgb(h / 360, light / 100, s / 100)
    alpha = alphas[index]
    primary = 1 if index else 0
    ink_alpha = .82 if index else .88
    secondary = .78 if index else .32
    worst_body, worst_secondary = 100, 100
    # 不计遮罩带来的改善，检查最大媒体可见度与所有通道边界。
    for paper in itertools.product([x / 16 for x in range(17)], repeat=3):
        fill = [x * alpha + y * (1 - alpha) for x, y in zip(card, paper)]
        text = [primary * ink_alpha + x * (1 - ink_alpha) for x in fill]
        worst_body = min(worst_body, ratio(fill, text))
        worst_secondary = min(worst_secondary, ratio(fill, [secondary] * 3))
    rows.append(dict(scheme=scheme, alpha=alpha, samples=17**3, body=round(worst_body, 3), secondary=round(worst_secondary, 3)))
Path(__file__).with_name('contrast.json').write_text(json.dumps(rows, indent=2) + '\n')
print(json.dumps(rows, indent=2))
