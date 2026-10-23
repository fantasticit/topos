/**
 * **任务列表里那枚状态图标：只有"进行中"配得上持续动效。**
 *
 * 用户原话：「任务列表的图标是死的，让它动起来。」
 *
 * 根因不是"忘了写动画"，而是**这一处从来就没有过**：转录里那份任务清单卡
 * （`process-card.module.css` 的 `.spin`）一直在转，侧栏任务列表这一枚
 * （`SessionStatus`）用的是同一个 `CircleNotch` 字形却是静止的——**同一个图形在同一
 * 个产品里说两句话**。而 `CircleNotch` 这个字形本身除了"转"以外不表达任何东西：
 * 静止时它只是一个缺了口的圆。
 *
 * ## 三条硬判据（`control/rules/ux-design-principles.md`）
 *
 *  1. **动效只表达状态**：`running` 那一档转，`queued` / `needs-input` / `error`
 *     一档都不许转——终态与等待态一直动就成了装饰，而装饰会把"哪条真的在跑"淹掉。
 *  2. **必须有减少动态效果版**：`prefers-reduced-motion: reduce` 下退化成静态。
 *  3. **退化之后仍要可辨**：「旋转是运动，换形是状态」。这一屏满足它靠的是**四档
 *     各自一个字形**（转圈 / 时钟 / 对话气泡 / 圆圈叹号）外加四档各自一个色调——
 *     两者都与动效无关，所以撤掉动效之后一档都没丢。
 *
 * **它守得住什么**：动效挂在哪一档、reduce 档撤没撤、四档的静态形状区不区分得开。
 * **守不住什么**：转得好不好看，以及浏览器到底支不支持 `prefers-reduced-motion`。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SessionStatus } from '@/features/conversation/ui/SessionStatus.js';
import { type UiSession } from '@/features/conversation/model/session.js';

import { parseCss } from '../../../css-cascade.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../src');

const SIDEBAR = parseCss(
  readFileSync(path.join(SRC, 'shared/ui/sidebar.module.css'), 'utf8').replace(
    /:global\(([^)]*)\)/gu,
    '$1',
  ),
);

/** 挂在状态徽标上的、**持续**播放的动效声明。 */
const persistent = SIDEBAR.declarations.filter(
  (decl) =>
    decl.selector.includes('.status') &&
    (decl.property === 'animation' || decl.property === 'animation-iteration-count') &&
    decl.value.includes('infinite'),
);

const PHASES = ['running', 'queued', 'needs-input', 'error'] as const;

function sessionOf(phase: (typeof PHASES)[number]): UiSession {
  return {
    sessionId: `s-${phase}`,
    workspaceId: 'w1',
    phase,
    pendingRequests: [],
  };
}

afterEach(() => {
  cleanup();
});

describe('任务列表的状态图标', () => {
  it('只有「进行中」那一档挂持续动效', () => {
    expect(persistent.length).toBeGreaterThan(0);
    for (const decl of persistent) {
      // 不在媒体查询里（reduce 档那条是撤动效的，不该被数进来）。
      expect(decl.media).toEqual([]);
      expect(decl.selector).toContain("[data-status='running']");
    }
    const others = persistent.filter((decl) =>
      PHASES.filter((phase) => phase !== 'running').some((phase) =>
        decl.selector.includes(`'${phase}'`),
      ),
    );
    expect(others).toEqual([]);
  });

  it('减少动态效果档下动效被撤掉', () => {
    const reduced = SIDEBAR.declarations.filter(
      (decl) =>
        decl.selector.includes('.status') &&
        decl.property === 'animation' &&
        decl.media.some((query) => query.includes('prefers-reduced-motion')),
    );
    expect(reduced.length).toBeGreaterThan(0);
    for (const decl of reduced) {
      expect(decl.value).toBe('none');
      // 撤的必须正是那一档，别顺手把别的状态也写进去。
      expect(decl.selector).toContain("[data-status='running']");
    }
  });

  it('四档的可辨性不依赖动效：静态形状与状态标各不相同', () => {
    const shapes = PHASES.map((phase) => {
      const view = render(<SessionStatus session={sessionOf(phase)} />);
      const host = view.container.querySelector('[data-testid="session-status"]');
      const glyph = host?.querySelector('svg')?.innerHTML ?? '';
      const marker = host?.getAttribute('data-status') ?? '';
      view.unmount();
      return { glyph, marker };
    });
    expect(new Set(shapes.map((one) => one.glyph)).size).toBe(PHASES.length);
    expect(new Set(shapes.map((one) => one.marker)).size).toBe(PHASES.length);
    expect(shapes.every((one) => one.glyph !== '')).toBe(true);
  });
});
