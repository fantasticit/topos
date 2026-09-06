import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { useHistoryRuns } from '@/app/composition/use-history-durations.js';

import { createFakeHost } from '../../fake-host.js';

afterEach(cleanup);

function Observer(props: {
  bridge: ReturnType<typeof createFakeHost> | undefined;
  sessionId: string | null;
}) {
  const values = useHistoryRuns(props.bridge, props.sessionId, 'w');
  return (
    <output data-history-durations>
      {values
        .map(
          (value) =>
            `${value.runId ?? 'unknown'}:${value.durationMs ?? 'unknown'}:${value.finishedAt ?? 'unknown'}`,
        )
        .join(',')}
    </output>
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
            {
              runId: 'empty-failure',
              turns: 0,
              entries: [{ kind: 'user', seq: 1, text: '失败请求', attachments: 0 }],
              durationMs: 999,
            },
            {
              runId: 'muted-only',
              turns: 0,
              entries: [
                {
                  kind: 'notice',
                  seq: 2,
                  level: 'info',
                  message: '用量已补齐',
                  code: 'MODEL_USAGE_FILLED',
                },
              ],
              durationMs: 888,
            },
            {
              runId: 'r1',
              turns: 1,
              entries: [{ kind: 'assistant', seq: 3, text: '回答', toolCalls: [] }],
              durationMs: 48_009,
              endedAt: 1_700_000_000_000,
            },
            {
              runId: 'legacy',
              turns: 1,
              entries: [{ kind: 'assistant', seq: 4, text: '旧回答', toolCalls: [] }],
            },
          ],
        },
      };
    }
    return call(method, params);
  };

  render(<Observer bridge={bridge} sessionId="s1" />);

  await waitFor(() => {
    expect(document.querySelector('[data-history-durations]')?.textContent).toBe(
      'r1:48009:1700000000000,legacy:unknown:unknown',
    );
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
