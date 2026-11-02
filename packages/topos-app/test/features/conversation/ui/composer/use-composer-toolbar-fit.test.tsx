import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';

const instances: TrackingResizeObserver[] = [];
const originalResizeObserver = globalThis.ResizeObserver;

class TrackingResizeObserver {
  readonly targets = new Set<Element>();
  readonly disconnect = vi.fn(() => this.targets.clear());
  constructor(_callback: ResizeObserverCallback) {
    instances.push(this);
  }
  observe(element: Element) {
    this.targets.add(element);
  }
  unobserve(element: Element) {
    this.targets.delete(element);
  }
}

const pending = {
  id: 'request',
  request: {
    type: 'permission' as const,
    violation: {
      kind: 'path.outside' as const,
      path: '/x',
      workspaceRoot: '/w',
      access: 'write' as const,
    },
  },
};

function composer(isPending: boolean, addon?: React.ReactNode) {
  return (
    <AppComposer
      workspaceId="fixture"
      workspaces={[{ id: 'fixture', name: '工作区' }]}
      sandboxMode="workspace-write"
      placement="transcript"
      dispatch={() => undefined}
      {...(isPending ? { pending, busy: true } : {})}
      toolbarAddons={addon}
    />
  );
}

beforeEach(() => {
  instances.length = 0;
  globalThis.ResizeObserver = TrackingResizeObserver as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  globalThis.ResizeObserver = originalResizeObserver;
});

describe('工具栏观察目标', () => {
  it.each([false, true])('待答前后切换仍订阅新节点，初始待答=%s', (initial) => {
    const view = render(composer(initial));
    const first = view.container.querySelector('[data-toolbar-fit]');
    expect(first).not.toBeNull();
    expect(instances.at(-1)?.targets.has(first!)).toBe(true);
    view.rerender(composer(!initial));
    const second = view.container.querySelector('[data-toolbar-fit]');
    expect(second).not.toBe(first);
    expect(instances.at(-1)?.targets.has(second!)).toBe(true);
    expect(instances.at(-2)?.disconnect).toHaveBeenCalled();
    view.rerender(composer(initial));
    expect(instances.at(-1)?.targets.has(view.container.querySelector('[data-toolbar-fit]')!)).toBe(
      true,
    );
  });

  it('工具栏节点未变时不重建观察器，新增子控件进入观察', async () => {
    const view = render(composer(false));
    const first = view.container.querySelector('[data-toolbar-fit]');
    const count = instances.length;
    view.rerender(composer(false, <button data-composer-addon />));
    expect(view.container.querySelector('[data-toolbar-fit]')).toBe(first);
    expect(instances).toHaveLength(count);
    const addon = view.container.querySelector('[data-composer-addon]');
    await vi.waitFor(() => expect(instances.at(-1)?.targets.has(addon!)).toBe(true));
  });
});
