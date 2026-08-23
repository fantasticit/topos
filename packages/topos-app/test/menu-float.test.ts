/**
 * **浮层往哪一侧开、还剩多少高度。**
 *
 * 这一份守的是那半个能在 jsdom 里守住的事实：**问的是最近那个滚动祖先，不是视口**。
 * 本仓的正文区是一个 852px 高的滚动容器，而绝对定位的面板会被它裁掉——只按视口算的
 * 话，一个"落在视口内"的面板照样可以有一半在滚动容器外面，而没有任何一处会报错。
 *
 * ## 这一份**测不到**这次真正的缺陷
 *
 * jsdom 里 CSS Module 不生效、布局引擎不存在，`getBoundingClientRect()` 恒为全零。
 * 面板被压成 22px 细条、面板飞到侧栏上那两件事，在这里长得和修好之后一模一样。
 * 判据落在真浏览器量到的几何上（见本轮报告里的量测数字），这一份只钉住选侧的算术。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { menuFloatOf } from '@/menu-float.js';

afterEach(() => {
  document.body.innerHTML = '';
});

/** 造一个"滚动容器里装着一个触发器"的场景，两者的矩形都由调用方说了算。 */
function scene(input: {
  pane: { top: number; bottom: number };
  trigger: { top: number; bottom: number };
  offsetLeft?: number;
}): HTMLElement {
  const pane = document.createElement('div');
  pane.style.overflowY = 'auto';
  pane.getBoundingClientRect = () =>
    ({ top: input.pane.top, bottom: input.pane.bottom }) as DOMRect;
  const trigger = document.createElement('span');
  trigger.getBoundingClientRect = () =>
    ({ top: input.trigger.top, bottom: input.trigger.bottom }) as DOMRect;
  Object.defineProperty(trigger, 'offsetLeft', { value: input.offsetLeft ?? 0 });
  pane.append(trigger);
  document.body.append(pane);
  return trigger;
}

describe('menuFloatOf', () => {
  it('下方空间更大时往下开，剩余高度按下方算', () => {
    const trigger = scene({ pane: { top: 48, bottom: 700 }, trigger: { top: 100, bottom: 132 } });
    const float = menuFloatOf(trigger);
    expect(float.side).toBe('below');
    // 700 - 132 - 8(间距) - 8(边缘余量)
    expect(float.maxHeight).toBe(552);
  });

  it('上方空间更大时往上开，剩余高度按上方算', () => {
    const trigger = scene({ pane: { top: 48, bottom: 700 }, trigger: { top: 600, bottom: 632 } });
    const float = menuFloatOf(trigger);
    expect(float.side).toBe('above');
    // 600 - 48 - 8 - 8
    expect(float.maxHeight).toBe(536);
  });

  /**
   * **这一条是整份用例的重点。**
   *
   * 触发器在视口中段：以视口为准的话下方还剩 420px，往下开；以真正的裁剪框
   * （滚动容器 48..380）为准则下方只剩 32px，必须往上开。选错的后果是面板整个落在
   * 容器外面——它在屏幕上根本不存在，而 `getBoundingClientRect()` 仍然读得出一组
   * 漂亮的数字。
   */
  it('按最近的滚动祖先算，不按视口算', () => {
    const trigger = scene({ pane: { top: 48, bottom: 380 }, trigger: { top: 300, bottom: 332 } });
    const float = menuFloatOf(trigger);
    expect(float.side).toBe('above');
    expect(float.maxHeight).toBe(236);
  });

  it('一个滚动祖先都没有时退回视口', () => {
    const trigger = document.createElement('span');
    trigger.getBoundingClientRect = () => ({ top: 10, bottom: 42 }) as DOMRect;
    Object.defineProperty(trigger, 'offsetLeft', { value: 0 });
    document.body.append(trigger);
    // jsdom 的 innerHeight 是 768。
    expect(menuFloatOf(trigger)).toMatchObject({ side: 'below', maxHeight: 710 });
  });

  it('两侧都挤到放不下时不返回一个负数或零', () => {
    const trigger = scene({ pane: { top: 400, bottom: 460 }, trigger: { top: 410, bottom: 442 } });
    expect(menuFloatOf(trigger).maxHeight).toBeGreaterThanOrEqual(160);
  });

  it('横向起点取触发器在定位上下文里的偏移', () => {
    const trigger = scene({
      pane: { top: 48, bottom: 700 },
      trigger: { top: 100, bottom: 132 },
      offsetLeft: 142,
    });
    expect(menuFloatOf(trigger).left).toBe(142);
  });
});
