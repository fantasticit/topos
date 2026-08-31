import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { extensionReplayPayloadOf } from '@topos/core/extension';
import { describe, expect, it } from 'vitest';
import { MEMORY_BUILTIN_PLUGIN } from '@/node/builtin-plugin';
import { MEMORY_CONTEXT_EVENT, memoryContextEvent } from '@/events';

describe('记忆纵向定义', () => {
  it('明确激活后安装双模型槽、控制面和重放最小化，dispose一并摘除', async () => {
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, MEMORY_BUILTIN_PLUGIN, {
      provenance: 'builtin',
    });
    expect(registry.capabilities[0]?.contribution.models).toHaveLength(2);
    expect(registry.capabilities[0]?.contribution.pinned).toBeDefined();
    expect(
      registry.controlMethods.some(
        (item) => item.method === '@topos/plugin-memory.proposal-settings',
      ),
    ).toBe(true);
    const event = memoryContextEvent({
      text: '正文',
      query: '',
      runId: 'r',
      turnId: 't',
      records: [],
      budget: { limitTokens: 10, usedTokens: 1, truncated: false },
      fallback: [],
    });
    expect(extensionReplayPayloadOf(event)).toBeDefined();
    registry.dispose();
    expect(registry.controlMethods).toEqual([]);
    expect(extensionReplayPayloadOf({ ...event, extType: MEMORY_CONTEXT_EVENT })).toBeUndefined();
  });
});
