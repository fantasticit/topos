import {
  OWNER_BOUND_MODEL_TOOL_API,
  PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY,
  type PluginRegistrar,
  type RegistrationHandle,
} from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';
import { IMAGE_UNDERSTANDING_MODEL_SLOT } from '@/runtime.js';
import { IMAGE_UNDERSTANDING_TOOL_NAME } from '@/types.js';

const FIXTURE_SLOT = '@fixture/optional-image-understanding';

function fixtureRegistrar(
  register: PluginRegistrar['register'],
  consumedSlots: readonly unknown[] = [{ id: FIXTURE_SLOT }],
): PluginRegistrar {
  return {
    manifest: {
      declares: { consumedSlots },
    },
    register,
  } as unknown as PluginRegistrar;
}

describe('统一插件入口', () => {
  it('注册图像理解工具及清单声明的可选槽贡献', async () => {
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

    await plugin.activate(fixtureRegistrar(register));

    expect(register).toHaveBeenCalledTimes(2);
    expect(register.mock.calls[0]?.slice(0, 2)).toEqual(['tool', IMAGE_UNDERSTANDING_TOOL_NAME]);
    // 工具按 owner-bound 形态登记：绑定只由平台交给声明该槽的 owner，不经共享口袋。
    expect(register.mock.calls[0]?.[2]).toEqual({
      api: OWNER_BOUND_MODEL_TOOL_API,
      slot: IMAGE_UNDERSTANDING_MODEL_SLOT.key,
      create: expect.any(Function),
    });
    expect(register.mock.calls[1]?.slice(0, 2)).toEqual(['consumed-slot', FIXTURE_SLOT]);
    expect(register.mock.calls[1]?.[2]).toEqual({ isAvailable: expect.any(Function) });
    const provider = register.mock.calls[1]?.[2] as {
      isAvailable: (config: unknown) => boolean;
    };
    const isBound = vi.fn((key: string) => key === IMAGE_UNDERSTANDING_MODEL_SLOT.key);
    expect(provider.isAvailable({})).toBe(false);
    expect(
      provider.isAvailable({
        extensions: { [PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY]: { isBound } },
      }),
    ).toBe(true);
    expect(isBound).toHaveBeenCalledWith(IMAGE_UNDERSTANDING_MODEL_SLOT.key);
    expect(
      provider.isAvailable({
        extensions: { [PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY]: { isBound: () => false } },
      }),
    ).toBe(false);
    // 旧键上的明文解析面不再被当成「已绑定」的证据。
    expect(
      provider.isAvailable({
        extensions: {
          'topos.platform.model-bindings': { resolve: () => ({ profile: {}, apiKey: '' }) },
        },
      }),
    ).toBe(false);
  });

  it.each([
    ['没有声明', []],
    ['声明多个', [{ id: FIXTURE_SLOT }, { id: FIXTURE_SLOT }]],
    ['声明为 null', [null]],
    ['声明为数组', [[{ id: FIXTURE_SLOT }]]],
    ['声明为字符串', [FIXTURE_SLOT]],
    ['声明缺少 id', [{}]],
    ['声明空白 id', [{ id: '  ' }]],
  ] as const)('拒绝 consumed slot %s，且不留下部分注册', (_scenario, consumedSlots) => {
    const register = vi.fn<PluginRegistrar['register']>();

    expect(() => plugin.activate(fixtureRegistrar(register, consumedSlots))).toThrow(TypeError);

    expect(register).not.toHaveBeenCalled();
  });
});
