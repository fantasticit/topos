import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { DEFAULT_OVERLAY } from '@/shared/theme/wallpaper-overlay.js';

const SCHEMA = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../topos-plugin-app-theme/src/save.ts',
);

/**
 * **给模型读的那句缺省值，必须与真值逐个对得上。**
 *
 * `plugin-app-theme` 的工具 schema 里写着「这三格不给即用界面自带的那一档（…）」。
 * 它出过一次错：面板那格抄的是 `tokens.css` 里那段论证（52%），而真值是 40%
 * ——52% 是当初按对比度算出来的，用户看过实机之后要求退回上一版那一档，
 * **值退了、论证没退**，schema 抄的是论证。独立评审挖出来的。
 *
 * 后果与界面上写错一个数不同：**这是模型读的**，模型据此省略那一格时，
 * 拿到的是另一个数，而屏幕上没有任何一处说得出为什么。
 *
 * 判的是「那几个数在不在那句话里」，不判那句话怎么写——措辞可以改，数不可以漂。
 * 这条守卫住在 app 这一侧：真值（`DEFAULT_OVERLAY`）在这个包里，插件包引不动它，
 * 而本仓的跨包源码审计本来就是这么做的。
 */
describe('壁纸叠加的缺省值只有一个真相', () => {
  const text = readFileSync(SCHEMA, 'utf8');
  const line = /这三格不给即用界面自带的那一档（([^）]*)）/u.exec(text)?.[1];

  it('schema 里真有这么一句', () => {
    expect(line, '那句缺省值说明不见了，或者措辞改到正则认不出').not.toBeUndefined();
  });

  it('三个数与 DEFAULT_OVERLAY 逐个相等', () => {
    const percent = (value: number) => `${Math.round(value * 100)}%`;
    const wanted = [
      percent(DEFAULT_OVERLAY.light.maskOpacity),
      percent(DEFAULT_OVERLAY.dark.maskOpacity),
      percent(DEFAULT_OVERLAY.light.panelOpacity),
    ];

    expect(DEFAULT_OVERLAY.light.panelOpacity, '亮暗两档的面板不同值时这条守卫要跟着改').toBe(
      DEFAULT_OVERLAY.dark.panelOpacity,
    );
    for (const value of wanted) {
      expect(line ?? '', `缺了 ${value}：${line ?? '(没有那句话)'}`).toContain(value);
    }
  });
});
