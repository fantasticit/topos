"""合成测试用视频宠物片段：一个 267px 高的站姿人形，手臂按动作摆动，首尾同一站姿。

重新生成：python3 make-fixtures.py（需要 tools/node_modules/ffmpeg-static 的 ffmpeg）。
"""
import math, pathlib, subprocess, json
from PIL import Image, ImageDraw

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[4]
FFMPEG = subprocess.check_output(['node', '-e', "console.log(require('ffmpeg-static'))"], cwd=ROOT / 'tools', text=True).strip()
W, H, FPS = 640, 360, 24
BODY = (320, 330)

def frame(arm_angle, lift=0, lean=0, color=(80, 140, 230)):
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cx, feet = BODY[0] + lean, BODY[1] - lift
    d.ellipse((cx - 70, feet - 200, cx + 70, feet), fill=color + (255,))
    d.ellipse((cx - 45, feet - 267, cx + 45, feet - 177), fill=(240, 200, 170, 255))
    ex = cx + 60 + 70 * math.cos(math.radians(arm_angle))
    ey = feet - 150 - 70 * math.sin(math.radians(arm_angle))
    d.line((cx + 55, feet - 150, ex, ey), fill=(240, 200, 170, 255), width=18)
    return im

CLIPS = {
    'idle': (2.0, lambda t: frame(-60 + 6 * math.sin(t * math.pi * 2))),
    'click-joy': (1.0, lambda t: frame(-60 + 150 * math.sin(t * math.pi), lift=int(30 * math.sin(t * math.pi)))),
    'walk': (3.0, lambda t: frame(-60 + 40 * math.sin(t * math.pi * 6))),
    'dragged': (1.0, lambda t: frame(-60 + 90 * math.sin(t * math.pi))),
    'status-working': (2.0, lambda t: frame(-60 + 30 * math.sin(t * math.pi * 4), color=(90, 180, 120))),
}

for clip, (seconds, draw) in CLIPS.items():
    frames = int(seconds * FPS)
    raw = b''.join(draw(i / (frames - 1)).tobytes() for i in range(frames))
    base = ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-']
    subprocess.run([FFMPEG, *base, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '40', '-auto-alt-ref', '0', str(HERE / 'clips' / f'{clip}.webm')], input=raw, check=True)
    subprocess.run([FFMPEG, *base, '-pix_fmt', 'bgra', '-c:v', 'hevc_videotoolbox', '-alpha_quality', '0.8', '-q:v', '50', '-tag:v', 'hvc1', str(HERE / 'clips' / f'{clip}.mov')], input=raw, check=True)
    draw(0).save(HERE / 'clips' / f'{clip}.png')

manifest = {
    'schemaVersion': 3, 'renderer': 'topos-video-v3', 'id': 'fixture-pet',
    'canvas': {'width': 640, 'height': 360, 'feetY': 330, 'hitBox': [200, 50, 440, 335]},
    'clips': {clip: {'duration': seconds} for clip, (seconds, _) in CLIPS.items()},
    'animations': {
        'idle': ['idle'], 'turn': [], 'drag': ['dragged'], 'clicks': ['click-joy'], 'touch': {},
        'moves': [{'clip': 'walk', 'leadSec': 0.5, 'tailSec': 0.5, 'minDist': 200, 'maxDist': 300}],
        'categories': [], 'workStatus': {'working': ['status-working']},
    },
    'weights': {'idle': 100, 'turn': 0, 'move': 0},
}
(HERE / 'pet.json').write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
