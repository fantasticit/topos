import { afterEach, describe, expect, it, vi } from 'vitest';

import { navigateToDockTarget } from '@/features/conversation/ui/activity/dock-shell.js';
import {
  clearRevealOffsets,
  setRevealOffsets,
} from '@/features/conversation/ui/activity/reveal-offset-navigation.js';

function mount() {
  const pane = document.createElement('div');
  pane.dataset['scrollPane'] = 'true';
  Object.defineProperties(pane, {
    clientHeight: { value: 300 },
    scrollHeight: { value: 1600, configurable: true },
  });
  pane.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
  const group = document.createElement('div');
  group.dataset['dockCardTargets'] = JSON.stringify(['owner:a', 'owner:b', 'owner:c']);
  group.dataset['liveInstance'] = 'ready';
  group.getBoundingClientRect = () => ({ top: 240 - pane.scrollTop, height: 700 }) as DOMRect;
  group.scrollIntoView = vi.fn();
  pane.append(group);
  document.body.append(pane);
  return { pane, group };
}

afterEach(() => document.body.replaceChildren());

describe('组内实例定位', () => {
  it('用当前组矩形定位第二张和最后一张，前卡变高后重新计算', () => {
    const { pane, group } = mount();
    setRevealOffsets(group, [
      { key: 'owner:a', top: 0, height: 80 },
      { key: 'owner:b', top: 100, height: 120 },
      { key: 'owner:c', top: 500, height: 180 },
    ]);
    expect(navigateToDockTarget('owner:b')).toBe('card');
    expect(pane.scrollTop).toBe(150);
    expect(navigateToDockTarget('owner:c')).toBe('card');
    expect(pane.scrollTop).toBe(580);
    setRevealOffsets(group, [{ key: 'owner:c', top: 620, height: 180 }]);
    expect(navigateToDockTarget('owner:c')).toBe('card');
    expect(pane.scrollTop).toBe(700);
    expect(group.scrollIntoView).not.toHaveBeenCalled();
  });

  it('旧界面、失效位置和卸载组使用原有组级退路', () => {
    const { group } = mount();
    setRevealOffsets(group, [{ key: 'owner:b', top: 100, height: 120 }]);
    clearRevealOffsets(group);
    expect(navigateToDockTarget('owner:b')).toBe('card');
    expect(group.scrollIntoView).toHaveBeenCalledTimes(1);
    group.remove();
    expect(navigateToDockTarget('owner:b')).toBe('missing');
  });

  it('高于视口的实例顶对齐，并把末端落点限制在可滚动范围', () => {
    const { pane, group } = mount();
    setRevealOffsets(group, [{ key: 'owner:b', top: 300, height: 400 }]);
    expect(navigateToDockTarget('owner:b')).toBe('card');
    expect(pane.scrollTop).toBe(440);
    Object.defineProperty(pane, 'scrollHeight', { value: 800 });
    setRevealOffsets(group, [{ key: 'owner:c', top: 600, height: 80 }]);
    expect(navigateToDockTarget('owner:c')).toBe('card');
    expect(pane.scrollTop).toBe(500);
  });
});
