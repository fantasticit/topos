/**
 * P1-c（S13）：模型优先绑定的会话（绑定带 `engineModel`）不显示顶部身份行；
 * 召唤 / 同伴绑定的固定执行会话照旧显示。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { IdentityBand } from '@/surface/entries/identity.js';

afterEach(cleanup);

function fixture(binding: Record<string, unknown>) {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'external-agent.binding') {
      return binding;
    }
    return { profiles: [{ id: 'runtime-a', name: '示例运行时' }], checks: [] };
  });
  const call = vi.fn(async (method: string): Promise<unknown> => {
    if (method === 'conversation.current') {
      return { sessionId: 's1', pulse: 1, phase: 'idle' };
    }
    if (method === 'workspace.current') {
      return { workspace: { id: 'w' } };
    }
    return {};
  });
  const client = { callControl, call, subscribe: () => () => {}, report: vi.fn(async () => {}) };
  const view = render(
    <IdentityBand client={client as never} root={document.createElement('div')} />,
  );
  return { view, callControl };
}

const fixed = { sessionId: 's1', agent: 'runtime-a', project: '/work' };

it('固定执行的会话照旧显示身份行', async () => {
  const { view } = fixture(fixed);
  await waitFor(() =>
    expect(view.container.querySelector('[data-external-identity]')).not.toBeNull(),
  );
});

it('模型优先绑定的会话不显示身份行', async () => {
  const { view, callControl } = fixture({
    ...fixed,
    engineModel: { engineId: 'engine-a', model: 'model-1', permission: 'ask-outside' },
  });
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('external-agent.binding', expect.anything()),
  );
  // 等绑定读回来后的那一轮渲染。
  await waitFor(() => expect(callControl.mock.calls.length).toBeGreaterThan(1));
  expect(view.container.querySelector('[data-external-identity]')).toBeNull();
});
