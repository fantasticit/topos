import {
  PLUGIN_MODEL_BINDINGS_CONFIG_KEY,
  type PluginRegistrar,
  type RegistrationHandle,
} from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';
import { WIKI_IMAGE_UNDERSTANDING_SLOT } from '@topos/plugin-wiki/image-understanding-slot';
import { IMAGE_UNDERSTANDING_TOOL_NAME } from '@/types.js';

describe('统一插件入口', () => {
  it('只注册清单声明的图像理解工具贡献', async () => {
    const register = vi.fn<PluginRegistrar['register']>(
      () =>
        ({
          plugin: { id: 'fixture', version: '1.0.0', generation: 1 },
          scope: { kind: 'process', id: 'fixture', epoch: 0 },
          contributionKind: 'tool',
          contributionId: IMAGE_UNDERSTANDING_TOOL_NAME,
          revoke: vi.fn(),
        }) satisfies RegistrationHandle,
    );

    await plugin.activate({ register } as unknown as PluginRegistrar);

    expect(register).toHaveBeenCalledTimes(2);
    expect(register.mock.calls[0]?.slice(0, 2)).toEqual(['tool', IMAGE_UNDERSTANDING_TOOL_NAME]);
    expect(register.mock.calls[0]?.[2]).toEqual({
      toolExtension: expect.any(Function),
    });
    expect(register.mock.calls[1]?.slice(0, 2)).toEqual([
      'consumed-slot',
      WIKI_IMAGE_UNDERSTANDING_SLOT,
    ]);
    expect(register.mock.calls[1]?.[2]).toEqual({ isAvailable: expect.any(Function) });
    const provider = register.mock.calls[1]?.[2] as {
      isAvailable: (config: unknown) => boolean;
    };
    expect(provider.isAvailable({})).toBe(false);
    expect(
      provider.isAvailable({
        extensions: {
          [PLUGIN_MODEL_BINDINGS_CONFIG_KEY]: { resolve: () => ({ profile: {}, apiKey: '' }) },
        },
      }),
    ).toBe(true);
  });
});
