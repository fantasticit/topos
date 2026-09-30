import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('知识库插件入口', () => {
  it('注册工具、提示词、控制方法、界面与命令', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', 'wiki_init'],
      ['tool', 'wiki_ingest'],
      ['tool', 'wiki_organize'],
      ['tool', 'wiki_status'],
      ['prompt', 'wiki'],
      ['control', 'wiki.snapshot'],
      ['control', 'wiki.delete'],
      ['control', 'wiki.image'],
      ['control', 'wiki.rename'],
      ['surface', 'wiki'],
      ['app-action', 'wiki'],
    ]);
  });
});
