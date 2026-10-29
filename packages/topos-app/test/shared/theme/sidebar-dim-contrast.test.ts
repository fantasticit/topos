/**
 * **侧栏那棵工作区树里的次要文字，压在它真正落到的每一种底上都要过 AA。**
 *
 * 用户报「侧边目录树的文字太浅，读不清」。实测（Chromium 读 `getComputedStyle`，
 * 亮暗各一遍）下来，树里的**主文字并不浅**——工作区名 13 ～ 15:1，任务标题
 * 10 ～ 15:1。浅的是 `--sidebar-text-dim` 那一档：计数徽章、时间戳、状态与段标题。
 *
 * ## 根因：透明度只对着一种底反推过
 *
 * 这一档写成 `hsl(var(--foreground) / 0.x)`，而**半透明文字的对比度取决于它压在
 * 什么底上**。取值当初是按「压到侧栏缺省底上刚好过 4.5」反推的，可它实际落到的底
 * 有五种：缺省底、悬停行、选中行、普通行的计数徽章、当前工作区那一行的计数徽章
 *（徽章自己的 8% 填充再叠在行底上）。后面几种底更靠近中灰，同一个透明度压上去
 * 对比度掉到 4.07 ～ 4.4——**全部低于 AA 正文的 4.5**，而选中行与当前工作区行
 * 永远在屏幕上，不是边角态。
 *
 * ## 这份用例算的是什么
 *
 * 把 `tokens.css` 与 `sidebar.module.css` 里的真值取出来，按 source-over 一层层合成
 * 出每一种底，再算 WCAG 对比度。**不硬编码任何 rgb**：底是由 token 合成出来的，改
 * 底色或改徽章填充都会让这里跟着动。
 *
 * 合成模型与真引擎对过账：本用例算出的五种底与 Chromium 逐元素量到的
 * `rgb(216,216,218)` / `rgb(217,217,220)` / `rgb(224,224,226)` / `rgb(232,232,234)` /
 * `rgb(241,241,243)`（亮色档）逐个吻合。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseCss, type CssDeclaration } from '../../css-cascade.js';
import {
  MIN_TEXT_CONTRAST,
  channelsOf,
  compositeOver,
  contrastOfChannels,
  type Channels,
} from './contrast-support.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const palette = readFileSync(
  path.resolve(here, '../../../src/shared/theme/palette.generated.css'),
  'utf8',
);
const tokenSheet = readFileSync(path.resolve(here, '../../../src/shared/theme/tokens.css'), 'utf8');
const tokens = parseCss(
  palette + tokenSheet.replace(/^@import '\.\/palette\.generated\.css';\s*/u, ''),
);
const sidebar = parseCss(
  readFileSync(path.resolve(here, '../../../src/shared/ui/sidebar.module.css'), 'utf8'),
);

type Scheme = 'light' | 'dark';

/** 亮色档只看 `:root`；暗色档是 `:root` 被 `:root[data-scheme='dark']` 覆盖后的结果。 */
function tokenTable(scheme: Scheme): ReadonlyMap<string, string> {
  const table = new Map<string, string>();
  const wanted = scheme === 'light' ? [':root'] : [':root', ":root[data-scheme='dark']"];
  for (const selector of wanted) {
    for (const one of tokens.declarations) {
      if (one.selector === selector && one.property.startsWith('--') && one.media.length === 0) {
        table.set(one.property, one.value);
      }
    }
  }
  return table;
}

/** 把 `var(--a)` 一层层展开，直到剩下字面量。 */
function expand(value: string, table: ReadonlyMap<string, string>): string {
  let current = value;
  for (let round = 0; round < 8 && current.includes('var('); round += 1) {
    current = current.replace(
      /var\((--[\w-]+)\)/g,
      (whole, name: string) => table.get(name) ?? whole,
    );
  }
  return current;
}

interface Paint {
  readonly color: Channels;
  readonly alpha: number;
}

/** `hsl(H S% L% / A)` → 颜色 + 透明度。没写透明度就是不透明。 */
function paintOf(css: string): Paint {
  const alpha = /\/\s*([\d.]+)\s*\)/.exec(css);
  return { color: channelsOf(css), alpha: alpha === null ? 1 : Number(alpha[1]) };
}

function paintToken(name: string, table: ReadonlyMap<string, string>): Paint {
  const raw = table.get(name);
  if (raw === undefined) {
    throw new Error(`tokens.css 里没有 ${name}`);
  }
  return paintOf(expand(raw, table));
}

/** 从 `sidebar.module.css` 里取某条规则的某个属性——徽章的填充是写在那里的字面量。 */
function sidebarValue(selector: string, property: string): string {
  const hit = sidebar.declarations.find(
    (one: CssDeclaration) => one.selector === selector && one.property === property,
  );
  if (hit === undefined) {
    throw new Error(`sidebar.module.css 里没有 ${selector} 的 ${property}`);
  }
  return hit.value;
}

function bedsOf(scheme: Scheme): ReadonlyMap<string, Channels> {
  const table = tokenTable(scheme);
  const surface = paintToken('--sidebar-surface', table);
  const base = surface.color;
  const hover = paintToken('--hover-bg', table);
  const active = paintToken('--active-bg', table);
  const badge = paintOf(expand(sidebarValue('.workspaceCount', 'background'), table));

  const hoverBed = compositeOver(hover.color, hover.alpha, base);
  return new Map([
    ['侧栏缺省底', base],
    ['悬停行', hoverBed],
    ['选中行', compositeOver(active.color, active.alpha, base)],
    ['普通行的计数徽章', compositeOver(badge.color, badge.alpha, base)],
    ['当前工作区那一行的计数徽章', compositeOver(badge.color, badge.alpha, hoverBed)],
  ]);
}

const SCHEMES: readonly Scheme[] = ['light', 'dark'];

describe('侧栏工作区树的次要文字对比度', () => {
  it.each(SCHEMES)('%s：五种底上都过 AA 正文档', (scheme) => {
    const table = tokenTable(scheme);
    const dim = paintToken('--sidebar-text-dim', table);

    for (const [name, bed] of bedsOf(scheme)) {
      const ratio = contrastOfChannels(compositeOver(dim.color, dim.alpha, bed), bed);
      expect(ratio, `${scheme} · ${name}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
  });

  /*
   * **三档层级不许塌成两档。** 抬透明度是为了读得清，不是为了把次要文字顶成正文——
   * 导航项那一档（`nav-item.module.css` 的 0.72）必须仍然比它更实，否则"这是次要的"
   * 这句话在屏幕上就没人说了。
   */
  it.each(SCHEMES)('%s：仍比导航项那一档更淡', (scheme) => {
    const dim = paintToken('--sidebar-text-dim', tokenTable(scheme));

    expect(dim.alpha).toBeLessThan(0.72);
  });

  /*
   * 合成模型自己要可证伪：底必须真的随 token 走。五种底两两不同、且缺省底就是
   * `--sidebar-surface` 本身——若哪天有人把合成写成了直查，这一条会先红。
   */
  it.each(SCHEMES)('%s：五种底各不相同，且缺省底就是侧栏表面本身', (scheme) => {
    const beds = bedsOf(scheme);
    const surface = paintToken('--sidebar-surface', tokenTable(scheme));

    expect(beds.get('侧栏缺省底')).toEqual(surface.color);
    expect(new Set([...beds.values()].map((one) => one.join(','))).size).toBe(beds.size);
  });
});
