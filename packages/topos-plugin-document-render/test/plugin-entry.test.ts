import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { PluginRegistrar, RegistrationHandle } from '@topos/plugin-node-api';

import plugin from '@/plugin.js';
import { RENDER_DOCUMENT_TOOL_NAME } from '@/tool.js';

describe('统一插件入口', () => {
  it('注册一件工具贡献与一份运行贡献，运行贡献申请文档渲染平台资源', async () => {
    const register = vi.fn<PluginRegistrar['register']>(
      () =>
        ({
          plugin: { id: 'fixture', version: '1.0.0', generation: 1 },
          scope: { kind: 'process', id: 'fixture', epoch: 0 },
          contributionKind: 'tool',
          contributionId: RENDER_DOCUMENT_TOOL_NAME,
          revoke: vi.fn(),
        }) satisfies RegistrationHandle,
    );

    await plugin.activate({ manifest: { declares: {} }, register } as unknown as PluginRegistrar);

    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', RENDER_DOCUMENT_TOOL_NAME],
      ['run', 'document-render'],
    ]);
    expect(register.mock.calls[0]?.[2]).toEqual({ toolExtension: expect.any(Function) });
    expect((register.mock.calls[1]?.[2] as { platformNeeds?: unknown }).platformNeeds).toEqual({
      documentRender: true,
    });
  });

  it('清单声明的工具与注册的一致，且没有提示词节、不依赖别的插件', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(process.cwd(), 'package.json'), 'utf8'),
    ) as {
      readonly toposPlugin: {
        readonly capability: {
          readonly dependencies: readonly unknown[];
          readonly requires: readonly unknown[];
        };
        readonly declares: {
          readonly tools: readonly { readonly id: string }[];
          readonly runs: readonly { readonly id: string }[];
          readonly prompts: readonly unknown[];
        };
      };
    };

    expect(manifest.toposPlugin.declares.tools.map((tool) => tool.id)).toEqual([
      RENDER_DOCUMENT_TOOL_NAME,
    ]);
    expect(manifest.toposPlugin.declares.runs.map((run) => run.id)).toEqual(['document-render']);
    expect(manifest.toposPlugin.declares.prompts).toEqual([]);
    expect(manifest.toposPlugin.capability.dependencies).toEqual([]);
    expect(manifest.toposPlugin.capability.requires).toEqual([]);
  });
});
