import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useEffect } from 'react';
import { TaskSessionProvider } from '@/features/conversation/ui/tasks/TaskSession.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { useTaskRequest } from '@/features/conversation/ui/tasks/task-session-context.js';
import { useTaskResource } from '@/features/conversation/ui/tasks/use-task-resource.js';
import { HistoryResendStatus } from '@/features/conversation/ui/transcript/HistoryEditor.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
afterEach(cleanup);

it('R35 真实提供器切换后旧请求失效、新请求完成，effect 有界', async () => {
  const releases = new Map<string, (value: unknown) => void>();
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'task.history.read') {
      return new Promise((resolve) => releases.set(String(params?.sessionId), resolve));
    }
    return {};
  });
  const bridge = { call, subscribe: () => () => undefined } as unknown as HostBridge;
  let request: ReturnType<typeof useTaskRequest>;
  let resource: ReturnType<typeof useTaskResource<{ owner: string }>>;
  let renders = 0;
  let effects = 0;
  function Probe() {
    request = useTaskRequest();
    resource = useTaskResource<{ owner: string }>(
      'task.history.read',
      request.session ? { ...request.session.ref } : undefined,
    );
    renders++;
    useEffect(() => {
      effects++;
    });
    return <HistoryResendStatus />;
  }
  const surface = (sessionId: string) => (
    <TaskRuntimeProvider
      bridge={bridge}
      workspaceId="w"
      workspaces={[]}
      refresh={async () => {}}
      open={() => {}}
      create={async () => {}}
      select={async () => {}}
      prefill={() => {}}
      configureModel={() => {}}
      modelReady
    >
      <TaskSessionProvider
        ref={{ workspaceId: 'w', sessionId }}
        rows={[]}
        sessions={[]}
        modelProfileId={null}
        sandboxMode="read-only"
        phase="idle"
        replace={() => {}}
      >
        <Probe />
      </TaskSessionProvider>
    </TaskRuntimeProvider>
  );
  const view = render(surface('a'));
  const old = request!;
  await waitFor(() => expect(releases.has('a')).toBe(true));
  view.rerender(surface('b'));
  await waitFor(() => expect(releases.has('b')).toBe(true));
  expect(request!.session?.ref.sessionId).toBe('b');
  expect(old.active()).toBe(false);
  await act(async () => {
    releases.get('a')!({ owner: 'a' });
    releases.get('b')!({ owner: 'b' });
  });
  await waitFor(() => expect(resource!.value?.owner).toBe('b'));
  expect(resource!.busy).toBe(false);
  expect(request!.active()).toBe(true);
  expect(renders).toBeLessThan(30);
  expect(effects).toBeLessThan(30);
  console.info('R35_SCOPE', JSON.stringify({ renders, effects, calls: call.mock.calls.length }));
});
