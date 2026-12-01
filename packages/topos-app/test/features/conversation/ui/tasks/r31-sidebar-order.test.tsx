import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { initialState, reduceApp, type AppState } from '@/app/composition/app-state.js';
import { ShellContributionsProvider } from '@/app/shell/shell-contributions.js';
import { TaskSessionProvider } from '@/features/conversation/ui/tasks/TaskSession.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { TaskSidebar } from '@/features/conversation/ui/tasks/TaskSidebar.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
afterEach(cleanup);
it('查看任务保留真实侧栏、活动快照与展开状态，新消息才前移', async () => {
  const sessions = ['a', 'b'].map((sessionId, i) => ({
    workspaceId: 'w',
    sessionId,
    phase: 'idle' as const,
    pendingRequests: [],
    createdAt: 100 + i,
    preview: sessionId,
  }));
  let activity = [300, 200];
  let holdSnapshot = false;
  const listeners = new Set<(event: unknown) => void>();
  const call = vi.fn(async (method: string) => {
    if (method === 'task.attention.snapshot' && holdSnapshot) {
      return new Promise(() => {});
    }
    if (method === 'task.attention.snapshot') {
      return {
        items: sessions.map((s, i) => ({ ref: s, activityAt: activity[i], tagIds: [] })),
        incompleteWorkspaceIds: [],
      };
    }
    if (method === 'task.view-preferences.get') {
      return {
        revision: 0,
        value: {
          style: 'list',
          sortBy: 'activity',
          groupBy: 'workspace',
          fields: ['time'],
          filters: { tagIds: [] },
        },
      };
    }
    return {};
  });
  const bridge = {
    call,
    subscribe: (cb: (event: unknown) => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  } as unknown as HostBridge;
  const mounted = vi.fn();
  function Surface() {
    useEffect(() => {
      mounted();
    }, []);
    const [state, setState] = useState<AppState>(() => ({
      ...initialState(),
      workspaceId: 'w',
      sessions,
    }));
    return (
      <AppSidebar
        state={state}
        workspaces={[{ id: 'w', name: '测试工作区' }]}
        onArchiveSession={() => {}}
        dispatch={(action) => setState((s) => reduceApp(s, action))}
      />
    );
  }
  function Fixture() {
    const [selected, setSelected] = useState('a');
    return (
      <TaskRuntimeProvider
        bridge={bridge}
        workspaceId="w"
        workspaces={[]}
        open={(_w, id) => setSelected(id)}
        refresh={async () => {}}
        create={async () => {}}
        select={async () => {}}
        prefill={() => {}}
        configureModel={() => {}}
        modelReady
      >
        <button data-switch onClick={() => setSelected((s) => (s === 'a' ? 'b' : 'a'))} />
        <TaskSessionProvider
          ref={{ workspaceId: 'w', sessionId: selected }}
          rows={[]}
          sessions={sessions}
          modelProfileId={null}
          sandboxMode="read-only"
          phase="idle"
          replace={() => {}}
        >
          <ShellContributionsProvider value={{ taskContent: <TaskSidebar /> }}>
            <Surface />
          </ShellContributionsProvider>
        </TaskSessionProvider>
      </TaskRuntimeProvider>
    );
  }
  const view = render(<Fixture />);
  const order = () =>
    [...view.container.querySelectorAll<HTMLElement>('[data-session]')].map(
      (node) => node.dataset.session,
    );
  await waitFor(() => expect(order()).toEqual(['a', 'b']));
  const row = view.container.querySelector('[data-session="a"]');
  const loads = call.mock.calls.filter(([m]) => m === 'task.attention.snapshot').length;
  holdSnapshot = true;
  for (let i = 0; i < 3; i++) {
    fireEvent.click(view.container.querySelector('[data-switch]')!);
    await waitFor(() => expect(order()).toEqual(['a', 'b']));
    expect(view.container.querySelector('[data-session="a"]')).toBe(row);
  }
  expect(mounted).toHaveBeenCalledTimes(1);
  expect(call.mock.calls.filter(([m]) => m === 'task.attention.snapshot')).toHaveLength(loads);
  holdSnapshot = false;
  activity = [300, 400];
  listeners.forEach((listener) => listener({ type: 'catalog' }));
  await waitFor(() => expect(order()).toEqual(['b', 'a']));
});
