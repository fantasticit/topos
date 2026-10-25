import { act, cleanup, render, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, expect, it } from 'vitest';

import { useHistoryRuns } from '@/app/composition/use-history-durations.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

import { createFakeHost } from '../../fake-host.js';

afterEach(cleanup);

function Observer(props: {
  bridge: ReturnType<typeof createFakeHost> | undefined;
  sessionId: string | null;
  phase?: 'running' | 'idle';
}) {
  const values = useHistoryRuns(props.bridge, props.sessionId, 'w', props.phase);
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

function TranscriptObserver(props: {
  bridge: ReturnType<typeof createFakeHost>;
  phase: 'running' | 'idle';
}) {
  const runs = useHistoryRuns(props.bridge, 's1', 'w', props.phase);
  return (
    <TranscriptPane
      session={{ sessionId: 's1', workspaceId: 'w', phase: props.phase, pendingRequests: [] }}
      transcript={{
        lastSeq: 3,
        seen: new Set<string>(),
        rows: [
          { id: 'think', seq: 1, kind: 'think', frozen: true, text: '处理过程' },
          {
            id: 'tool',
            seq: 2,
            kind: 'tool',
            callId: 'call',
            name: 'Render',
            frozen: true,
            status: 'completed',
          },
          { id: 'answer', seq: 3, kind: 'text', frozen: true, text: '最终答复' },
        ],
      }}
      historicalDurations={runs.map((run) => run.durationMs)}
      historicalStatuses={runs.map((run) => run.status)}
    />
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

it('运行结束后补回最后一轮结算，读取期间保留既有轮次', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  let resolveFinished: ((value: unknown) => void) | undefined;
  let replayReads = 0;
  const priorRun = {
    runId: 'r1',
    turns: 1,
    entries: [{ kind: 'assistant', seq: 1, text: '已有答复', toolCalls: [] }],
    durationMs: 3_000,
  };
  const lastRun = {
    runId: 'r2',
    turns: 1,
    entries: [{ kind: 'assistant', seq: 2, text: '最终答复', toolCalls: [] }],
    durationMs: 248_325,
  };
  bridge.call = async (method, params) => {
    if (method !== 'session.replay') {
      return call(method, params);
    }
    replayReads += 1;
    if (replayReads === 1) {
      return { replay: { events: 1, runs: [priorRun] } };
    }
    return new Promise((resolve) => {
      resolveFinished = resolve;
    });
  };

  const view = render(<Observer bridge={bridge} sessionId="s1" phase="running" />);
  await waitFor(() => {
    expect(document.querySelector('[data-history-durations]')?.textContent).toBe('r1:3000:unknown');
  });

  view.rerender(<Observer bridge={bridge} sessionId="s1" phase="idle" />);
  await waitFor(() => expect(resolveFinished).toBeTypeOf('function'));
  expect(document.querySelector('[data-history-durations]')?.textContent).toBe('r1:3000:unknown');
  resolveFinished?.({ replay: { events: 2, runs: [priorRun, lastRun] } });
  await waitFor(() => {
    expect(document.querySelector('[data-history-durations]')?.textContent).toBe(
      'r1:3000:unknown,r2:248325:unknown',
    );
  });
});

it('成功结算回填后，最后一轮过程收起而最终答复保留', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  let settled = false;
  bridge.call = async (method, params) => {
    if (method !== 'session.replay') {
      return call(method, params);
    }
    return {
      replay: {
        events: settled ? 2 : 1,
        runs: settled
          ? [
              {
                runId: 'r1',
                status: 'ok',
                turns: 1,
                entries: [{ kind: 'assistant', seq: 3, text: '最终答复', toolCalls: [] }],
                durationMs: 248_325,
              },
            ]
          : [],
      },
    };
  };

  const view = render(<TranscriptObserver bridge={bridge} phase="running" />);
  expect(view.container.querySelector('[data-turn-process-summary]')).toBeNull();
  expect(view.container.querySelector('[data-row="tool"]')).not.toBeNull();

  settled = true;
  view.rerender(<TranscriptObserver bridge={bridge} phase="idle" />);
  await waitFor(() => {
    expect(view.container.querySelector('[data-turn-process-summary]')).not.toBeNull();
  });
  expect(view.container.querySelector('[data-turn-process-content]')).toBeNull();
  expect(view.container.querySelector('[data-row="text"][data-role="assistant"]')).not.toBeNull();
});

it('已中止的运行即使记录了耗时，也不把最后一轮显示为已完成', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method !== 'session.replay') {
      return call(method, params);
    }
    return {
      replay: {
        events: 1,
        runs: [
          {
            runId: 'r1',
            status: 'interrupted',
            turns: 1,
            entries: [{ kind: 'assistant', seq: 3, text: '中止前的答复', toolCalls: [] }],
            durationMs: 5_000,
          },
        ],
      },
    };
  };

  const view = render(<TranscriptObserver bridge={bridge} phase="idle" />);
  await waitFor(() => {
    expect(view.container.querySelector('[data-assistant-duration]')).not.toBeNull();
  });
  expect(view.container.querySelector('[data-turn-process-summary]')).toBeNull();
  expect(view.container.querySelector('[data-row="tool"]')).not.toBeNull();
});

it('严格模式重复执行加载副作用时，运行中的历史结算仍能到达界面', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method !== 'session.replay') {
      return call(method, params);
    }
    return {
      replay: {
        events: 1,
        runs: [
          {
            runId: 'r1',
            turns: 1,
            entries: [{ kind: 'assistant', seq: 1, text: '已有答复', toolCalls: [] }],
            durationMs: 3_000,
          },
        ],
      },
    };
  };

  render(
    <StrictMode>
      <Observer bridge={bridge} sessionId="s1" phase="running" />
    </StrictMode>,
  );
  await waitFor(() => {
    expect(document.querySelector('[data-history-durations]')?.textContent).toBe('r1:3000:unknown');
  });
});

it('切换会话后不展示上一会话的结算结果，迟到的读取也不能覆盖当前会话', async () => {
  const bridge = createFakeHost();
  const call = bridge.call.bind(bridge);
  let resolveOld: ((value: unknown) => void) | undefined;
  const run = (runId: string) => ({
    runId,
    turns: 1,
    entries: [{ kind: 'assistant', seq: 1, text: '答复', toolCalls: [] }],
    durationMs: 2_000,
  });
  bridge.call = async (method, params) => {
    if (method !== 'session.replay') {
      return call(method, params);
    }
    if ((params as { sessionId: string }).sessionId === 's1') {
      return new Promise((resolve) => {
        resolveOld = resolve;
      });
    }
    return { replay: { events: 1, runs: [run('new')] } };
  };

  const view = render(<Observer bridge={bridge} sessionId="s1" phase="idle" />);
  await waitFor(() => expect(resolveOld).toBeTypeOf('function'));
  view.rerender(<Observer bridge={bridge} sessionId="s2" phase="idle" />);
  expect(document.querySelector('[data-history-durations]')?.textContent).toBe('');
  await waitFor(() => {
    expect(document.querySelector('[data-history-durations]')?.textContent).toBe(
      'new:2000:unknown',
    );
  });
  await act(async () => {
    resolveOld?.({ replay: { events: 1, runs: [run('old')] } });
  });
  expect(document.querySelector('[data-history-durations]')?.textContent).toBe('new:2000:unknown');
});

it('端点不可用时安全降级，不把缺席写成零', async () => {
  const bridge = createFakeHost();
  bridge.call = async () => Promise.reject(new Error('老宿主没有该端点'));

  render(<Observer bridge={bridge} sessionId="s1" />);

  await waitFor(() => {
    expect(document.querySelector('[data-history-durations]')?.textContent).toBe('');
  });
});
