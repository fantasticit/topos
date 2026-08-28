import { describe, expect, it } from 'vitest';

import {
  createEmbeddingVectorCache,
  memoryContextBudget,
  recallMemories,
  reciprocalRankFusion,
  type EmbeddingProvider,
} from '@/recall';
import type { MemoryRecord, MemoryRepository } from '@/types';

function record(
  id: string,
  scope: MemoryRecord['scope'],
  text: string,
  options: Partial<MemoryRecord> = {},
): MemoryRecord {
  return {
    id,
    revision: 1,
    scope,
    recall: 'relevant',
    text,
    tags: [],
    source: 'user',
    createdAt: 1,
    updatedAt: 1,
    ...options,
  };
}

function repository(records: readonly MemoryRecord[]): MemoryRepository {
  return {
    create: async () => {
      throw new Error('unused');
    },
    history: async () => [],
    list: async (scope) => records.filter((item) => item.scope === scope),
    remove: async () => false,
    update: async () => null,
  };
}

describe('记忆召回候选', () => {
  it('不同作用域的同名记录拥有不同身份，召回时不能互相吞掉', async () => {
    const result = await recallMemories({
      repository: repository([
        record('shared', 'user', '部署偏好使用中文说明'),
        record('shared', 'workspace', '部署前必须运行数据库迁移'),
      ]),
      query: '部署',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 1024,
    });

    expect(result.selected.map((item) => `${item.record.scope}:${item.record.id}`)).toEqual([
      'user:shared',
      'workspace:shared',
    ]);
  });

  it('always 不要求共同词元，relevant 仍按本轮意图做词法召回', async () => {
    const result = await recallMemories({
      repository: repository([
        record('user-always', 'user', '回答一律使用中文', { recall: 'always' }),
        record('workspace-hit', 'workspace', '部署脚本必须先执行数据库迁移'),
        record('workspace-miss', 'workspace', '每周五整理周报'),
      ]),
      query: '部署脚本怎么执行',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 1024,
    });

    expect(result.selected.map((item) => item.record.id)).toEqual(['user-always', 'workspace-hit']);
    expect(result.selected[0]?.reasons).toContain('always');
    expect(result.selected[1]?.reasons).toContain('lexical');
    expect(result.payload.text).toContain('回答一律使用中文');
    expect(result.payload.text).toContain('部署脚本必须先执行数据库迁移');
    expect(result.payload.records.map((item) => item.text)).toEqual([
      '回答一律使用中文',
      '部署脚本必须先执行数据库迁移',
    ]);
  });

  it('精确短语、稳定标识与标签都成为结构化命中理由', async () => {
    const result = await recallMemories({
      repository: repository([
        record('ADR-142', 'workspace', '部署流程使用蓝绿发布', { tags: ['release'] }),
      ]),
      query: '请按 ADR-142 的蓝绿发布处理 release',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 1024,
    });

    expect(result.selected[0]?.reasons).toEqual(
      expect.arrayContaining(['lexical', 'phrase', 'id', 'tag']),
    );
  });

  it('配置 embedding 后可召回没有共同词元的语义改写', async () => {
    const embedding: EmbeddingProvider = {
      id: 'fake-embedding',
      embed: async (texts) =>
        texts.map((text) => (text.includes('报销') || text.includes('费用申请') ? [1, 0] : [0, 1])),
    };
    const result = await recallMemories({
      repository: repository([record('expense', 'workspace', '差旅费用申请须经直属主管批准')]),
      query: '报销要找谁签字',
      runId: 'run-1',
      turnId: 'turn-1',
      embedding,
      budgetTokens: 1024,
    });

    expect(result.selected.map((item) => item.record.id)).toEqual(['expense']);
    expect(result.selected[0]?.reasons).toContain('semantic');
    expect(result.payload.fallback).toEqual([]);
  });

  it('向量缓存按内容寻址，同标识同修订的不同作用域记录不会共用错误向量', async () => {
    const embedding: EmbeddingProvider = {
      id: 'content-addressed-embedding',
      embed: async (texts) =>
        texts.map((text) =>
          text === '语义查询' || text === '应当命中的第一条内容' ? [1, 0] : [0, 1],
        ),
    };
    const result = await recallMemories({
      repository: repository([
        record('shared', 'user', '应当命中的第一条内容'),
        record('shared', 'workspace', '不应命中的第二条内容'),
      ]),
      query: '语义查询',
      runId: 'run-1',
      turnId: 'turn-1',
      embedding,
      budgetTokens: 1024,
    });

    expect(result.selected.map((item) => `${item.record.scope}:${item.record.id}`)).toEqual([
      'user:shared',
    ]);
  });

  it('向量缓存按 LRU 上限淘汰旧内容，不随长期运行无限增长', async () => {
    const embedded: string[][] = [];
    const embedding: EmbeddingProvider = {
      id: 'bounded-embedding',
      embed: async (texts) => {
        embedded.push([...texts]);
        return texts.map(() => [1]);
      },
    };
    const embeddingCache = createEmbeddingVectorCache(1);
    const base = {
      query: '查询',
      runId: 'run-1',
      turnId: 'turn-1',
      embedding,
      embeddingCache,
      budgetTokens: 1024,
    } as const;

    await recallMemories({ ...base, repository: repository([record('a', 'user', '内容甲')]) });
    await recallMemories({ ...base, repository: repository([record('b', 'user', '内容乙')]) });
    await recallMemories({ ...base, repository: repository([record('a', 'user', '内容甲')]) });

    expect(embedded).toEqual([
      ['查询', '内容甲'],
      ['查询', '内容乙'],
      ['查询', '内容甲'],
    ]);
  });

  it('embedding 失败时保留词法结果并记录结构化降级', async () => {
    const result = await recallMemories({
      repository: repository([record('deploy', 'workspace', '部署脚本先迁移数据库')]),
      query: '部署脚本',
      runId: 'run-1',
      turnId: 'turn-1',
      embedding: { id: 'broken', embed: async () => Promise.reject(new Error('offline')) },
      budgetTokens: 1024,
    });

    expect(result.selected.map((item) => item.record.id)).toEqual(['deploy']);
    expect(result.payload.fallback).toEqual(['embedding-failed']);
  });

  it('单个作用域损坏只隔离该作用域，其余作用域继续召回', async () => {
    const base = repository([record('workspace-ok', 'workspace', '部署脚本先迁移数据库')]);
    const isolated: MemoryRepository = {
      ...base,
      list: async (scope) => {
        if (scope === 'user') {
          throw new Error('corrupt');
        }
        return base.list(scope);
      },
    };

    const result = await recallMemories({
      repository: isolated,
      query: '部署脚本',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 1024,
    });

    expect(result.selected.map((item) => item.record.id)).toEqual(['workspace-ok']);
    expect(result.payload.fallback).toEqual(['scope-unavailable:user']);
  });

  it('单条活动记录损坏时保留同作用域健康记录，并报告具体坏文档', async () => {
    const healthy = record('workspace-ok', 'workspace', '部署脚本先迁移数据库');
    const isolated: MemoryRepository = {
      ...repository([healthy]),
      scan: async (scope) => ({
        records: scope === 'workspace' ? [healthy] : [],
        problems:
          scope === 'workspace'
            ? [
                {
                  scope,
                  key: 'id-62726f6b656e.json',
                  code: 'corrupt-record',
                  message: 'JSON 无效',
                },
              ]
            : [],
      }),
    };

    const result = await recallMemories({
      repository: isolated,
      query: '部署脚本',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 1024,
    });

    expect(result.selected.map((item) => item.record.id)).toEqual(['workspace-ok']);
    expect(result.payload.fallback).toEqual([
      'record-unavailable:workspace:id-62726f6b656e.json:corrupt-record',
    ]);
  });

  it('配置候选索引后只按引用读取活动记录，不扫描完整仓储', async () => {
    const indexed = record('indexed', 'workspace', '部署脚本先迁移数据库');
    const base = repository([]);
    const indexedRepository: MemoryRepository = {
      ...base,
      list: async () => {
        throw new Error('不应全量扫描');
      },
      get: async (scope, id) => (scope === indexed.scope && id === indexed.id ? indexed : null),
    };

    const result = await recallMemories({
      repository: indexedRepository,
      candidateIndex: {
        id: 'fake-index',
        candidates: async () => ({
          always: [],
          lexical: [{ scope: 'workspace', id: 'indexed', revision: 1 }],
        }),
      },
      query: '部署脚本',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 1024,
    });

    expect(result.selected.map((item) => item.record.id)).toEqual(['indexed']);
    expect(result.payload.fallback).toEqual([]);
  });

  it('候选索引的过期修订只产生诊断，不把旧引用当作权威内容注入', async () => {
    const current = record('indexed', 'workspace', '已经更正的内容', { revision: 2 });
    const result = await recallMemories({
      repository: {
        ...repository([]),
        get: async () => current,
      },
      candidateIndex: {
        id: 'stale-index',
        candidates: async () => ({
          always: [],
          lexical: [{ scope: 'workspace', id: 'indexed', revision: 1 }],
        }),
      },
      query: '旧内容',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 1024,
    });

    expect(result.selected).toEqual([]);
    expect(result.payload.fallback).toEqual(['candidate-index-stale:workspace:indexed@1']);
  });
});

describe('融合与预算', () => {
  it('RRF 只融合名次并给出稳定全序，不直接比较异构分数', () => {
    expect(
      reciprocalRankFusion([
        ['b', 'a'],
        ['a', 'c'],
      ]),
    ).toEqual([
      expect.objectContaining({ id: 'a' }),
      expect.objectContaining({ id: 'b' }),
      expect.objectContaining({ id: 'c' }),
    ]);
  });

  it('缺省预算按窗口 5% 计算，并执行 512/2048 边界', () => {
    expect(memoryContextBudget(undefined)).toBe(1024);
    expect(memoryContextBudget(4_000)).toBe(512);
    expect(memoryContextBudget(20_000)).toBe(1000);
    expect(memoryContextBudget(100_000)).toBe(2048);
  });

  it('超预算按完整记录截断，事件明确标记而不截半条', async () => {
    const result = await recallMemories({
      repository: repository([
        record('first', 'workspace', `部署脚本 ${'甲'.repeat(1900)}`),
        record('second', 'workspace', `部署脚本 ${'乙'.repeat(1900)}`),
      ]),
      query: '部署脚本',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 512,
    });

    expect(result.payload.budget.truncated).toBe(true);
    expect(result.payload.text).toBe('');
    expect(result.payload.budget.usedTokens).toBe(0);
  });
});
