import { describe, expect, it } from 'vitest';
import {
  chooseToolbarFit,
  fitsToolbarText,
  fitsToolbarGeometry,
  fitsSummonLabel,
} from '@/features/conversation/ui/composer/composer-toolbar-fit.js';

describe('chooseToolbarFit', () => {
  it('按当前内容选择第一个能完整容纳的档位', () => {
    expect(chooseToolbarFit(null, [false, true, true, true], [false, false, false, false])).toBe(
      'icons',
    );
    expect(chooseToolbarFit(null, [false, false, true, true], [false, false, false, false])).toBe(
      'tight',
    );
    expect(chooseToolbarFit(null, [false, false, false, true], [false, false, false, false])).toBe(
      'wrapped',
    );
  });

  it('溢出立即降档，升档须有余量', () => {
    expect(chooseToolbarFit('full', [false, true, true, true], [false, false, false, false])).toBe(
      'icons',
    );
    expect(chooseToolbarFit('tight', [true, true, true, true], [false, false, false, false])).toBe(
      'tight',
    );
    expect(chooseToolbarFit('tight', [true, true, true, true], [false, true, false, false])).toBe(
      'icons',
    );
  });
});

describe('fitsToolbarText', () => {
  it('长模型名在按钮内省略时，完整档仍可显示其他标签', () => {
    expect(
      fitsToolbarText('full', { workspace: 52, permission: 38, thinking: 32, model: 70 }, false),
    ).toBe(true);
    expect(
      fitsToolbarText('full', { workspace: 1, permission: 38, thinking: 32, model: 70 }, false, {
        workspace: 52,
        permission: 38,
        thinking: 32,
        model: 70,
      }),
    ).toBe(false);
  });

  it('图标档容许模型名省略，但要留出可识别宽度', () => {
    const widths = { workspace: 1, permission: 1, thinking: 1, model: 48 };
    expect(fitsToolbarText('icons', widths, false)).toBe(true);
    expect(
      fitsToolbarText('icons', { ...widths, model: 47 }, false, { ...widths, model: 80 }),
    ).toBe(false);
    expect(fitsToolbarText('icons', widths, true)).toBe(false);
  });

  it('短模型名与空名称按自然宽度判断', () => {
    for (const modelWidth of [34, 42, 0]) {
      const widths = { workspace: 52, permission: 38, thinking: 32, model: modelWidth };
      expect(fitsToolbarText('full', widths, false, widths)).toBe(true);
    }
    expect(
      fitsToolbarText('full', { workspace: 52, permission: 38, thinking: 32, model: 30 }, false, {
        workspace: 52,
        permission: 38,
        thinking: 32,
        model: 80,
      }),
    ).toBe(false);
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

describe('fitsSummonLabel', () => {
  it('长名称至少保留可读宽度，短名称按自然宽度判断', () => {
    expect(fitsSummonLabel(24, 243)).toBe(true);
    expect(fitsSummonLabel(0, 243)).toBe(false);
    expect(fitsSummonLabel(12, 12)).toBe(true);
    expect(fitsSummonLabel(0, 12)).toBe(false);
  });
});
