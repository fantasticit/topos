/**
 * 清单里的工具声明 → 模型工具表里的 `Tool`。
 *
 * **名字与描述原样进模型的工具表**：那是插件作者写给模型看的，宿主不改写、不包装。
 * 调用则一律经注入的那条路（一次一进程，见 `tool-call.ts`），工具自己不认识进程。
 */
import { describe, expect, it } from 'vitest';

import { createPluginTools } from '@/plugin/plugin-tools';
import type { ToolContext } from '@/tools/types';

const MANIFEST = {
  id: '@topos/plugin-demo',
  tools: [
    {
      name: 'demo_echo',
      description: '把话原样说回来',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    },
  ],
} as never;

describe('插件工具', () => {
  it('名字、描述、入参形状都来自清单', () => {
    const [tool] = createPluginTools({
      manifest: MANIFEST,
      call: async () => ({ ok: true, output: '' }),
    });

    expect([tool?.name, tool?.description]).toEqual(['demo_echo', '把话原样说回来']);
    expect(tool?.inputSchema).toEqual({ type: 'object', properties: { text: { type: 'string' } } });
  });

  it('调用带着工具名与入参走出去', async () => {
    const seen: Array<{ name: string; input: unknown }> = [];
    const [tool] = createPluginTools({
      manifest: MANIFEST,
      call: async (name, input) => {
        seen.push({ name, input });
        return { ok: true, output: '好' };
      },
    });

    const result = await tool!.execute({ text: '喂' }, {} as ToolContext);

    expect(seen).toEqual([{ name: 'demo_echo', input: { text: '喂' } }]);
    expect(result.output).toBe('好');
  });

  it('没有工具声明就一个都不造', () => {
    expect(
      createPluginTools({
        manifest: { id: 'x' } as never,
        call: async () => ({ ok: true, output: '' }),
      }),
    ).toEqual([]);
  });
});
