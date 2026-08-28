import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';

import { MAX_MEMORY_PROPOSAL_ID_BYTES } from '@/proposal-validation';
import { createMemoryProposalRepository } from '@/proposals';
import { createMemoryRepository } from '@/repository';
import { memoryStorageKey } from '@/storage-key';
import type { MemoryRepository } from '@/types';

class Docs implements Pick<DocStore, 'read' | 'write' | 'delete' | 'list'> {
  readonly values = new Map<DocKey, string>();
  failOnceAt: DocKey | undefined;
  async read(key: DocKey): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async write(key: DocKey, value: string): Promise<void> {
    if (this.failOnceAt === key) {
      this.failOnceAt = undefined;
      throw new Error('模拟候选状态写入中断');
    }
    this.values.set(key, value);
  }
  async delete(key: DocKey): Promise<boolean> {
    return this.values.delete(key);
  }
  async list(prefix = ''): Promise<readonly DocKey[]> {
    const head = prefix === '' ? '' : `${prefix}/`;
    return [...this.values.keys()].filter((key) => key.startsWith(head)).sort();
  }
}

function fixture(
  proposalIds: string[] = [],
  coordinator?: {
    runExclusive<T>(key: string, task: () => Promise<T>): Promise<T>;
  },
) {
  const docs = new Docs();
  let sequence = 0;
  const repository = createMemoryRepository({
    docs,
    workspaceId: 'workspace-1',
    userMemoryDir: 'users/user-1/memory',
    workspaceMemoryDir: 'workspaces/workspace-1/memory',
    now: () => 100 + sequence,
    newId: () => `memory-${(sequence += 1)}`,
  });
  const proposals = createMemoryProposalRepository({
    docs,
    repository,
    dir: 'workspaces/workspace-1/memory/proposals',
    now: () => 200 + sequence,
    newId: () => proposalIds.shift() ?? `proposal-${(sequence += 1)}`,
    ...(coordinator === undefined ? {} : { coordinator }),
  });
  return { docs, repository, proposals };
}

const source = {
  sessionId: 'session-1',
  runId: 'run-1',
  fromSeq: 10,
  toSeq: 12,
  promptVersion: 'memory-organizer/1',
} as const;

describe('记忆候选箱', () => {
  it('创建前已取消时不写入候选文档', async () => {
    const target = fixture();
    const controller = new AbortController();
    controller.abort(new Error('用户取消'));

    await expect(
      target.proposals.create(
        {
          operation: 'add',
          suggested: { scope: 'workspace', text: '不应写入' },
          reason: '取消测试',
          source,
        },
        controller.signal,
      ),
    ).rejects.toThrow('用户取消');
    await expect(target.proposals.list()).resolves.toEqual([]);
  });

  it('带稳定标识的候选创建可幂等重放，内容不同的同标识请求明确冲突', async () => {
    const target = fixture();
    const input = {
      id: 'work-item-1-0',
      operation: 'add' as const,
      suggested: { scope: 'workspace' as const, text: '稳定候选' },
      reason: '崩溃重放',
      source,
    };

    const first = await target.proposals.create(input);
    const replayed = await target.proposals.create(input);

    expect(replayed).toEqual(first);
    expect(await target.proposals.list()).toHaveLength(1);
    await expect(
      target.proposals.create({
        ...input,
        suggested: { scope: 'workspace', text: '同标识的不同内容' },
      }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
  });

  it('候选标识为接受后的记录前缀预留文件名空间，过长时在写盘前拒绝', async () => {
    const target = fixture();

    await expect(
      target.proposals.create({
        id: 'p'.repeat(MAX_MEMORY_PROPOSAL_ID_BYTES + 1),
        operation: 'add',
        suggested: { scope: 'workspace', text: '不应写入' },
        reason: '标识长度检查',
        source,
      }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
    expect(target.docs.values.size).toBe(0);

    const generated = fixture(['p'.repeat(MAX_MEMORY_PROPOSAL_ID_BYTES + 1)]);
    await expect(
      generated.proposals.create({
        operation: 'add',
        suggested: { scope: 'workspace', text: '不应写入' },
        reason: '生成标识长度检查',
        source,
      }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
    expect(generated.docs.values.size).toBe(0);
  });

  it('持久候选拒绝 session/run 作用域，避免审核后写入临时桶并随请求消失', async () => {
    const target = fixture();

    await expect(
      target.proposals.create({
        operation: 'add',
        suggested: { scope: 'session' as never, text: '不能持久审核的会话内容' },
        reason: '错误作用域',
        source,
      }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(
      target.proposals.create({
        operation: 'remove',
        target: { id: 'run-memory', scope: 'run' as never, expectedRevision: 1 },
        reason: '错误作用域',
        source,
      }),
    ).rejects.toMatchObject({ code: 'invalid-input' });
  });

  it('候选创建和审核状态迁移都经过宿主写协调器', async () => {
    const keys: string[] = [];
    const target = fixture([], {
      async runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
        keys.push(key);
        return task();
      },
    });
    const proposal = await target.proposals.create({
      operation: 'add',
      suggested: { scope: 'workspace', text: '候选内容' },
      reason: '需要审核',
      source,
    });

    await target.proposals.reject(proposal.id);

    expect(keys).toEqual([
      'workspaces/workspace-1/memory/proposals',
      'workspaces/workspace-1/memory/proposals',
    ]);
  });

  it('候选文档来自更高 schema 时明确要求升级，不能由旧端继续审核', async () => {
    const target = fixture();
    target.docs.values.set(
      'workspaces/workspace-1/memory/proposals/id-667574757265.json',
      JSON.stringify({
        schemaVersion: 99,
        id: 'future',
        operation: 'add',
        suggested: { scope: 'workspace', text: '未来候选' },
        reason: '未来格式',
        source,
        status: 'pending',
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    await expect(target.proposals.accept('future')).rejects.toMatchObject({
      code: 'unsupported-version',
    });
  });

  it('落盘候选包含临时作用域时拒绝读取，不能绕过创建入口写入正式记忆', async () => {
    const target = fixture();
    const id = 'ephemeral';
    target.docs.values.set(
      `workspaces/workspace-1/memory/proposals/${memoryStorageKey(id)}.json`,
      JSON.stringify({
        schemaVersion: 1,
        id,
        operation: 'add',
        suggested: { scope: 'session', text: '不应进入正式记忆' },
        reason: '旧版本遗留的非法候选',
        source,
        status: 'pending',
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    await expect(target.proposals.accept(id)).rejects.toMatchObject({
      code: 'corrupt-record',
    });
    expect(await target.repository.list('workspace')).toEqual([]);
  });

  it('不同候选标识不能因文件名编码碰撞而被当成同一条', async () => {
    const target = fixture(['!', '21']);
    const input = {
      operation: 'add' as const,
      suggested: { scope: 'workspace' as const, text: '候选内容' },
      reason: '来自不同轮次',
      source,
    };

    await target.proposals.create(input);
    await target.proposals.create(input);

    expect((await target.proposals.list()).map((proposal) => proposal.id).sort()).toEqual([
      '!',
      '21',
    ]);
  });

  it('创建入口拒绝空标识、空理由、缺失目标与非法建议枚举', async () => {
    const target = fixture();
    const invalid = [
      {
        id: ' ',
        operation: 'add',
        suggested: { scope: 'workspace', text: '内容' },
        reason: '理由',
      },
      { operation: 'add', suggested: { scope: 'workspace', text: '内容' }, reason: ' ' },
      { operation: 'add', suggested: { scope: 'workspace', text: ' ' }, reason: '理由' },
      { operation: 'update', reason: '理由' },
      { operation: 'add', suggested: { scope: 'global', text: '内容' }, reason: '理由' },
      {
        operation: 'add',
        suggested: { scope: 'workspace', recall: 'sometimes', text: '内容' },
        reason: '理由',
      },
    ];

    for (const input of invalid) {
      await expect(target.proposals.create(input as never)).rejects.toMatchObject({
        code: 'invalid-input',
      });
    }
  });

  it('落盘候选逐项拒绝非法 JSON、非对象、无效 schema 与缺失字段', async () => {
    const target = fixture();
    const key = 'workspaces/workspace-1/memory/proposals/id-626164.json';
    for (const raw of [
      '{',
      '[]',
      '{"schemaVersion":0}',
      JSON.stringify({ schemaVersion: 1, id: 'bad', operation: 'add', status: 'pending' }),
      JSON.stringify({
        schemaVersion: 1,
        id: 'bad',
        operation: 'add',
        suggested: { scope: 'workspace', text: '内容' },
        reason: '理由',
        status: 'pending',
        createdAt: 1,
        updatedAt: 1,
      }),
      JSON.stringify({
        schemaVersion: 1,
        id: 'bad',
        operation: 'add',
        suggested: { scope: 'workspace', text: '内容' },
        reason: '理由',
        source,
        status: 'pending',
        createdAt: Number.NaN,
        updatedAt: 1,
      }),
    ]) {
      target.docs.values.set(key, raw);
      await expect(target.proposals.get('bad')).rejects.toMatchObject({ code: 'corrupt-record' });
    }
  });

  it('列表逐项隔离坏候选，健康候选仍可审核并返回问题明细', async () => {
    const target = fixture(['healthy']);
    await target.proposals.create({
      operation: 'add',
      suggested: { scope: 'workspace', text: '健康候选' },
      reason: '理由',
      source,
    });
    target.docs.values.set('workspaces/workspace-1/memory/proposals/id-626164.json', '{');

    await expect(target.proposals.list('pending')).resolves.toMatchObject([{ id: 'healthy' }]);
    await expect(target.proposals.scan('pending')).resolves.toMatchObject({
      proposals: [{ id: 'healthy' }],
      problems: [{ code: 'corrupt-record' }],
    });
  });

  it('列表按状态过滤，忽略非 JSON 文件和并发消失的文档', async () => {
    const target = fixture(['first', 'second']);
    const first = await target.proposals.create({
      operation: 'add',
      suggested: { scope: 'workspace', text: '第一条' },
      reason: '理由',
      source,
    });
    const second = await target.proposals.create({
      operation: 'add',
      suggested: { scope: 'workspace', text: '第二条' },
      reason: '理由',
      source,
    });
    await target.proposals.reject(second.id);
    target.docs.values.set('workspaces/workspace-1/memory/proposals/readme.txt', '忽略');
    const originalRead = target.docs.read.bind(target.docs);
    target.docs.read = async (key) =>
      key.includes(memoryStorageKey(first.id)) ? null : originalRead(key);

    await expect(target.proposals.list('rejected')).resolves.toMatchObject([{ id: second.id }]);
  });

  it('未提供候选标识生成器时仍生成稳定格式标识，不存在的候选返回空', async () => {
    const target = fixture();
    const proposals = createMemoryProposalRepository({
      docs: target.docs,
      repository: target.repository,
      dir: 'workspaces/workspace-1/other-proposals',
      now: () => 100,
    });
    const created = await proposals.create({
      operation: 'add',
      suggested: { scope: 'workspace', text: '自动标识' },
      reason: '理由',
      source,
    });

    expect(created.id).toMatch(/^proposal-/u);
    await expect(proposals.accept('missing')).resolves.toBeNull();
    await expect(proposals.reject('missing')).resolves.toBeNull();
  });
});

describe('记忆候选审核', () => {
  it('候选在接受前不改变正式记忆，接受 add 后才写入', async () => {
    const target = fixture();
    const proposal = await target.proposals.create({
      operation: 'add',
      suggested: {
        scope: 'workspace',
        recall: 'relevant',
        text: '部署前执行数据库迁移',
        tags: ['deploy'],
      },
      reason: '用户确认了稳定部署约束',
      source,
    });

    expect(proposal.status).toBe('pending');
    expect(await target.repository.list('workspace')).toEqual([]);

    const accepted = await target.proposals.accept(proposal.id);

    expect(accepted?.status).toBe('accepted');
    expect(await target.repository.list('workspace')).toMatchObject([
      {
        text: '部署前执行数据库迁移',
        source: 'organizer',
        provenance: { sessionId: 'session-1', runId: 'run-1', approvedAt: expect.any(Number) },
      },
    ]);
  });

  it('正式记忆已提交但候选状态写入中断时，重试接受不会重复新增', async () => {
    const target = fixture(['recoverable']);
    const proposal = await target.proposals.create({
      operation: 'add',
      suggested: { scope: 'workspace', text: '只应新增一次' },
      reason: '测试可恢复审核',
      source,
    });
    const proposalKey = [...target.docs.values.keys()].find((key) => key.includes('/proposals/'));
    target.docs.failOnceAt = proposalKey;

    await expect(target.proposals.accept(proposal.id)).rejects.toThrow('模拟候选状态写入中断');
    await expect(target.proposals.accept(proposal.id)).resolves.toMatchObject({
      status: 'accepted',
    });
    expect(await target.repository.list('workspace')).toMatchObject([
      { id: 'proposal-recoverable', text: '只应新增一次' },
    ]);
  });

  it('更新已提交但候选状态写入中断时，重试接受识别同一审核标记', async () => {
    const target = fixture(['recover-update']);
    await target.repository.create({ id: 'target', scope: 'workspace', text: '旧内容' });
    const proposal = await target.proposals.create({
      operation: 'update',
      target: { id: 'target', scope: 'workspace', expectedRevision: 1 },
      suggested: { text: '新内容' },
      reason: '更正旧内容',
      source,
    });
    target.docs.failOnceAt = [...target.docs.values.keys()].find((key) =>
      key.includes('/proposals/'),
    );

    await expect(target.proposals.accept(proposal.id)).rejects.toThrow('模拟候选状态写入中断');
    await expect(target.proposals.accept(proposal.id)).resolves.toMatchObject({
      status: 'accepted',
    });
    expect(await target.repository.history('workspace', 'target')).toHaveLength(2);
    expect((await target.repository.list('workspace'))[0]).toMatchObject({
      revision: 2,
      text: '新内容',
    });
  });

  it('删除已提交但候选状态写入中断时，重试接受从删除修订恢复', async () => {
    const target = fixture(['recover-remove']);
    await target.repository.create({ id: 'target', scope: 'workspace', text: '待删除' });
    const proposal = await target.proposals.create({
      operation: 'remove',
      target: { id: 'target', scope: 'workspace', expectedRevision: 1 },
      reason: '删除过期内容',
      source,
    });
    target.docs.failOnceAt = [...target.docs.values.keys()].find((key) =>
      key.includes('/proposals/'),
    );

    await expect(target.proposals.accept(proposal.id)).rejects.toThrow('模拟候选状态写入中断');
    await expect(target.proposals.accept(proposal.id)).resolves.toMatchObject({
      status: 'accepted',
    });
    expect(await target.repository.list('workspace')).toEqual([]);
    expect(await target.repository.history('workspace', 'target')).toHaveLength(2);
  });

  it('接受 update 时目标修订已变化，候选转 stale 且不覆盖新内容', async () => {
    const target = fixture();
    const original = await target.repository.create({
      id: 'memory-target',
      scope: 'workspace',
      text: '旧事实',
      source: 'user',
    });
    const proposal = await target.proposals.create({
      operation: 'update',
      target: {
        id: original.id,
        scope: 'workspace',
        expectedRevision: original.revision,
      },
      suggested: { text: '候选更正' },
      reason: '对话中出现更正',
      source,
    });
    await target.repository.update('workspace', original.id, {
      expectedRevision: 1,
      text: '用户刚刚改过的内容',
    });

    const stale = await target.proposals.accept(proposal.id);

    expect(stale?.status).toBe('stale');
    expect((await target.repository.list('workspace'))[0]?.text).toBe('用户刚刚改过的内容');
  });

  it('预检后发生并发修订冲突时，CAS 失败会将候选转为 stale', async () => {
    const target = fixture(['racing-update']);
    const original = await target.repository.create({
      id: 'memory-target',
      scope: 'workspace',
      text: '旧事实',
      source: 'user',
    });
    const proposal = await target.proposals.create({
      operation: 'update',
      target: { id: original.id, scope: 'workspace', expectedRevision: 1 },
      suggested: { text: '候选更正' },
      reason: '并发修订',
      source,
    });
    let raced = false;
    const repository: MemoryRepository = {
      create: target.repository.create.bind(target.repository),
      get: target.repository.get?.bind(target.repository),
      list: target.repository.list.bind(target.repository),
      update: async (scope, id, input) => {
        if (!raced) {
          raced = true;
          await target.repository.update(scope, id, {
            expectedRevision: input.expectedRevision,
            text: '并发写入',
          });
        }
        return target.repository.update(scope, id, input);
      },
      remove: target.repository.remove.bind(target.repository),
      history: target.repository.history.bind(target.repository),
      scan: target.repository.scan?.bind(target.repository),
    };
    const proposals = createMemoryProposalRepository({
      docs: target.docs,
      repository,
      dir: 'workspaces/workspace-1/memory/proposals',
    });

    await expect(proposals.accept(proposal.id)).resolves.toMatchObject({ status: 'stale' });
    expect((await target.repository.list('workspace'))[0]?.text).toBe('并发写入');
  });

  it('仓储在预检后报告目标消失时，更新与删除候选均转 stale', async () => {
    for (const operation of ['update', 'remove'] as const) {
      const target = fixture([`missing-${operation}`]);
      await target.repository.create({ id: 'target', scope: 'workspace', text: '原内容' });
      const proposal = await target.proposals.create({
        operation,
        target: { id: 'target', scope: 'workspace', expectedRevision: 1 },
        ...(operation === 'update' ? { suggested: { text: '新内容' } } : {}),
        reason: '模拟预检后消失',
        source,
      });
      const repository: MemoryRepository = {
        create: target.repository.create.bind(target.repository),
        get: target.repository.get?.bind(target.repository),
        list: target.repository.list.bind(target.repository),
        update: async () => null,
        remove: async () => false,
        history: target.repository.history.bind(target.repository),
        scan: target.repository.scan?.bind(target.repository),
      };
      const proposals = createMemoryProposalRepository({
        docs: target.docs,
        repository,
        dir: 'workspaces/workspace-1/memory/proposals',
      });

      await expect(proposals.accept(proposal.id)).resolves.toMatchObject({ status: 'stale' });
    }
  });

  it('拒绝候选只更新审核状态，正式记忆保持逐字不变', async () => {
    const target = fixture();
    const original = await target.repository.create({
      id: 'memory-target',
      scope: 'workspace',
      text: '正式内容',
      source: 'user',
    });
    const before = JSON.stringify(await target.repository.list('workspace'));
    const proposal = await target.proposals.create({
      operation: 'remove',
      target: { id: original.id, scope: 'workspace', expectedRevision: original.revision },
      reason: '可能已过期',
      source,
    });

    const rejected = await target.proposals.reject(proposal.id);

    expect(rejected?.status).toBe('rejected');
    expect(JSON.stringify(await target.repository.list('workspace'))).toBe(before);
  });

  it('已审核候选不能再次接受或拒绝', async () => {
    const target = fixture();
    const proposal = await target.proposals.create({
      operation: 'add',
      suggested: { scope: 'workspace', text: '候选内容' },
      reason: '测试',
      source,
    });
    await target.proposals.reject(proposal.id);

    await expect(target.proposals.accept(proposal.id)).rejects.toMatchObject({
      code: 'invalid-input',
    });
  });

  it('仓储未提供 get 时，审核通过 list 回退查询活动目标', async () => {
    const target = fixture(['fallback']);
    await target.repository.create({ id: 'target', scope: 'workspace', text: '旧内容' });
    const withoutGet: MemoryRepository = {
      create: target.repository.create.bind(target.repository),
      list: target.repository.list.bind(target.repository),
      update: target.repository.update.bind(target.repository),
      remove: target.repository.remove.bind(target.repository),
      history: target.repository.history.bind(target.repository),
    };
    const proposals = createMemoryProposalRepository({
      docs: target.docs,
      repository: withoutGet,
      dir: 'workspaces/workspace-1/memory/fallback-proposals',
      now: () => 300,
      newId: () => 'fallback',
    });
    await proposals.create({
      operation: 'update',
      target: { id: 'target', scope: 'workspace', expectedRevision: 1 },
      suggested: { text: '新内容' },
      reason: '更正',
      source,
    });

    await expect(proposals.accept('fallback')).resolves.toMatchObject({ status: 'accepted' });
    expect((await target.repository.list('workspace'))[0]?.text).toBe('新内容');
  });
});
