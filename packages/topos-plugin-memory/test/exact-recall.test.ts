import { describe, expect, it } from 'vitest';

import { exactReasonsFor } from '@/exact-recall';
import type { MemoryRecord } from '@/types';

function record(options: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id: 'memory-1',
    revision: 1,
    scope: 'workspace',
    recall: 'relevant',
    text: '默认记忆正文',
    tags: [],
    source: 'user',
    createdAt: 1,
    updatedAt: 1,
    ...options,
  };
}

describe('精确召回证据', () => {
  it('拉丁文本只将连续完整词序列视为短语', () => {
    expect(exactReasonsFor(record({ text: 'cache setting' }), 'cache policy')).not.toContain(
      'phrase',
    );
    expect(exactReasonsFor(record({ text: 'cache setting' }), 'use cache setting now')).toContain(
      'phrase',
    );
    expect(exactReasonsFor(record({ text: 'cache 缓存 setting' }), 'cache setting')).not.toContain(
      'phrase',
    );
  });

  it('CJK 短语要求查询中也是连续字符，不跨空白拼接', () => {
    const target = record({ text: '发布流程' });

    expect(exactReasonsFor(target, '请按发布流程执行')).toContain('phrase');
    expect(exactReasonsFor(target, '请按 发 布 流 程 执行')).not.toContain('phrase');
  });

  it('片假名长音符属于连续日文短语', () => {
    const target = record({ text: 'データベース設定' });

    expect(exactReasonsFor(target, 'データベース設定')).toContain('phrase');
  });

  it('稳定标识需要完整标识符边界', () => {
    const target = record({ id: 'cache' });

    expect(exactReasonsFor(target, 'use cache now')).toContain('id');
    expect(exactReasonsFor(target, 'use cached value')).not.toContain('id');
    expect(exactReasonsFor(target, 'use cache-policy now')).not.toContain('id');
    expect(exactReasonsFor(record({ id: 'api' }), 'use api now')).toContain('id');
    expect(exactReasonsFor(record({ id: ' cache ' }), 'cache')).not.toContain('id');
    expect(exactReasonsFor(record({ id: ' cache ' }), ' cache ')).toContain('id');
    expect(exactReasonsFor(record({ id: 'Cache' }), 'cache')).not.toContain('id');
    expect(exactReasonsFor(record({ id: 'A' }), 'Ａ')).not.toContain('id');
    expect(exactReasonsFor(record({ id: 'cache\u00a0' }), 'cache ')).not.toContain('id');
  });

  it('多词英文与中文标签都按连续词元序列命中', () => {
    expect(
      exactReasonsFor(record({ tags: ['release process'] }), 'follow release process now'),
    ).toContain('tag');
    expect(exactReasonsFor(record({ tags: ['发布流程'] }), '请按发布流程执行')).toContain('tag');
    expect(
      exactReasonsFor(record({ tags: ['データ'] }), 'このデータの保存期間を確認する'),
    ).toContain('tag');
  });
});
