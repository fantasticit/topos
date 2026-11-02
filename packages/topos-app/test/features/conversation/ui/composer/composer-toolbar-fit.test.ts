import { describe, expect, it } from 'vitest';
import {
  chooseToolbarFit,
  fitsToolbarText,
  fitsToolbarGeometry,
} from '@/features/conversation/ui/composer/composer-toolbar-fit.js';

describe('chooseToolbarFit', () => {
  it('按当前内容选择第一个能完整容纳的档位', () => {
    expect(chooseToolbarFit(null, [false, true, true, true], [0, 0, 0, 0])).toBe('icons');
    expect(chooseToolbarFit(null, [false, false, true, true], [0, 0, 0, 0])).toBe('tight');
    expect(chooseToolbarFit(null, [false, false, false, true], [0, 0, 0, 0])).toBe('wrapped');
  });

  it('溢出立即降档，升档须有余量', () => {
    expect(chooseToolbarFit('full', [false, true, true, true], [0, 0, 0, 0])).toBe('icons');
    expect(chooseToolbarFit('tight', [true, true, true, true], [4, 7, 0, 0])).toBe('tight');
    expect(chooseToolbarFit('tight', [true, true, true, true], [4, 9, 0, 0])).toBe('icons');
  });
});

describe('fitsToolbarText', () => {
  it('长模型名在按钮内省略时，完整档仍可显示其他标签', () => {
    expect(fitsToolbarText('full', [52, 38, 32, 70], false)).toBe(true);
    expect(fitsToolbarText('full', [1, 38, 32, 70], false)).toBe(false);
  });

  it('图标档容许模型名省略，但要留出可识别宽度', () => {
    expect(fitsToolbarText('icons', [1, 1, 1, 48], false)).toBe(true);
    expect(fitsToolbarText('icons', [1, 1, 1, 47], false)).toBe(false);
    expect(fitsToolbarText('icons', [1, 1, 1, 48], true)).toBe(false);
  });
});

describe('fitsToolbarGeometry', () => {
  const boundary = { left: 0, right: 100, top: 0, bottom: 40 };
  const first = { left: 0, right: 40, top: 0, bottom: 30 };

  it('以实际矩形判定溢出与相交', () => {
    expect(fitsToolbarGeometry(boundary, [first, { ...first, left: 42, right: 80 }], false)).toBe(
      true,
    );
    expect(fitsToolbarGeometry(boundary, [first, { ...first, left: 39, right: 80 }], false)).toBe(
      false,
    );
    expect(fitsToolbarGeometry(boundary, [first, { ...first, left: 80, right: 101 }], false)).toBe(
      false,
    );
  });

  it('完整文字被截断时不能保持当前档位', () => {
    expect(fitsToolbarGeometry(boundary, [first], true)).toBe(false);
  });
});
