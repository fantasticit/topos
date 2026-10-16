import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';

import { createMemoryProposalRepository } from '@/proposals';
import { createMemoryRepository } from '@/repository';
import { createMemoryRepositoryTools } from '@/repository-tools';
import { MemoryError, type MemoryRepository } from '@/types';

class Docs implements Pick<DocStore, 'read' | 'write' | 'delete' | 'list'> {
  readonly values = new Map<DocKey, string>();
  async read(key: DocKey): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async write(key: DocKey, value: string): Promise<void> {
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

function tools() {
  let id = 0;
  const docs = new Docs();
  const repository = createMemoryRepository({
    docs,
    workspaceId: 'workspace-1',
    userMemoryDir: 'users/user-1/memory',
    workspaceMemoryDir: 'workspaces/workspace-1/memory',
    now: () => 100 + id,
    newId: () => `memory-${(id += 1)}`,
  });
  const proposals = createMemoryProposalRepository({
    docs,
    repository,
    dir: 'workspaces/workspace-1/memory/proposals',
  });
  return {
    docs,
    proposals,
    repository,
    tools: createMemoryRepositoryTools({
      repository,
      proposals,
      proposalSource: async () => ({
        sessionId: 'session-1',
        runId: 'run-1',
        fromSeq: 10,
        toSeq: 12,
        promptVersion: 'memory-tool/1',
      }),
    }),
  };
}

describe('记忆工具面', () => {
  it('检索结果按作用域与标识联合水合，跨作用域同标识不会串成同一条记录', async () => {
    const target = tools();
    await target.repository.create({
      id: 'shared',
      scope: 'user',
      text: '共同关键词 用户内容',
      source: 'model',
    });
    await target.repository.create({
      id: 'shared',
      scope: 'workspace',
      text: '共同关键词 工作区内容',
      source: 'model',
    });
    const search = target.tools.find((tool) => tool.name === 'memory_search');

    const result = await search?.execute({ text: '共同关键词' }, {} as never);

    expect(result).toMatchObject({ ok: true });
    expect(result?.output).toContain('(user/relevant, 自己写入) 共同关键词 用户内容');
    expect(result?.output).toContain('(workspace/relevant, 自己写入) 共同关键词 工作区内容');
  });

  it('检索隔离坏记录，返回健康命中并把损坏文档标识留在结果中', async () => {
    const target = tools();
    await target.repository.create({
      id: 'healthy',
      scope: 'workspace',
      text: '健康关键词',
      source: 'model',
    });
    target.docs.values.set('workspaces/workspace-1/memory/records/id-626164.json', '{');
    const search = target.tools.find((tool) => tool.name === 'memory_search');

    const result = await search?.execute({ text: '健康关键词' }, {} as never);

    expect(result).toMatchObject({ ok: true });
    expect(result?.output).toContain('健康关键词');
    expect(result?.output).toContain('id-626164.json');
  });

  it('同一标识存在于多个作用域时拒绝猜测更新目标', async () => {
    const target = tools();
    await target.repository.create({
      id: 'shared',
      scope: 'user',
      text: '用户级',
      source: 'model',
    });
    await target.repository.create({
      id: 'shared',
      scope: 'workspace',
      text: '工作区级',
      source: 'model',
    });
    const update = target.tools.find((tool) => tool.name === 'memory_update');

    const result = await update?.execute(
      { id: 'shared', expectedRevision: 1, text: '错误覆盖' },
      {} as never,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect((await target.repository.list('user'))[0]?.text).toBe('用户级');
    expect((await target.repository.list('workspace'))[0]?.text).toBe('工作区级');
  });

  it('按标识更新通过四个作用域的点读定位，不扫描任何作用域的完整列表', async () => {
    const target = tools();
    await target.repository.create({
      id: 'point-read',
      scope: 'workspace',
      text: '旧内容',
      source: 'model',
    });
    const scopes: string[] = [];
    const repository: MemoryRepository = {
      create: target.repository.create.bind(target.repository),
      get: async (scope, id) => {
        scopes.push(scope);
        return target.repository.get?.(scope, id) ?? null;
      },
      list: async () => {
        throw new Error('不应全表扫描');
      },
      update: target.repository.update.bind(target.repository),
      remove: target.repository.remove.bind(target.repository),
      history: target.repository.history.bind(target.repository),
    };
    const update = createMemoryRepositoryTools({ repository }).find(
      (tool) => tool.name === 'memory_update',
    );

    await expect(
      update?.execute({ id: 'point-read', expectedRevision: 1, text: '新内容' }, {} as never),
    ).resolves.toMatchObject({ ok: true });
    expect(scopes.sort()).toEqual(['run', 'session', 'user', 'workspace']);
  });

  it('装配写、查、改、删四件套，写入缺省为 workspace/relevant', async () => {
    const target = tools();

    expect(target.tools.map((tool) => tool.name)).toEqual([
      'memory_write',
      'memory_search',
      'memory_update',
      'memory_remove',
    ]);
    const written = await target.tools[0]?.execute({ text: '部署前先迁移数据库' }, {} as never);

    expect(written?.ok).toBe(true);
    expect(await target.repository.list('workspace')).toMatchObject([
      { revision: 1, recall: 'relevant', source: 'model', text: '部署前先迁移数据库' },
    ]);
  });

  it('原位更新必须带匹配的 expectedRevision，冲突时不覆盖新内容', async () => {
    const target = tools();
    await target.repository.create({ scope: 'workspace', text: '旧内容', source: 'model' });
    const update = target.tools.find((tool) => tool.name === 'memory_update');

    const accepted = await update?.execute(
      { id: 'memory-1', expectedRevision: 1, text: '新内容' },
      {} as never,
    );
    const stale = await update?.execute(
      { id: 'memory-1', expectedRevision: 1, text: '过期覆盖' },
      {} as never,
    );

    expect(accepted?.ok).toBe(true);
    expect(stale).toMatchObject({ ok: false, code: 'invalid-input' });
    expect((await target.repository.list('workspace'))[0]).toMatchObject({
      revision: 2,
      text: '新内容',
    });
  });

  it('模型对用户维护记录的更新与删除会进入候选箱，不会直接改正式记忆', async () => {
    const target = tools();
    await target.repository.create({
      id: 'user-memory',
      scope: 'workspace',
      text: '用户原话',
      source: 'user',
    });
    const update = target.tools.find((tool) => tool.name === 'memory_update');
    const remove = target.tools.find((tool) => tool.name === 'memory_remove');

    const updated = await update?.execute(
      {
        id: 'user-memory',
        expectedRevision: 1,
        text: '模型改写',
        reason: '用户在本轮给出了更正',
      },
      {} as never,
    );
    const removed = await remove?.execute(
      { id: 'user-memory', expectedRevision: 1, reason: '用户要求忘记这条记录' },
      {} as never,
    );

    expect(updated).toMatchObject({ ok: true });
    expect(removed).toMatchObject({ ok: true });
    const proposals = new Map(
      (await target.proposals.list()).map((proposal) => [proposal.operation, proposal]),
    );
    expect(proposals.get('update')).toMatchObject({
      target: { id: 'user-memory', scope: 'workspace', expectedRevision: 1 },
      suggested: { text: '模型改写' },
      status: 'pending',
    });
    expect(proposals.get('remove')).toMatchObject({
      target: { id: 'user-memory', scope: 'workspace', expectedRevision: 1 },
      status: 'pending',
    });
    expect((await target.repository.list('workspace'))[0]?.text).toBe('用户原话');
  });

  it('删除必须带匹配修订，并且活动记录消失而历史仍可审计', async () => {
    const target = tools();
    await target.repository.create({ scope: 'workspace', text: '待删除', source: 'model' });
    const remove = target.tools.find((tool) => tool.name === 'memory_remove');

    const stale = await remove?.execute({ id: 'memory-1', expectedRevision: 2 }, {} as never);
    const accepted = await remove?.execute({ id: 'memory-1', expectedRevision: 1 }, {} as never);

    expect(stale).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(accepted?.ok).toBe(true);
    expect(await target.repository.list('workspace')).toEqual([]);
    expect(await target.repository.history('workspace', 'memory-1')).toHaveLength(2);
  });

  it('四个工具逐项拒绝无效输入，空检索明确返回成功空集', async () => {
    const target = tools();
    const write = target.tools.find((tool) => tool.name === 'memory_write');
    const search = target.tools.find((tool) => tool.name === 'memory_search');
    const update = target.tools.find((tool) => tool.name === 'memory_update');
    const remove = target.tools.find((tool) => tool.name === 'memory_remove');

    for (const input of [
      {},
      { text: '   ' },
      { text: '内容', scope: 'global' },
      { text: '内容', recall: 'sometimes' },
    ]) {
      await expect(write?.execute(input, {} as never)).resolves.toMatchObject({ ok: false });
    }
    for (const input of [
      {},
      { text: '内容', scope: 'global' },
      { text: '内容', limit: Number.POSITIVE_INFINITY },
    ]) {
      await expect(search?.execute(input, {} as never)).resolves.toMatchObject({ ok: false });
    }
    await expect(search?.execute({ text: '不存在' }, {} as never)).resolves.toMatchObject({
      ok: true,
    });
    for (const input of [
      {},
      { id: 'missing', expectedRevision: 0 },
      { id: 'missing', expectedRevision: 1, recall: 'sometimes' },
      { id: 'missing', expectedRevision: 1 },
    ]) {
      await expect(update?.execute(input, {} as never)).resolves.toMatchObject({ ok: false });
    }
    for (const input of [
      {},
      { id: 'missing', expectedRevision: 0 },
      { id: 'missing', expectedRevision: 1 },
    ]) {
      await expect(remove?.execute(input, {} as never)).resolves.toMatchObject({ ok: false });
    }
  });

  it('显式作用域、始终带入和标签更新完整传入仓储', async () => {
    const target = tools();
    const write = target.tools.find((tool) => tool.name === 'memory_write');
    const search = target.tools.find((tool) => tool.name === 'memory_search');
    const update = target.tools.find((tool) => tool.name === 'memory_update');

    await write?.execute(
      { text: '用户偏好', scope: 'user', recall: 'always', tags: ' 偏好，中文、、稳定 ' },
      {} as never,
    );
    await expect(
      search?.execute({ text: '偏好', scope: 'user', limit: 1 }, {} as never),
    ).resolves.toMatchObject({
      ok: true,
    });
    await update?.execute(
      { id: 'memory-1', expectedRevision: 1, recall: 'relevant', tags: null },
      {} as never,
    );

    expect((await target.repository.list('user'))[0]).toMatchObject({
      recall: 'relevant',
      tags: [],
    });
  });

  it('仓储异常和提交前消失均转换为稳定工具失败', async () => {
    const base: MemoryRepository = {
      create: async () => {
        throw new Error('磁盘离线');
      },
      list: async () => {
        throw new MemoryError('corrupt-record', '记录损坏');
      },
      update: async () => null,
      remove: async () => false,
      history: async () => [],
    };
    const failing = createMemoryRepositoryTools({ repository: base });
    await expect(failing[0]?.execute({ text: '内容' }, {} as never)).resolves.toMatchObject({
      ok: false,
      code: 'write-failed',
    });
    await expect(failing[1]?.execute({ text: '内容' }, {} as never)).resolves.toMatchObject({
      ok: false,
      code: 'read-failed',
    });

    const record = {
      id: 'memory-1',
      revision: 1,
      scope: 'workspace' as const,
      recall: 'relevant' as const,
      text: '内容',
      tags: [],
      source: 'model' as const,
      createdAt: 1,
      updatedAt: 1,
    };
    const disappearing: MemoryRepository = {
      ...base,
      list: async (scope) => (scope === 'workspace' ? [record] : []),
    };
    const transient = createMemoryRepositoryTools({ repository: disappearing });
    await expect(
      transient[2]?.execute({ id: 'memory-1', expectedRevision: 1 }, {} as never),
    ).resolves.toMatchObject({ ok: false, code: 'write-failed' });
    await expect(
      transient[3]?.execute({ id: 'memory-1', expectedRevision: 1 }, {} as never),
    ).resolves.toMatchObject({ ok: false, code: 'write-failed' });
  });
});

/**
 * **检索行必须让模型分得出「自己写入」与「用户维护」。**
 *
 * `memory_update` / `memory_remove` 对前者直接改、对后者只提交候选并要求 `reason`——
 * 两条路入参不同，而模型判断走哪条路的唯一依据是检索结果那一行。从前那一行只有
 * `(scope/recall)`，两种记录长得一模一样（审查记录 §5.11）。
 */
describe('检索结果行带来源', () => {
  it('同样的作用域与召回策略，自己写入与用户维护两条记录的行不同', async () => {
    const target = tools();
    await target.repository.create({
      id: 'mine',
      scope: 'workspace',
      text: '来源关键词 甲',
      source: 'model',
    });
    await target.repository.create({
      id: 'theirs',
      scope: 'workspace',
      text: '来源关键词 乙',
      source: 'user',
    });
    const search = target.tools.find((tool) => tool.name === 'memory_search');

    const result = await search?.execute({ text: '来源关键词' }, {} as never);

    const lines = (result?.output ?? '').split('\n').filter((line) => line.startsWith('- ['));
    const mine = lines.find((line) => line.includes('[mine@')) ?? '';
    const theirs = lines.find((line) => line.includes('[theirs@')) ?? '';
    expect(mine).not.toBe('');
    expect(theirs).not.toBe('');
    // 去掉标识与正文之后仍然不同：差别只能来自来源那一格。
    const headOf = (line: string): string => line.slice(line.indexOf('('), line.indexOf(')') + 1);
    expect(headOf(mine)).not.toBe(headOf(theirs));
  });

  /**
   * `searchMemory` 一直如实返回 `truncated`，工具却把它丢了（审查记录 §5.12）：
   * 模型拿到恰好 `limit` 条，不知道后面还有没有。
   */
  it('命中多于 limit 时在结果末尾说出还有更多，并点到 limit 这个入参', async () => {
    const target = tools();
    for (const index of [1, 2, 3]) {
      await target.repository.create({
        id: `hit-${String(index)}`,
        scope: 'workspace',
        text: `截断关键词 第${String(index)}条`,
        source: 'model',
      });
    }
    const search = target.tools.find((tool) => tool.name === 'memory_search');

    const limited = await search?.execute({ text: '截断关键词', limit: 2 }, {} as never);
    const whole = await search?.execute({ text: '截断关键词', limit: 3 }, {} as never);

    const tailOf = (output: string | undefined): string => (output ?? '').split('\n').at(-1) ?? '';
    expect(
      (limited?.output ?? '').split('\n').filter((line) => line.startsWith('- [')).length,
    ).toBe(2);
    expect(tailOf(limited?.output)).toContain('limit');
    expect(tailOf(whole?.output)).not.toContain('limit');
  });

  it('scope 与 reason 的参数说明说得出四个作用域各管什么、以及 reason 何时必填', () => {
    const target = tools();
    const write = target.tools.find((tool) => tool.name === 'memory_write');
    const update = target.tools.find((tool) => tool.name === 'memory_update');
    const scope = write?.inputSchema.properties?.scope as Record<string, unknown>;
    const reason = update?.inputSchema.properties?.reason as Record<string, unknown>;

    for (const name of ['user', 'workspace', 'session', 'run']) {
      expect(String(scope.description)).toMatch(new RegExp(`${name}（`));
    }
    expect(String(reason.description)).toContain('必填');
  });
});
