import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Launchpad } from '@/app/composition/Launchpad.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

it('打开首屏、切换工作区和卸载均不请求简报', () => {
  const call = vi.fn(async () => ({}));
  const bridge = { call, subscribe: () => () => undefined } as unknown as HostBridge;
  const page = (workspaceId: string) => (
    <TaskRuntimeProvider
      bridge={bridge}
      workspaceId={workspaceId}
      workspaces={[{ id: workspaceId, name: workspaceId }]}
      refresh={async () => undefined}
      open={() => undefined}
      create={async () => undefined}
      select={async () => undefined}
      prefill={() => undefined}
      configureModel={() => undefined}
      modelReady
    >
      <Launchpad userName="称呼" />
    </TaskRuntimeProvider>
  );
  const view = render(page('one'));
  view.rerender(page('two'));
  view.unmount();
  expect(call.mock.calls).toEqual([]);
});
