import { describe, expect, it, vi } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { queryMentionSources } from '@/ui-mention-sources.js';

describe('通用引用来源', () => {
  it('任意插件可贡献候选，一个来源失败不遮挡其他来源', async () => {
    const registry = createUiExtensionRegistry();
    const query = vi.fn(async () => [{ id: 'a', label: '条目' }]);
    registry.register('fixture', 'mention.source', {
      id: 'fixture:source',
      key: 'resource',
      label: '资源',
      mount: () => undefined,
      query,
    });
    registry.register('broken', 'mention.source', {
      id: 'broken:source',
      key: 'broken',
      label: '资源',
      mount: () => undefined,
      query: async () => {
        throw new Error('failed');
      },
    });
    const control = { call: vi.fn() };
    expect(
      await queryMentionSources(
        registry.list('mention.source'),
        { query: 'a', workspaceId: 'w1', sessionId: 's1' },
        () => ({ control }),
      ),
    ).toEqual([{ id: 'a', label: '条目', kind: 'resource', owner: 'fixture' }]);
    expect(query).toHaveBeenCalledWith(
      { query: 'a', workspaceId: 'w1', sessionId: 's1' },
      { owner: 'fixture', services: { control } },
    );
    registry.disposeOwner('fixture');
    expect(await queryMentionSources(registry.list('mention.source'), { query: '' })).toEqual([]);
  });
});
