// @vitest-environment jsdom
import { act, cleanup, waitFor } from '@testing-library/react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { afterEach, expect, it, vi } from 'vitest';

import { mountTrajectorySurface } from '@/surface/standalone.js';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  delete document.documentElement.dataset['scheme'];
});

it('嵌入式轨迹不重画宿主文档，也不关闭宿主持有的连接', async () => {
  const client = {
    call: vi.fn(async (method: string) => {
      if (method === 'conversation.current') {
        return { sessionId: 's1', title: '会话', pulse: 1 };
      }
      if (method === 'conversation.replay') {
        return { replay: { events: 0, runs: [] } };
      }
      if (method === 'appearance.tokens') {
        return { appearance: { scheme: 'dark' } };
      }
      throw new Error(`未预期的方法：${method}`);
    }),
    close: vi.fn(),
  } as unknown as PluginSurfaceClient;
  const element = document.createElement('div');
  document.body.append(element);
  document.documentElement.dataset['scheme'] = 'host-owned';

  let unmount: (() => void) | undefined;
  await act(async () => {
    unmount = await mountTrajectorySurface(element, client);
  });
  await waitFor(() => expect(client.call).toHaveBeenCalledWith('conversation.replay'));
  act(() => unmount?.());

  expect(document.documentElement.dataset['scheme']).toBe('host-owned');
  expect(client.close).not.toHaveBeenCalled();
});
