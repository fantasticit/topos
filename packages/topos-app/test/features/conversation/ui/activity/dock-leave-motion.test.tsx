/**
 * 活动行离开的那一段（design §23.9 S-APP-08d）：内容淡出、高度收起，下方行上移补位。
 * 判据落在 DOM 的状态属性上：离开的行按原位留到动画走完（不再算面板的一行、不可交互），
 * 减少动态效果下即时移除。
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { DOCK_LEAVE_MS } from '@/features/conversation/ui/activity/dock-presence.js';

import { activityRows } from '../../../../fixtures/plugin-activity.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const before = activityRows([
  { key: 'a', status: 'running' },
  { key: 'b', status: 'running' },
  { key: 'c', status: 'running' },
]);
const after = activityRows([
  { key: 'a', status: 'running' },
  { key: 'b', status: 'done' },
  { key: 'c', status: 'running' },
]);

function stubReducedMotion(reduce: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: reduce && query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  );
}

describe('活动行离开', () => {
  it('终态行按原位留到收起走完，期间不算面板的一行；走完即撤', () => {
    vi.useFakeTimers();
    stubReducedMotion(false);
    const { container, rerender } = render(<ActiveDock rows={before} embedded />);

    rerender(<ActiveDock rows={after} embedded />);

    const list = [...container.querySelectorAll('[data-active-dock-list] > li')];
    expect(list.map((node) => node.hasAttribute('data-dock-leaving'))).toEqual([
      false,
      true,
      false,
    ]);
    expect(container.querySelectorAll('[data-dock-row]')).toHaveLength(2);
    expect(container.querySelector('[data-dock-leaving]')?.getAttribute('aria-hidden')).toBe(
      'true',
    );

    act(() => {
      vi.advanceTimersByTime(DOCK_LEAVE_MS);
    });
    expect(container.querySelector('[data-dock-leaving]')).toBeNull();
  });

  it('减少动态效果下即时移除，不留残影', () => {
    stubReducedMotion(true);
    const { container, rerender } = render(<ActiveDock rows={before} embedded />);

    rerender(<ActiveDock rows={after} embedded />);

    expect(container.querySelector('[data-dock-leaving]')).toBeNull();
    expect(container.querySelectorAll('[data-active-dock-list] > li')).toHaveLength(2);
  });
});
