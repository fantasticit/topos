import { describe, expect, it } from 'vitest';

import {
  createEmbeddingVectorCache,
  memoryContextBudget,
  recallMemories,
  reciprocalRankFusion,
  type EmbeddingProvider,
} from '@/recall';
import { searchMemory } from '@/search';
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

  it('两个字符的常见片段不会被提升为精确短语命中', async () => {
    const result = await recallMemories({
      repository: repository([record('unrelated', 'workspace', '每天发布工作摘要')]),
      query: '请发布新版本',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 1024,
    });

    expect(result.selected[0]?.reasons).not.toContain('phrase');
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

  it('预算有限时先选更相关的记忆，作用域只裁决同分结果', async () => {
    const weakWorkspaceRecords = Array.from({ length: 24 }, (_, index) =>
      record(
        `workspace-${String(index)}`,
        'workspace',
        `缓存连接配置项 ${String(index)} 由平台默认管理`,
      ),
    );
    const result = await recallMemories({
      repository: repository([
        record('relevant-user', 'user', '缓存连接超时后重试两次并记录指标'),
        ...weakWorkspaceRecords,
      ]),
      query: '缓存连接超时重试策略',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 512,
    });

    expect(result.candidates[0]?.record.id).toBe('relevant-user');
    expect(result.selected.map((item) => item.record.id)).toContain('relevant-user');
  });

  it('稳定标识精确命中优先于普通词法命中，且不冒充词法证据', async () => {
    const result = await recallMemories({
      repository: repository([
        record('ADR-142', 'user', '发布流程需要人工批准'),
        record('cache', 'workspace', '缓存策略由平台统一配置'),
      ]),
      query: '请按 ADR-142 处理缓存',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 512,
    });

    expect(result.candidates[0]?.record.id).toBe('ADR-142');
    expect(result.candidates[0]?.reasons).toContain('id');
    expect(result.candidates[0]?.reasons).not.toContain('lexical');
  });

  it('always 记忆也保留精确命中证据，显式点名时先于作用域', async () => {
    const result = await recallMemories({
      repository: repository([
        record('target-policy', 'user', '目标常驻约束', { recall: 'always' }),
        record('workspace-default', 'workspace', '工作区常驻约束', { recall: 'always' }),
      ]),
      query: '请按 target-policy 执行',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 80,
    });

    expect(result.candidates[0]?.record.id).toBe('target-policy');
    expect(result.candidates[0]?.reasons).toEqual(expect.arrayContaining(['always', 'id']));
    expect(result.selected.map((item) => item.record.id)).toContain('target-policy');
  });

  it('稳定标识只在完整边界命中，不把 cache 误命中到 cached', async () => {
    const result = await recallMemories({
      repository: repository([
        record('cache', 'user', '发布流程需要人工批准'),
        record('cached-policy', 'workspace', 'cached responses expire after one hour'),
      ]),
      query: 'how cached responses expire',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 512,
    });

    expect(result.candidates[0]?.record.id).toBe('cached-policy');
    expect(result.candidates.find((item) => item.record.id === 'cache')).toBeUndefined();
  });

  it('多词英文标签和中文标签按连续词元序列生成精确命中证据', async () => {
    const result = await recallMemories({
      repository: repository([
        record('release-en', 'workspace', '审批规则甲', { tags: ['release process'] }),
        record('release-zh', 'workspace', '审批规则乙', { tags: ['发布流程'] }),
      ]),
      query: 'follow release process and 发布流程',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 512,
    });

    expect(result.candidates.find((item) => item.record.id === 'release-en')?.reasons).toContain(
      'tag',
    );
    expect(result.candidates.find((item) => item.record.id === 'release-zh')?.reasons).toContain(
      'tag',
    );
  });

  it('多个精确信号按标识、标签、短语逐级裁决，不只比较最强等级', async () => {
    const result = await recallMemories({
      repository: repository([
        record('tag-and-phrase', 'workspace', 'blue green rollout', { tags: ['release'] }),
        record(
          'tag-only',
          'workspace',
          'release guide cache guide connection guide timeout guide retry guide policy',
          { tags: ['release'] },
        ),
      ]),
      query: 'release cache connection timeout retry policy blue green rollout',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 512,
    });

    expect(result.candidates[0]?.record.id).toBe('tag-and-phrase');
    expect(result.candidates[0]?.reasons).toEqual(expect.arrayContaining(['tag', 'phrase']));
    expect(result.candidates[1]?.reasons).toContain('tag');
    expect(result.candidates[1]?.reasons).not.toContain('phrase');
    expect(result.candidates[1]?.score).toBeGreaterThan(result.candidates[0]?.score ?? 0);
  });

  it('无 embedding 时不让只命中一个普通词元的弱候选挤占上下文预算', async () => {
    const weakWorkspaceRecords = Array.from({ length: 24 }, (_, index) =>
      record(`weak-${String(index)}`, 'workspace', `缓存配置项 ${String(index)} 由平台默认管理`),
    );
    const result = await recallMemories({
      repository: repository([
        record('strong', 'user', '缓存连接超时后重试两次并记录指标'),
        ...weakWorkspaceRecords,
      ]),
      query: '缓存连接超时重试策略',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 512,
    });

    expect(result.candidates.map((item) => item.record.id)).toEqual(['strong']);
    expect(result.payload.budget).toMatchObject({ truncated: false, omittedRecords: 0 });
    expect(result.payload.retrieval).toMatchObject({
      scannedRecords: 25,
      lexicalHits: 25,
      filteredLowConfidence: 24,
      candidateCount: 1,
    });
  });

  it('英文单词内部的四字符片段不能冒充精确短语绕过弱候选过滤', async () => {
    const weakRecords = Array.from({ length: 24 }, (_, index) =>
      record(`weak-en-${String(index)}`, 'workspace', `cache setting ${String(index)}`),
    );
    const result = await recallMemories({
      repository: repository([
        record('strong-en', 'user', 'cache connection timeout retries twice'),
        ...weakRecords,
      ]),
      query: 'cache connection timeout retry policy',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 512,
    });

    expect(result.candidates.map((item) => item.record.id)).toEqual(['strong-en']);
    expect(result.payload.retrieval).toMatchObject({
      lexicalAccepted: 1,
      filteredLowConfidence: 24,
      exactHits: 1,
      candidateCount: 1,
    });
  });

  it('只有词法检索时保留 BM25 原始分数，不用单路 RRF 压平差异', async () => {
    const records = [
      record('strong', 'workspace', '缓存连接超时后重试两次'),
      record('weak', 'workspace', '缓存由平台配置'),
    ];
    const query = '缓存连接超时重试策略';
    const lexicalScore = searchMemory(records, { text: query, limit: records.length }).hits[0]
      ?.score;
    const result = await recallMemories({
      repository: repository(records),
      query,
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 512,
    });

    expect(result.candidates[0]?.score).toBeCloseTo(lexicalScore ?? 0, 8);
  });

  it('自动召回对同分词法候选设定确定上限，精确记录不受上限影响', async () => {
    const records = Array.from({ length: 40 }, (_, index) =>
      record(`cache-${String(index).padStart(2, '0')}`, 'workspace', `缓存配置项 ${String(index)}`),
    );
    records.push(record('ADR-142', 'user', '发布须经人工批准'));
    const result = await recallMemories({
      repository: repository(records),
      query: '缓存 ADR-142',
      runId: 'run-1',
      turnId: 'turn-1',
      budgetTokens: 10_000,
    });

    expect(result.candidates).toHaveLength(33);
    expect(result.candidates[0]?.record.id).toBe('ADR-142');
    expect(result.payload.retrieval).toMatchObject({
      lexicalHits: 40,
      lexicalAccepted: 32,
      limitedRankEntries: 8,
      candidateCount: 33,
    });
  });

  it('词法与语义结果同时存在时按 RRF 融合并保留各路证据', async () => {
    const embedding: EmbeddingProvider = {
      id: 'rrf-embedding',
      embed: async (texts) =>
        texts.map((text) =>
          text === 'deploy timeout' || text.includes('semantic shared') ? [1, 0] : [0, 1],
        ),
    };
    const result = await recallMemories({
      repository: repository([
        record('both', 'workspace', 'deploy operations timeout semantic shared'),
        record('lexical-only', 'workspace', 'deploy handbook timeout'),
        record('semantic-only', 'workspace', 'expense approval semantic shared'),
      ]),
      query: 'deploy timeout',
      runId: 'run-1',
      turnId: 'turn-1',
      embedding,
      budgetTokens: 512,
    });

    expect(result.candidates[0]?.record.id).toBe('both');
    expect(result.candidates.find((item) => item.record.id === 'both')?.reasons).toEqual(
      expect.arrayContaining(['lexical', 'semantic']),
    );
    expect(result.candidates.find((item) => item.record.id === 'lexical-only')?.reasons).toEqual([
      'lexical',
    ]);
    expect(result.candidates.find((item) => item.record.id === 'semantic-only')?.reasons).toEqual([
      'semantic',
    ]);
  });

  it('语义排名也限制为前 32 条，事件分别记录命中数和采用数', async () => {
    const records = Array.from({ length: 40 }, (_, index) =>
      record(
        `semantic-${String(index).padStart(2, '0')}`,
        'workspace',
        `semantic memory ${String(index)}`,
      ),
    );
    const result = await recallMemories({
      repository: repository(records),
      query: 'unrelated query',
      runId: 'run-1',
      turnId: 'turn-1',
      embedding: { id: 'equal-embedding', embed: async (texts) => texts.map(() => [1]) },
      budgetTokens: 10_000,
    });

    expect(result.candidates).toHaveLength(32);
    expect(result.payload.retrieval).toMatchObject({
      semanticHits: 40,
      semanticAccepted: 32,
      limitedRankEntries: 8,
      candidateCount: 32,
    });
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
    expect(result.payload.budget.omittedRecords).toBe(2);
    expect(result.payload.text).toBe('');
    expect(result.payload.budget.usedTokens).toBe(0);
  });
});
