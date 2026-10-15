import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('流程插件入口', () => {
  it('注册流程工具工厂与提示词来源', async () => {
    const registered: string[] = [];
    const registrar = {
      register: vi.fn((kind: string, id: string) => {
        registered.push(`${kind}:${id}`);
        return { revoke: vi.fn() };
      }),
    } as unknown as PluginRegistrar;

    await plugin.activate(registrar);

    expect(registered.sort()).toEqual([
      'cli-command:workflow',
      'prompt:workflow',
      'run:workflow-runtime',
      'tool:workflow_list',
      'tool:workflow_load',
      'tool:workflow_start',
    ]);
  });
});
