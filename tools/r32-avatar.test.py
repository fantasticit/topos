"""PNG 像素验收：标准库解码，不依赖图像库。"""
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]


import runpy
pixels = runpy.run_path(str(ROOT / 'tools/r32-png.py'))['pixels']


class PortraitPixels(unittest.TestCase):
    def test_copies_match(self):
        self.assertEqual((ROOT / "packages/topos-app/src/assets/meyli/meyli-portrait-256.png").read_bytes(),
                         (ROOT / "packages/topos-plugin-companions/assets/meyli-face.png").read_bytes())

    def test_full_bleed(self):
        paths = sys.argv[1:]
        if not paths:
            paths = ['packages/topos-app/src/assets/meyli/meyli-portrait-256.png', 'packages/topos-plugin-companions/assets/meyli-face.png']
        for name in paths:
            with self.subTest(path=name):
                width, height, image = pixels(ROOT / name)
                self.assertTrue(all(p[3] == 255 for row in image for p in row), '存在透明像素')
                # 四角与四边中点：排除原图标米色边框色，不断言 CSS。
                points = [(0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1),
                          (width // 2, 0), (width // 2, height - 1), (0, height // 2), (width - 1, height // 2)]
                for x, y in points:
                    p = image[y][x]
                    self.assertFalse(all(abs(a - b) <= 8 for a, b in zip(p[:3], (252, 241, 224))),
                                     f'采样点 {(x, y)} 仍是米色边框')
                self.assertEqual((width, height), (256, 256))


if __name__ == '__main__':
    unittest.main(argv=[sys.argv[0]])
