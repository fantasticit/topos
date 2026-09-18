/**
 * **壁纸叠加：遮罩那一层与面板那层薄纱，由用户自己调。**
 *
 * 用户原话：「壁纸透的效果不好，这样吧，你在外观里加个设置 mask 和不透明度的控件，
 * 我来实时调整，也许你要考虑下不同的图片要不同颜色的 mask 和不透明度。」
 *
 * ## 两件事各由一处守
 *
 *  1. **缺省一格都不许动**（本文件第一节）。遮罩亮 白 46% / 暗 黑 52%、面板 52% 是
 *     按最坏情况算出来的（判据写在 `wallpaper-surfaces.test.ts`）。可调不等于可以
 *     把那三个数改松：没设过的用户看到的必须与今天逐位相同。
 *     缺省从此有两份写法——样式表里那一份与这一层给界面用的那一份（滑块要有初值、
 *     「恢复默认」要回到哪儿）。**两份就会漂**，所以这一节逐位对账。
 *  2. **设过之后真的落到根节点上**（第二节）。
 *
 * ## 为什么带透明度一律 `color-mix`
 *
 * `--card` 存的通道串**自己可能带 alpha**（用户主题允许半透明面板），
 * `hsl(var(--card) / N%)` 会拼成 `hsl(H S% L% / A / N%)`——**整条声明作废且不报错**。
 * 所以面板那一层只把百分比交出去，`color-mix` 那条式子仍旧只写在 `tokens.css` 里。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { hexToChannel } from '@/shared/theme/skin.js';
import {
  DEFAULT_OVERLAY,
  overlayProperties,
  resolveOverlay,
} from '@/shared/theme/wallpaper-overlay.js';

const TOKENS = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../src/shared/theme/tokens.css',
  ),
  'utf8',
);

/** 样式表里某个 token 的所有声明，按出现顺序。亮档在前、暗档在后。 */
function declared(property: string): readonly string[] {
  return [...TOKENS.matchAll(new RegExp(`^\\s*${property}:\\s*([^;]+);`, 'gmu'))].map((hit) =>
    (hit[1] ?? '').trim(),
  );
}

describe('壁纸叠加的缺省与样式表逐位对账', () => {
  /**
   * `--bg-mask` 在样式表里是一条 HSL 通道串（`H S% L% / A`），两档各一条。
   * 这一层给界面的缺省是十六进制加一个 0~1 的数——两种写法，同一个颜色。
   *
   * 变异：把亮档那个 `0.46` 改成 `0.5`，这一条红。
   */
  it('遮罩的两档缺省与 tokens.css 里那两条逐位相同', () => {
    const masks = declared('--bg-mask');

    expect(masks).toHaveLength(2);
    expect(masks[0]).toBe(
      `${hexToChannel(DEFAULT_OVERLAY.light.maskColor)} / ${String(DEFAULT_OVERLAY.light.maskOpacity)}`,
    );
    expect(masks[1]).toBe(
      `${hexToChannel(DEFAULT_OVERLAY.dark.maskColor)} / ${String(DEFAULT_OVERLAY.dark.maskOpacity)}`,
    );
  });

  /**
   * 面板那层薄纱**亮暗共用一档**（52%，由「暗色档配纯白壁纸」那一端定出来的边界）。
   *
   * 变异：把 `--surface-veil-opacity` 改成 `51%`，这一条红。
   */
  it('面板那层薄纱的缺省与 tokens.css 里那一档逐位相同，且亮暗共用', () => {
    const veil = declared('--surface-veil-opacity');

    expect(veil).toEqual([`${String(DEFAULT_OVERLAY.light.panelOpacity * 100)}%`]);
    expect(DEFAULT_OVERLAY.dark.panelOpacity).toBe(DEFAULT_OVERLAY.light.panelOpacity);
  });

  /**
   * **式子留在样式表里，这一层只交百分比。** 界面若自己拼一条 `color-mix`，
   * 那条式子就有两份；而写错成 `hsl(var(--card) / N%)` 的那一份会整条作废且不报错。
   *
   * 变异：把 `--surface-veil` 写回字面 `52%`，这一条红。
   */
  it('薄纱那条 color-mix 只写在样式表里，且读的就是这一格', () => {
    /* 归一空白再比：这条式子够长，格式化器换不换行不该让判据碎掉。 */
    const declaration = (declared('--surface-veil')[0] ?? '').replace(/\s+/gu, ' ');

    expect(declaration).toBe(
      'color-mix( in srgb, hsl(var(--background)) var(--surface-veil-opacity), transparent )',
    );
  });
});

describe('没设过就落回缺省', () => {
  it('整份构图缺席时，两档各自落回自己那一套', () => {
    expect(resolveOverlay(undefined, 'light')).toEqual(DEFAULT_OVERLAY.light);
    expect(resolveOverlay(undefined, 'dark')).toEqual(DEFAULT_OVERLAY.dark);
  });

  /**
   * **逐格落回，不是整组落回。** 只调了颜色的用户，浓度那两格必须还是缺省——
   * 整组落回的写法在这里看不出差别，等到用户只动一格时才会把另外两格一起重置。
   */
  it('只设了一格时，另外两格各自落回缺省', () => {
    expect(resolveOverlay({ maskColor: '#112233' }, 'dark')).toEqual({
      ...DEFAULT_OVERLAY.dark,
      maskColor: '#112233',
    });
    expect(resolveOverlay({ panelOpacity: 0.8 }, 'light')).toEqual({
      ...DEFAULT_OVERLAY.light,
      panelOpacity: 0.8,
    });
  });

  /**
   * **认不出的颜色当没设，而不是让它一路走到 `hexToChannel` 去抛。**
   *
   * 判据用的是 `isChannelHex`——与 `hexToChannel` 同一条正则，不在这里另抄一份。
   * 这一道守的是**这一层不许炸**（调它的 `applyAppearance` 由 effect 无保护地调起），
   * 与 `asComposition` 挡 `NaN` 是同一类，不是第二份校验。
   */
  it('认不出写法的遮罩颜色当没设过', () => {
    expect(resolveOverlay({ maskColor: 'rgb(1, 2, 3)' }, 'dark')).toEqual(DEFAULT_OVERLAY.dark);
  });
});

describe('设过之后写到根节点上', () => {
  /**
   * **给了就写、没给就撤**——本仓在这条上栽过：内联样式压过一切，上一套主题留下的
   * 那几格会让样式表里的缺省永远轮不到生效，而没有任何一处报错。
   */
  it('一格都没设时，两格属性都不写——样式表里那两档才轮得到生效', () => {
    expect(overlayProperties(undefined, 'dark')).toEqual({
      '--bg-mask': undefined,
      '--surface-veil-opacity': undefined,
    });
    expect(overlayProperties({ focusX: 0.2 }, 'dark')).toEqual({
      '--bg-mask': undefined,
      '--surface-veil-opacity': undefined,
    });
  });

  /**
   * **遮罩那一格颜色与浓度必须一起写。** 只写一半的话，另一半从样式表里取——
   * 而用户改的是「白色遮罩压 20%」，屏幕上会是「白色遮罩压 52%」，
   * 或者在暗色档变成「黑色遮罩压 20%」。两种都不是他调的那一档。
   */
  it('只设了遮罩颜色时，浓度按缺省一起写进同一条通道串', () => {
    expect(overlayProperties({ maskColor: '#112233' }, 'dark')['--bg-mask']).toBe(
      `${hexToChannel('#112233')} / ${String(DEFAULT_OVERLAY.dark.maskOpacity)}`,
    );
  });

  it('面板那一格交出去的是百分比，式子不在这一层', () => {
    const written = overlayProperties({ panelOpacity: 0.375 }, 'light');

    expect(written['--surface-veil-opacity']).toBe('37.5%');
    // 只动面板那一格时，遮罩不跟着被钉死成缺省——样式表里那两档还要随明暗切换。
    expect(written['--bg-mask']).toBeUndefined();
  });

  /**
   * **两端都要写得出来。** 0 是「这一层完全不压」、1 是「把它整个盖住」，
   * 都是正经的设置；这里守的是它们不被当成「没设过」而落回缺省。
   */
  it('0 与 1 两端都照写，不被当成没设过', () => {
    expect(overlayProperties({ maskOpacity: 0 }, 'dark')['--bg-mask']).toBe(
      `${hexToChannel(DEFAULT_OVERLAY.dark.maskColor)} / 0`,
    );
    expect(overlayProperties({ panelOpacity: 1 }, 'dark')['--surface-veil-opacity']).toBe('100%');
  });
});
