import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { useHistoryDurations } from '@/use-history-durations.js';

import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

function Observer(props: {
  bridge: ReturnType<typeof createFakeHost> | undefined;
  sessionId: string | null;
}) {
  const values = useHistoryDurations(props.bridge, props.sessionId, 'w');
  return (
    <output data-history-durations>{values.map((value) => value ?? 'unknown').join(',')}</output>
  );
}

it('从 session.replay 取回真实墙钟，并保留老运行的缺失位', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'session.replay') {
      bridge.calls.push(params === undefined ? { method } : { method, params });
      return {
        replay: {
          events: 4,
          runs: [
            { runId: 'r1', turns: 1, entries: [], durationMs: 48_009 },
            { runId: 'legacy', turns: 1, entries: [] },
          ],
        },
      };
    }
    return call(method, params);
  };

  render(<Observer bridge={bridge} sessionId="s1" />);

  await waitFor(() => {
    expect(document.querySelector('[data-history-durations]')?.textContent).toBe('48009,unknown');
  });
  expect(bridge.calls).toContainEqual({
    method: 'session.replay',
    params: { sessionId: 's1', workspaceId: 'w' },
  });
});

it('端点不可用时安全降级，不把缺席写成零', async () => {
  const bridge = createFakeHost();
  bridge.call = async () => Promise.reject(new Error('老宿主没有该端点'));

  render(<Observer bridge={bridge} sessionId="s1" />);

  await waitFor(() => {
    expect(document.querySelector('[data-history-durations]')?.textContent).toBe('');
  });
});
