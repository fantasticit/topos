// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GoalPanel } from '@/surface/goal-panel.js';
import type { GoalState } from '@/types.js';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('真实控制入口保存目标与限制，再按返回状态暂停，不注入样本计数', async () => {
  Object.defineProperty(window, 'matchMedia', {
    value: vi.fn(() => ({
      matches: false,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
    configurable: true,
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  let state: GoalState | null = null;
  const callControl = vi.fn(async (method: string, params?: Readonly<Record<string, unknown>>) => {
    if (method === 'goal.set') {
      expect(params).toMatchObject({
        workspaceId: 'w',
        sessionId: 's',
        value: {
          objective: '完成验收',
          maxTurns: null,
          maxTokens: null,
          expectedRevision: 0,
          sandboxMode: 'read-only',
        },
      });
      state = {
        schemaVersion: 1,
        ref: { workspaceId: 'w', sessionId: 's' },
        revision: 1,
        generation: 1,
        objective: '完成验收',
        status: 'active',
        maxTurns: null,
        maxTokens: null,
        turns: 0,
        tokens: 0,
        sandboxMode: 'read-only',
      };
    }
    if (method === 'goal.pause' && state) {
      state = { ...state, status: 'paused', revision: 2 };
    }
    return state;
  });
  render(
    <GoalPanel
      client={{ call: vi.fn(async () => undefined), callControl, report: vi.fn(async () => {}) }}
      refValue={{ workspaceId: 'w', sessionId: 's' }}
      scheme="dark"
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '设为持续目标' }));
  const input = screen.getByRole('textbox', { name: '持续目标' });
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '保存并开始' }) as HTMLButtonElement).disabled).toBe(
      true,
    ),
  );
  fireEvent.change(input, { target: { value: '完成验收' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并开始' }));
  const pause = await screen.findByRole('button', { name: '暂停' });

  fireEvent.click(pause);
  await waitFor(() =>
    expect(callControl.mock.calls.filter(([method]) => method === 'goal.pause')).toHaveLength(1),
  );
  expect(callControl.mock.calls.filter(([method]) => method === 'goal.set')).toHaveLength(1);
  expect(callControl.mock.calls.filter(([method]) => method === 'goal.pause')).toHaveLength(1);
});
