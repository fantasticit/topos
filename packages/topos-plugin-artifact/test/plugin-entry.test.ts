import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';
import plugin from '@/plugin.js';

describe('产物插件入口', () => {
  it('显式注册工具、提示词、命令与收录拦截器', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', 'artifact_draft'],
      ['tool', 'artifact_publish'],
      ['tool', 'artifact_search'],
      ['tool', 'artifact_read'],
      ['prompt', 'artifacts'],
      ['control', 'library.search'],
      ['control', 'library.search-all'],
      ['control', 'library.explain'],
      ['control', 'library.retrieve'],
      ['control', 'library.thumbnail'],
      ['control', 'library.attach'],
      ['control', 'library.reveal'],
      ['control', 'library.delete'],
      ['cli-command', 'artifact'],
      ['cli-command', 'library'],
      ['interceptor', 'output-collector'],
    ]);
  });
});
