import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';
import { WORK_INJECTED_EVENT } from '@/wire/events.js';

describe('工作项插件入口', () => {
  it('实际注册集合与 package manifest 完全一致', async () => {
    const registered: string[] = [];
    const registrar = {
      register: vi.fn((kind: string, id: string) => {
        registered.push(`${kind}:${id}`);
        return { revoke: vi.fn() };
      }),
    } as unknown as PluginRegistrar;

    await plugin.activate(registrar);

    expect(registered.sort()).toEqual([
      `event:${WORK_INJECTED_EVENT}`,
      'interceptor:work-agent-extension',
      'interceptor:work-injection',
      'prompt:work',
      'prompt:work-approval',
      'provided-slot:@topos/plugin-work.executors',
      'run:work-runtime',
      'tool:work_create',
      'tool:work_query',
      'tool:work_update',
      'tool:work_waive',
    ]);
    expect(registrar.register).toHaveBeenCalledWith('event', WORK_INJECTED_EVENT, {
      replayEntry: expect.any(Function),
    });
  });
});
