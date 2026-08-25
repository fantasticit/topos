/**
 * **侧栏顶上那个字标。**
 *
 * 此前那一格只有一行灰字（`GoodJob 0.0.1`）——那是版本信息，不是标志：用户第一眼
 * 落到的地方没有任何东西说得出这是什么产品。
 *
 * 判据落在**结构与取色来源**上，不落在文案：
 *
 *  1. 名字来自 `BRAND_NAME`，不是又写死一遍（改名要能一处改完）；
 *  2. 字标分两段，后半截单独上色——重音在后半截，整词染红是另一回事；
 *  3. 红从 `--logo-accent` 取，**不是** `--brand`：后者被钉死等于前景
 *     （`brand.test.ts` 那条裁决管的是按钮与选中态），塞进去会让发送钮一起变红；
 *  4. 手是纸白，不跟着 `--foreground` 走——底永远是那支红，跟着走的话暗色下会变成
 *     红底浅灰手；
 *  5. 版本号仍在，且不混进标志。
 */
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { BrandLockup } from '@/BrandLockup.js';
import { BRAND_NAME } from '@/brand.js';

afterEach(() => {
  cleanup();
});

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');
const CSS = readFileSync(path.join(srcDir, 'brand-lockup.module.css'), 'utf8');
/*
 * **组件文件也要扫。** SVG 住在 `.tsx` 里，而给一个 `<rect>` 写死 `fill` 是最自然
 * 不过的手滑——此前这条用例只读 `.module.css`，那个手滑一条告警都不会有（实测：
 * 把 `className={styles.markPlate}` 换成 `fill="#c8010b"`，全绿）。
 * `rules/frontend-theming.md` 的禁令本来就覆盖 `.tsx`。
 *
 * **先剥注释**：那份文件的注释里就写着「不写死 `#c8010b`」这句说明，不剥的话这条
 * 用例会被自己的文档绊倒（与 `brand-name.test.ts` 的 `code()` 同一手法）。
 */
const TSX = readFileSync(path.join(srcDir, 'BrandLockup.tsx'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/[^\n]*/g, '');
const TOKENS = readFileSync(path.join(srcDir, 'tokens.css'), 'utf8');

function blockOf(css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`);
  if (at === -1) {
    return '';
  }
  const from = css.indexOf('{', at);
  return css.slice(from + 1, css.indexOf('}', from)).replace(/\s+/g, ' ');
}

describe('字标摆得出产品是什么', () => {
  /**
   * **字标必须是两段，且两段各用各的 class。**
   *
   * 这是这次视觉改动的核心契约——红色重音只在后半截，整词染红是另一回事。此前这条
   * 只断言"拼起来含产品名"，对"分没分两段"完全不敏感：把两个 span 合成一个，
   * 六条用例照样全绿（实测），而全仓再没有第二处说得出这件事。
   */
  it('名字来自常量，且真的分成两段、各自上色', () => {
    render(<BrandLockup />);
    const lockup = document.querySelector('[data-brand-lockup]');
    const parts = [...(lockup?.querySelectorAll('[data-brand-lockup] span') ?? [])];
    const words = [...(lockup?.querySelectorAll('span') ?? [])].filter(
      (one) => (one.textContent ?? '') !== '' && !one.hasAttribute('data-app-version'),
    );

    expect(lockup?.getAttribute('data-brand-lockup')).toBe(BRAND_NAME);
    void parts;
    // 恰好两段，拼起来正好是产品名——改名之后这条会逼着两段一起对上。
    expect(words).toHaveLength(2);
    expect(words.map((one) => one.textContent ?? '').join('')).toBe(BRAND_NAME);
    // 两段各用各的 class：同一个 class 意味着后半截那点红没了。
    expect(words[0]?.className).not.toBe(words[1]?.className);
  });

  it('图标画得出来，且带无障碍名字', () => {
    render(<BrandLockup />);
    const mark = document.querySelector('[data-brand-lockup] svg');

    expect(mark?.getAttribute('role')).toBe('img');
    expect(mark?.getAttribute('aria-label')).toBe(BRAND_NAME);
    // 底板 + 袖口 + 掌心 + 拇指，共四块；少一块就不是那只手了。
    expect(mark?.querySelectorAll('rect')).toHaveLength(4);
  });

  it('有版本就摆出来，没有就整格不出现', () => {
    const { rerender } = render(<BrandLockup version="1.2.3" />);
    expect(document.querySelector('[data-app-version="1.2.3"]')).not.toBeNull();

    rerender(<BrandLockup />);
    expect(document.querySelector('[data-app-version]')).toBeNull();
  });
});

describe('取色只走 token', () => {
  it('那支红有亮暗两档——暗色下 40% 亮度的红压在 8% 背景上读不出来', () => {
    const light = TOKENS.split(":root[data-scheme='dark']")[0] ?? '';
    const dark = TOKENS.split(":root[data-scheme='dark']")[1] ?? '';

    expect(light).toMatch(/--logo-accent:/);
    expect(dark).toMatch(/--logo-accent:/);
  });

  /**
   * **不许接到 `--brand` 上。** 那个角色被钉死等于前景（`brand.test.ts`：
   * 「不再另起一个色相当品牌锚点」），而那条裁决管的是按钮与选中态——把标志红
   * 塞进去会让发送钮、导航选中一起变红，正是它否掉的东西。
   */
  it('字标后半截与图标底用同一支 --logo-accent，不碰 --brand', () => {
    expect(blockOf(CSS, '.wordTail')).toMatch(/hsl\(var\(--logo-accent\)\)/);
    expect(blockOf(CSS, '.markPlate')).toMatch(/hsl\(var\(--logo-accent\)\)/);
    expect(CSS).not.toMatch(/var\(--brand\)/);
  });

  /**
   * **写死的颜色只允许那一处，且必须是手。**
   *
   * 底永远是那支红（它不跟着亮暗翻），所以手必须是纸白——接到 `--foreground` 上的话，
   * 暗色模式下会变成红底上的浅灰手。除此之外一个 hex 都不许有：那是暗色模式失守的老路
   * （`--danger` 当年就是被两个 module.css 各抄一遍抄出来的）。
   */
  it('写死的颜色只有手那一处，且只许出现在样式里', () => {
    expect(CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual(['#fff']);
    expect(blockOf(CSS, '.markHand')).toMatch(/fill: #fff/);
    // 组件里一个都不许有：那一格没有"例外"可言，颜色全部走 class。
    expect(TSX.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(TSX).not.toMatch(/\bfill=/);
  });
});
