import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createServerJournal, wireFrameOf } from '@topos/core/protocol';
import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { windowEdits } from '@/shared/ui/window-edit-state.js';
import { createFakeHost } from '@/../test/fake-host.js';

// 只在公开调用边界旁路记账，真实 reducer、导航守卫、提供器与正文照常执行。
const trace = vi.hoisted(() => ({
  actions: [] as {
    type: string;
    requested?: string | undefined;
    before: string | null;
    after: string | null;
  }[],
  requested: [] as { type: string; sessionId?: string }[],
}));
vi.mock('@/app/composition/app-state.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/composition/app-state.js')>();
  return {
    ...actual,
    reduceApp: (
      state: Parameters<typeof actual.reduceApp>[0],
      action: Parameters<typeof actual.reduceApp>[1],
    ) => {
      const next = actual.reduceApp(state, action);
      trace.actions.push({
        type: action.type,
        requested: 'sessionId' in action ? action.sessionId : undefined,
        before: state.currentSessionId,
        after: next.currentSessionId,
      });
      return next;
    },
  };
});
vi.mock('@/app/composition/use-guarded-navigation.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/app/composition/use-guarded-navigation.js')>();
  const { useCallback } = await import('react');
  return {
    ...actual,
    useGuardedAppDispatch: (...args: Parameters<typeof actual.useGuardedAppDispatch>) => {
      const dispatch = actual.useGuardedAppDispatch(...args);
      return useCallback(
        (action: Parameters<typeof dispatch>[0]) => {
          trace.requested.push({
            type: action.type,
            ...('sessionId' in action ? { sessionId: action.sessionId } : {}),
          });
          dispatch(action);
        },
        [dispatch],
      );
    },
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  ['running', 'ready'],
  ['running', 'delayed'],
  ['running', 'disk-only'],
  ['idle', 'disk-only'],
  ['running', 'missing-status'],
] as const)('R35 从 %s 切换任务，目标收尾模式=%s', async (phase, mode) => {
  const delayed = mode === 'delayed';
  trace.actions.length = 0;
  trace.requested.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const host = createFakeHost();
  const originalCall = host.call.bind(host);
  const originalAttach = host.attach.bind(host);
  const sessions = [
    { sessionId: 'a', workspaceId: 'main', phase, preview: '原任务' },
    { sessionId: 'b', workspaceId: 'main', phase: 'idle', preview: '目标任务' },
  ];
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: '工作区' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return sessions;
    }
    return originalCall(method, params);
  };
  const attached: string[] = [];
  const completed: string[] = [];
  let releaseTarget: (() => void) | undefined;
  host.attach = (sessionId) => {
    originalAttach(sessionId);
    attached.push(sessionId);
    const finish = () => {
      host.emit({
        type: 'status',
        sessionId,
        phase: sessionId === 'a' ? phase : 'idle',
        pending: [],
      });
      completed.push(sessionId);
    };
    if (sessionId === 'b' && (mode === 'disk-only' || mode === 'missing-status')) {
      queueMicrotask(() => {
        const replay = createServerJournal({ runId: 'replay-b' });
        host.emit({
          type: 'frames',
          sessionId,
          replay: true,
          frames: [
            wireFrameOf(
              replay.event({ type: 'message.delta', channel: 'answer', text: '历史输出' }),
            ),
            wireFrameOf(replay.event({ type: 'message.end', channel: 'answer' })),
          ],
        });
        // 替身遵循宿主契约：历史交付之后才发 pending 快照。
        if (mode === 'disk-only') {
          finish();
        } else {
          completed.push(sessionId);
        }
      });
    } else if (sessionId === 'b' && delayed) {
      releaseTarget = finish;
    } else {
      queueMicrotask(finish);
    }
  };
  const freezes: string[] = [];
  const acquire = windowEdits.acquireFreeze.bind(windowEdits);
  vi.spyOn(windowEdits, 'acquireFreeze').mockImplementation(() => {
    freezes.push('acquire');
    const release = acquire();
    return () => {
      freezes.push('release');
      release();
    };
  });
  const view = render(
    <App
      bridge={host}
      initial={{
        ...initialState(),
        workspaceId: 'main',
        currentSessionId: 'a',
        route: 'transcript',
      }}
    />,
  );
  fireEvent.click(await view.findByRole('button', { name: '退出引导' }));
  await waitFor(() => expect(completed).toContain('a'));
  const journal = createServerJournal({ runId: 'r35-running' });
  const emit = async (text: string) => {
    await act(async () =>
      host.emit({
        type: 'frame',
        sessionId: 'a',
        frame: wireFrameOf(journal.event({ type: 'message.delta', channel: 'answer', text })),
      }),
    );
  };
  if (phase === 'running') {
    await act(async () =>
      host.emit({
        type: 'frame',
        sessionId: 'a',
        frame: wireFrameOf(
          journal.event({ type: 'run.started', runId: 'r35-running', sessionId: 'a' }),
        ),
      }),
    );
  }
  const snapshot = () => ({
    state: trace.actions.at(-1)?.after ?? 'a',
    titleSession: view.container
      .querySelector('[data-workbar-thread]')
      ?.getAttribute('data-session-id'),
    body: view.container.querySelector('[data-main="transcript"]')?.getAttribute('data-session-id'),
    switchPending:
      view.container
        .querySelector('[data-conversation-switch-pending]')
        ?.getAttribute('data-conversation-switch-pending') ?? null,
    locked: windowEdits.locked,
    edits: windowEdits.navigationState(),
    dialogs: view.queryAllByRole('dialog', { name: '离开编辑？' }).length,
    attached: [...attached],
    completed: [...completed],
  });
  for (let i = 0; i < 3; i++) {
    if (phase === 'running') {
      await emit(`before-${i}`);
    }
  }
  const before = snapshot();
  const start = trace.actions.length;
  await act(async () => {
    fireEvent.click(view.container.querySelector('[data-session="b"]')!);
  });
  for (let i = 0; i < 5; i++) {
    if (phase === 'running') {
      await emit(`during-${i}`);
    }
  }
  const afterClick = snapshot();
  if (releaseTarget) {
    await act(async () => releaseTarget!());
  }
  for (let i = 0; i < 3; i++) {
    if (phase === 'running') {
      await emit(`after-${i}`);
    }
  }
  const final = snapshot();
  let afterReady;
  if (mode === 'missing-status') {
    expect(final.body).toBe('a');
    expect(final.switchPending).toBe('true');
    await act(async () =>
      host.emit({ type: 'status', sessionId: 'b', phase: 'idle', pending: [] }),
    );
    afterReady = snapshot();
    expect(afterReady.body).toBe('b');
  }
  console.info(
    'R35_RUNNING',
    JSON.stringify({
      mode,
      before,
      afterClick,
      final,
      afterReady,
      requested: trace.requested,
      reduced: trace.actions.slice(start),
      freezes,
    }),
  );
  expect(trace.requested).toContainEqual({ type: 'select-session', sessionId: 'b' });
  expect(
    trace.actions.slice(start).some((a) => a.type === 'select-session' && a.after === 'b'),
  ).toBe(true);
  expect(final.state).toBe('b');
  expect(final.locked).toBe(false);
  expect(final.dialogs).toBe(0);
  expect(final.attached).toContain('b');
  expect(final.completed).toContain('b');
  const visible = afterReady ?? final;
  expect(visible.body).toBe('b');
  expect(visible.titleSession).toBe('b');
  expect(visible.switchPending).not.toBe('true');
});
