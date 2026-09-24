/**
 * 队列与桌宠共享输入坞，但桌宠绝对定位在输入框上沿。队列插进两者之间时，必须把自己
 * 的真实占用高度发布给桌宠；用固定行高推算会在多行、缩放或主题边框变化后再次相撞。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ComposerQueue } from '@/features/conversation/ui/queue/ComposerQueue.js';

const noop = (): void => undefined;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('队列给桌宠让出真实高度', () => {
  it('发布队列高度与外边距，并在队列撤场时清掉', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 54,
      width: 800,
      height: 54,
      toJSON: () => ({}),
    });
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      if (element.hasAttribute('data-queue-bar')) {
        return { marginBottom: '6px' } as CSSStyleDeclaration;
      }
      return computed(element, pseudo);
    });

    const view = render(
      <div data-composer-dock="bottom">
        <ComposerQueue
          items={[{ id: 'queued', text: '排队任务', at: 1 }]}
          onPromote={noop}
          onRemove={noop}
          onRecall={noop}
          onReorder={noop}
        />
      </div>,
    );
    const dock = view.container.firstElementChild as HTMLElement;

    await waitFor(() => {
      expect(dock.style.getPropertyValue('--desktop-pet-clearance')).toBe('60px');
    });

    view.rerender(
      <div data-composer-dock="bottom">
        <ComposerQueue
          items={[]}
          onPromote={noop}
          onRemove={noop}
          onRecall={noop}
          onReorder={noop}
        />
      </div>,
    );

    await waitFor(() => {
      expect(dock.style.getPropertyValue('--desktop-pet-clearance')).toBe('');
    });
  });
});
