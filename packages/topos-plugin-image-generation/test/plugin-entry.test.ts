import { OWNER_BOUND_MODEL_TOOL_API, type PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';
import { IMAGE_GENERATION_MODEL_SLOT } from '@/runtime.js';
import { IMAGE_GENERATION_TOOL_NAME } from '@/types.js';

describe('图像生成插件入口', () => {
  it('注册清单声明的图像生成工具', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', IMAGE_GENERATION_TOOL_NAME],
    ]);
    expect(register.mock.calls[0]?.[2]).toMatchObject({
      api: OWNER_BOUND_MODEL_TOOL_API,
      slot: IMAGE_GENERATION_MODEL_SLOT.key,
    });
  });
});
