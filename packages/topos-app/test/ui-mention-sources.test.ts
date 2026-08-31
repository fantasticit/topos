import { describe, expect, it, vi } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';
import { queryMentionSources } from '@/ui-mention-sources.js';

describe('@ 文件引用来源', () => {
  it('文件提供方按归属查询，卸载后不再返回候选', async () => {
    const registry = createUiExtensionRegistry();
    const query = vi.fn(async () => [{ id: 'a', label: '条目' }]);
    registry.register('fixture', 'mention.source', {
      id: 'fixture:source',
      key: 'file',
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
    ).toEqual([{ id: 'a', label: '条目', kind: 'file', owner: 'fixture' }]);
    expect(query).toHaveBeenCalledWith(
      { query: 'a', workspaceId: 'w1', sessionId: 's1' },
      { owner: 'fixture', services: { control } },
    );
    registry.disposeOwner('fixture');
    expect(await queryMentionSources(registry.list('mention.source'), { query: '' })).toEqual([]);
  });

  it('仅查询文件，技能、专家和其他引用类型均不进入 @ 候选', async () => {
    const registry = createUiExtensionRegistry();
    const queries = new Map<string, ReturnType<typeof vi.fn>>();
    for (const key of ['file', 'skill', 'expert', 'custom-resource']) {
      const query = vi.fn(async () => [{ id: key, label: key }]);
      queries.set(key, query);
      registry.register(`fixture-${key}`, 'mention.source', {
        id: `fixture-${key}:source`,
        key,
        label: key,
        mount: () => undefined,
        query,
      });
    }
    expect(await queryMentionSources(registry.list('mention.source'), { query: '' })).toEqual([
      { id: 'file', label: 'file', kind: 'file', owner: 'fixture-file' },
    ]);
    expect(queries.get('file')).toHaveBeenCalledOnce();
    for (const key of ['skill', 'expert', 'custom-resource']) {
      expect(queries.get(key)).not.toHaveBeenCalled();
      expect(registry.keyed('mention.source', key)).toBeDefined();
    }
  });

  it('文件目录失败时返回空列表，不用技能等非文件内容补位', async () => {
    const registry = createUiExtensionRegistry();
    registry.register('fixture', 'mention.source', {
      id: 'fixture:files',
      key: 'file',
      label: '文件',
      mount: () => undefined,
      query: async () => {
        throw new Error('offline');
      },
    });
    expect(await queryMentionSources(registry.list('mention.source'), { query: '' })).toEqual([]);
  });
});
