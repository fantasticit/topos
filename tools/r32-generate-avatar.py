"""从只读母版生成身份头像；仅使用 Python 标准库与 macOS sips。"""
import hashlib
import json
import runpy
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('/private/tmp/topos-meyli-brand-source/meyli-brand-kit/masters/meyli-icon-01-source.png')
OUTPUTS = [
    ROOT / 'packages/topos-app/src/assets/meyli/meyli-portrait-256.png',
    ROOT / 'packages/topos-plugin-companions/assets/meyli-face.png',
]
with tempfile.TemporaryDirectory(prefix='r32-') as directory:
    crop = Path(directory) / 'crop.png'
    subprocess.run(['sips', '--cropToHeightWidth', '740', '740', '--cropOffset', '240', '270', str(SOURCE), '--out', str(crop)], check=True)
    subprocess.run(['sips', '--resampleHeightWidth', '256', '256', str(crop), '--out', str(OUTPUTS[0])], check=True)
runpy.run_path(str(ROOT / 'tools/r32-png.py'))['opaque'](OUTPUTS[0])
OUTPUTS[1].write_bytes(OUTPUTS[0].read_bytes())
record = {
    'source': str(SOURCE),
    'sourceSha256': hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
    'sourceDimensions': [1254, 1254],
    'crop': {'x': 270, 'y': 240, 'width': 740, 'height': 740},
    'outputDimensions': [256, 256],
    'alphaNormalization': '保留 sips 输出 RGB，将母版绿底内部 252–254 的 alpha 统一为 255；标准库无损 PNG 编码。',
    'tool': subprocess.check_output(['sips', '--version'], text=True).strip(),
    'command': 'python3 tools/r32-generate-avatar.py [source.png]',
    'outputs': [{'path': str(p.relative_to(ROOT)), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()} for p in OUTPUTS],
}
(ROOT / 'packages/topos-app/src/assets/meyli/provenance-r32.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n')
