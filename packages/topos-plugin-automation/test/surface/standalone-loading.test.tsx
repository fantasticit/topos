// @vitest-environment jsdom
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { mountAutomationSurface } from '@/surface/standalone.js';

afterEach(cleanup);

it('首次任务清单返回前不宣告页面挂载完成', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  let first = true;
  const callControl = vi.fn(async (method: string) => {
    if (method === 'automation.list' && first) {
      first = false;
      return pending;
    }
    return { tasks: [], scheduler: {} };
  });
  const client = {
    call: vi.fn(async () => ({})),
    callControl,
    subscribe: vi.fn(() => () => undefined),
    report: vi.fn(async () => undefined),
    onInstances: vi.fn(() => () => undefined),
    close: vi.fn(),
  } satisfies PluginSurfaceClient;
  const element = document.createElement('div');
  let mounted = false;
  const mounting = mountAutomationSurface(element, client).then((dispose) => {
    mounted = true;
    return dispose;
  });

  await waitFor(() => expect(callControl).toHaveBeenCalledWith('automation.list', {}));
  expect(mounted).toBe(false);
  finish({ tasks: [], scheduler: {} });
  const dispose = await mounting;
  expect(mounted).toBe(true);
  await act(async () => undefined);
  expect(callControl.mock.calls.filter(([method]) => method === 'automation.list')).toHaveLength(1);
  dispose();
});
