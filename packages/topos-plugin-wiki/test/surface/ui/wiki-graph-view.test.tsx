// @vitest-environment jsdom
/**
 * **关系图的可视操作：滚轮缩放、拖拽平移、重置。**
 *
 * 用户原话是「关系图很乱，可视化无法调整」——这三样就是"调得动"那件事本身。
 * 它们全部落在一个 `transform` 上（`translate(x, y) scale(k)`），所以判据就是那串
 * 变换有没有按操作变。
 *
 * **jsdom 没有布局**：`getBoundingClientRect` 恒为全零，而缩放要靠它把屏幕坐标换算成
 * 画布坐标。所以这里把它按一块真实尺寸的画布桩起来——**不桩的话缩放那一支会走进
 * 「量不出画布」的兜底分支**，测到的是另一件事。
 *
 * 它守不住的：图好不好看、点有没有叠在一起。那由力导向那一侧的用例与实机截图说。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiGraph } from '@/surface/ui/WikiGraph.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * **jsdom 没有 `PointerEvent`**，于是 testing-library 退回普通 `Event`，
 * `clientX` / `clientY` 在投递途中被丢掉。平移那一支算出来的是
 * `undefined - undefined === NaN`，而 `translate(NaN, NaN)` 与
 * `translate(0, 0)` 字符串不同、与另一个 `NaN` 字符串又相同——于是
 * 「拖过之后变了」恒真、「取消之后不再动」也恒真。实测：整个删掉
 * `onPointerCancel` 处理器，这两条照样绿。
 *
 * `MouseEvent` 带 `clientX` / `clientY`，事件类型名由 `fireEvent` 那一侧决定，
 * 所以拿它当 `PointerEvent` 用就够把坐标送进去。
 */
beforeEach(() => {
  vi.stubGlobal('PointerEvent', MouseEvent);
});

const snapshot = buildWikiSnapshot([
  { path: 'gen/index.md', text: '# 目录\n[[alpha]]\n[[beta]]' },
  { path: 'gen/alpha.md', text: '# Alpha\n[[beta]]' },
  { path: 'gen/beta.md', text: '# Beta' },
]);

/** 把画布桩成 760×520 的真实尺寸；jsdom 不排版，不桩就量不出来。 */
function setup() {
  const view = render(<WikiGraph snapshot={snapshot} selected="" onSelect={vi.fn()} />);
  const svg = view.container.querySelector('[data-wiki-canvas]') as SVGSVGElement;
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 760,
    bottom: 520,
    width: 760,
    height: 520,
    toJSON: () => ({}),
  } as DOMRect);
  return { ...view, svg };
}

/** 当前那串变换。图上的一切可视调整最后都落在它身上。 */
function transformOf(svg: SVGSVGElement): string {
  return svg.querySelector('g')?.getAttribute('transform') ?? '';
}

/**
 * 变换里那两个平移量。**取数值而不是比字符串**：`NaN` 与 `NaN` 的字符串相等，
 * 拿字符串比较的话「没动」与「算坏了」长得一模一样。
 */
function panOf(svg: SVGSVGElement): { x: number; y: number } {
  const found = /translate\(([-\d.e]+), ([-\d.e]+)\)/u.exec(transformOf(svg));
  return { x: Number(found?.[1] ?? Number.NaN), y: Number(found?.[2] ?? Number.NaN) };
}

/** 变换里那个缩放倍数。比字符串更有区分力：放大与缩小在字符串上只是"不一样"。 */
function scaleOf(svg: SVGSVGElement): number {
  return Number(/scale\(([\d.]+)\)/u.exec(transformOf(svg))?.[1] ?? Number.NaN);
}

describe('关系图调得动', () => {
  it('滚轮向上放大、向下缩小，反向滚回到原来的倍数', () => {
    const { svg } = setup();
    const start = scaleOf(svg);

    fireEvent.wheel(svg, { deltaY: -100, clientX: 380, clientY: 260 });
    const bigger = scaleOf(svg);
    fireEvent.wheel(svg, { deltaY: 100, clientX: 380, clientY: 260 });
    const back = scaleOf(svg);
    fireEvent.wheel(svg, { deltaY: 100, clientX: 380, clientY: 260 });
    const smaller = scaleOf(svg);

    /* 方向对：向上放大、向下缩小。只断"变了"的话，两个方向写反也照样绿。 */
    expect(bigger).toBeGreaterThan(start);
    expect(smaller).toBeLessThan(start);
    /* 可逆：反向滚同样的量回到原来的倍数，不是单向漂移（浮点，留一点余量）。 */
    expect(Math.abs(back - start)).toBeLessThan(0.001);
  });

  it('按住拖动会平移，位移与手指走过的距离一致，松开之后停在那儿', () => {
    const { svg } = setup();
    const before = panOf(svg);

    fireEvent.pointerDown(svg, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(svg, { clientX: 160, clientY: 140, pointerId: 1 });
    const dragging = panOf(svg);
    fireEvent.pointerUp(svg, { pointerId: 1 });

    /* 画布桩成 760×520，正是 `viewBox` 的尺寸，于是换算比例为 1：走多少就是多少。 */
    expect(dragging.x).toBeCloseTo(before.x + 60, 6);
    expect(dragging.y).toBeCloseTo(before.y + 40, 6);
    expect(panOf(svg)).toEqual(dragging);
  });

  /**
   * **指针被系统收走**（切窗口、来电、触控板手势被接管）时，握持要放掉。
   * 不放掉的后果是下一次移动鼠标——**没有按下**——图还在跟着走。
   */
  it('指针被取消之后，再移动不会继续平移', () => {
    const { svg } = setup();

    fireEvent.pointerDown(svg, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(svg, { clientX: 160, clientY: 140, pointerId: 1 });
    const stopped = panOf(svg);
    fireEvent.pointerCancel(svg, { pointerId: 1 });
    fireEvent.pointerMove(svg, { clientX: 300, clientY: 300, pointerId: 1 });

    /* 先确认前面那一下真的动过，否则"没继续动"可以靠"从来没动过"蒙混过关。 */
    expect(stopped.x).toBeCloseTo(60, 6);
    expect(panOf(svg)).toEqual(stopped);
  });

  it('重置把缩放与平移一起收回原位', () => {
    const { svg, container } = setup();
    const before = transformOf(svg);
    fireEvent.wheel(svg, { deltaY: -100, clientX: 380, clientY: 260 });
    fireEvent.pointerDown(svg, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(svg, { clientX: 200, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(svg, { pointerId: 1 });

    /* 缩放与平移都真的离开了原位——两样都要动过，重置才说得上"一起收回"。 */
    expect(scaleOf(svg)).not.toBeCloseTo(1, 6);
    expect(panOf(svg).x).not.toBeCloseTo(0, 6);

    const reset = [...container.querySelectorAll('button')].at(-1);
    fireEvent.click(reset as Element);

    expect(transformOf(svg)).toBe(before);
  });
});
