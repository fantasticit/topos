/**
 * **图标只带用得上的那几套粗细，而且用不上的那几套不可能被悄悄用到。**
 *
 * Phosphor 每个图标的定义里同时带着 thin / light / regular / bold / fill / duotone
 * 六套路径，首屏主包里这一项就有 354 KB（未压缩）。全仓只用 regular（全局缺省）、fill
 * （侧栏选中态）与 bold 三套，构建时把另外三套剔掉。
 *
 * 剔掉的代价是：以后谁写了一个被剔掉的粗细，那个图标会渲染成一个空的 `<svg>`，不报错。
 * 所以同一个构建插件还扫一遍打进包里的每一个源码模块：粗细必须是字面量、且在保留清单里，
 * 否则构建直接失败。这里钉的是这两件事本身。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ICON_WEIGHTS,
  iconWeightViolations,
  stripIconWeights,
} from '../../vite-plugin-icon-weights.js';

const require = createRequire(import.meta.url);

function definition(name: string): string {
  const root = path.dirname(path.dirname(require.resolve('@phosphor-icons/react')));
  return readFileSync(path.join(root, 'dist', 'defs', `${name}.es.js`), 'utf8');
}

function weightsIn(code: string): readonly string[] {
  return [...code.matchAll(/\n {2}\[\n {4}"(\w+)",/g)].map((match) => match[1] ?? '');
}

describe('剔除用不上的粗细', () => {
  it('只留下保留清单里的那几套', () => {
    const code = definition('Archive');
    expect(weightsIn(code)).toHaveLength(6);
    expect(weightsIn(stripIconWeights(code))).toEqual(['bold', 'fill', 'regular']);
    expect([...ICON_WEIGHTS].sort()).toEqual(['bold', 'fill', 'regular']);
  });

  it('定义文件的格式变了就报错，不静默放过', () => {
    expect(() => stripIconWeights('const e = new Map([]);')).toThrow();
  });
});

describe('源码里的粗细必须是字面量、且在保留清单里', () => {
  it.each([
    ['<Check weight="bold" />', []],
    ["<GearSix weight={active ? 'fill' : 'regular'} />", []],
    // 条件里的字面量不是粗细：只看三元的两个结果分支。
    ["<GearSix weight={route === 'settings' ? 'fill' : 'regular'} />", []],
    ["<GearSix weight={a ? 'fill' : b ? 'bold' : 'thin'} />", ['thin']],
    ["<IconContext.Provider value={{ weight: 'regular', size: 16 }} />", []],
    ['<p style={{ fontWeight: 600 }} />', []],
    ['<Check weight="thin" />', ['thin']],
    ["<Check weight={active ? 'duotone' : 'regular'} />", ['duotone']],
    ["const defaults = { weight: 'light' };", ['light']],
    ['<Check weight={chosen} />', ['{chosen}']],
  ])('%s', (code, violations) => {
    expect(iconWeightViolations(code)).toEqual(violations);
  });
});
