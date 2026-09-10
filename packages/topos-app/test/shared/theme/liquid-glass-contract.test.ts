/**
 * 内置风格「液态玻璃」的两条硬契约。
 *
 * ## 为什么这两条要单独守，而不是并进 `primary-button-contrast.test.ts`
 *
 * 那一份守的是 **antd 那条通道**：`colorPrimary` 接到 `--brand`，测的是
 * `surface.brand`。而液态玻璃的主按钮**根本不走那条路**——`liquid-glass.css` 里用
 * `html[data-native-style='liquid-glass'] :where(.ant-btn-primary)` 直接把
 * `background` 覆盖掉了。
 *
 * 后果实测：改造前那条 `aurora → orbit` 渐变配白字，两端分别只有 4.13:1 与 4.11:1，
 * **低于 WCAG AA 的 4.5:1**，而 `primary-button-contrast.test.ts` 全绿——因为它守的
 * 那条通道确实没问题。同一件事两条路，门禁只守住了其中一条，这正是本仓反复吃过的形态。
 *
 * ## 为什么读 CSS 文件而不是渲染后取计算值
 *
 * 这些值是 CSS 自定义属性，没有任何 TS 模块碰得到它们；而 jsdom 不实现
 * `backdrop-filter` 与自定义属性的层叠解析，渲染一遍取到的也不是真值。
 * 读源文件是唯一说得准的那条路，`library-preview-overflow.test.ts` 用的是同一手法。
 *
 * ## 断言的是判据，不是色值
 *
 * 两条都不写「必须等于某个颜色」——那是 `topos/no-presentation-assertion` 拦的东西，
 * 也确实不该测。这里测的是**对比度达不达标**与**渐变里有没有够不着的字面量**，
 * 换一版配色它们照样成立。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { MIN_TEXT_CONTRAST, contrastOf } from './contrast-support.js';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src');
const CSS = readFileSync(path.join(srcDir, 'shared/theme/liquid-glass.css'), 'utf8');

/** 主按钮上的字色。液态玻璃两档都用白字。 */
const BUTTON_TEXT = 'hsl(0 0% 100%)';

/**
 * 取某个选择器块里的一条自定义属性。
 *
 * 选择器按**原文**匹配，因为亮色那一档是靠多一个属性选择器区分的
 * （`[data-scheme='light']`），模糊匹配会把两个块混成一个。
 */
function customProperty(selector: string, property: string): string {
  const start = CSS.indexOf(`${selector} {`);
  expect(start, `找不到选择器块：${selector}`).toBeGreaterThanOrEqual(0);
  const block = CSS.slice(start, CSS.indexOf('\n}', start));
  const matched = new RegExp(`${property}:\\s*([^;]+);`).exec(block);
  expect(matched, `${selector} 里没有 ${property}`).not.toBeNull();
  return (matched?.[1] ?? '').trim();
}

const DARK = ":root[data-native-style='liquid-glass']";
const LIGHT = ":root[data-native-style='liquid-glass'][data-scheme='light']";

describe('液态玻璃：主操作按钮的字看得见', () => {
  /*
   * 亮暗各测一次。**只测一种是不够的**：强调色在两档下是两个独立取值，
   * 而白字是同一个——测暗的过了不代表亮的也过。
   */
  for (const [label, selector] of [
    ['暗色', DARK],
    ['亮色', LIGHT],
  ] as const) {
    it(`${label}档：强调色与白字的对比度达到 ${String(MIN_TEXT_CONTRAST)}:1`, () => {
      const accent = customProperty(selector, '--glass-accent');

      expect(contrastOf(BUTTON_TEXT, accent)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    });
  }

  /**
   * 主按钮必须用强调色，不能回去用背景氛围色。
   *
   * 这一条守的是「背景要弱、主操作要强，两个相反的要求不能共用一个 token」：
   * 共用之后，任何一次压低背景氛围都会顺带把主操作压暗，而对比度那条测试要到
   * 下一次跑才发现——那时改的人已经不知道自己动了按钮。
   */
  it('主按钮取强调色，而不是背景极光', () => {
    const start = CSS.indexOf('.ant-btn-primary)');
    expect(start, '找不到主按钮的规则').toBeGreaterThanOrEqual(0);
    const rule = CSS.slice(start, CSS.indexOf('}', start));

    expect(rule).toContain('--glass-accent');
    expect(rule).not.toContain('--glass-aurora');
  });
});

describe('液态玻璃：背景渐变在两种颜色模式下都够得着', () => {
  /**
   * 改造前 `linear-gradient` 三站里只有中间一站走变量，两端写死
   * `hsl(258 44% 11%)` / `hsl(286 42% 10%)`。亮色覆盖块换掉 `--glass-canvas`
   * 却够不着那两端，于是亮色模式的背景是「左上近黑深紫 → 中间浅带 → 右下深紫」。
   *
   * 判据写成「渐变里不许出现够不着的字面量」而不是「必须等于某几个变量」：
   * 后者会把配色钉死，而真正的要求是**换模式时每一站都跟着走**。
   */
  it('linear-gradient 的每一站都是主题变量', () => {
    const matched = /linear-gradient\(([^;]+)\)/.exec(CSS);
    expect(matched, '找不到背景的 linear-gradient').not.toBeNull();
    const gradient = matched?.[1] ?? '';

    // 角度那一站（145deg）不是颜色，其余每一段都必须引用变量。
    const stops = gradient
      .split(',')
      .map((part) => part.trim())
      .filter((part) => !/^[\d.]+deg$/.test(part));

    expect(stops.length).toBeGreaterThan(0);
    for (const stop of stops) {
      expect(stop, `渐变里有够不着的颜色字面量：${stop}`).toContain('var(--');
    }
  });

  /** 亮色档必须自己给出渐变两端，否则它拿到的仍是暗色那两站。 */
  for (const property of ['--glass-canvas-far', '--glass-canvas-near']) {
    it(`亮色档覆盖了 ${property}`, () => {
      expect(customProperty(LIGHT, property)).not.toBe('');
    });
  }
});

describe('液态玻璃：降低透明度偏好下仍然可用', () => {
  /**
   * 这一条本次没改，但 spec 的 A-6 列了它，而「没碰它」不等于「验过它」——
   * 改造把三档 surface 的不透明度全调了一遍，降级块正是靠 `--glass-tint` 派生的，
   * 一次手滑就能让降级态跟着变透明，而那时用户既看不清字也关不掉玻璃。
   */
  it('降级块把两档模糊都关掉', () => {
    const start = CSS.indexOf('@media (prefers-reduced-transparency: reduce)');
    expect(start, '找不到降低透明度的降级块').toBeGreaterThanOrEqual(0);
    const block = CSS.slice(start);

    expect(/--glass-blur:\s*none;/.test(block), '--glass-blur 没有置 none').toBe(true);
    expect(/--glass-blur-strong:\s*none;/.test(block), '--glass-blur-strong 没有置 none').toBe(
      true,
    );
  });
});
