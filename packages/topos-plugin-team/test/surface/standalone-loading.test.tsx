// @vitest-environment jsdom
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { mountTeamSurface } from '@/surface/standalone.js';

afterEach(cleanup);

it('首次智能体目录返回前不宣告页面挂载完成', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  const callControl = vi.fn(async (_method: string) => pending);
  const client = {
    call: vi.fn(async (method: string) =>
      method === 'workspace.list' ? { currentWorkspaceId: 'ws-1', workspaces: [] } : {},
    ),
    callControl,
    subscribe: vi.fn(() => () => undefined),
    report: vi.fn(async () => undefined),
    onInstances: vi.fn(() => () => undefined),
    close: vi.fn(),
  } satisfies PluginSurfaceClient;
  const element = document.createElement('div');
  let mounted = false;
  const mounting = mountTeamSurface(element, client).then((dispose) => {
    mounted = true;
    return dispose;
  });

  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('team.agents.list', { workspaceId: 'ws-1' }),
  );
  expect(mounted).toBe(false);
  finish({ profiles: [] });
  const dispose = await mounting;
  expect(mounted).toBe(true);
  await act(async () => undefined);
  expect(callControl.mock.calls.filter(([method]) => method === 'team.agents.list')).toHaveLength(
    1,
  );
  dispose();
});
