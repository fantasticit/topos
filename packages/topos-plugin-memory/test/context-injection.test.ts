import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  AGENT_PRE_STEP,
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type Disposer,
  type SessionEvent,
} from '@topos/core';
import { registerModelVisibleEvent, type ExtensionEvent } from '@topos/core/extension';

import { MEMORY_CONTEXT_EVENT } from '@/events';
import { attachMemoryContext } from '@/runtime';
import type { MemoryRecord, MemoryRepository } from '@/types';

import { dropHome, makeHome } from '@topos/core/testing';

const DIGEST = 'topos-test.memory-context-digest';
const homes: string[] = [];
let unregister: Disposer | undefined;

beforeAll(() => {
  unregister = registerModelVisibleEvent<ExtensionEvent>(DIGEST, (event) => ({
    kind: 'replace',
    role: 'user',
    replacesThroughSeq: Number(event.payload.replacesThroughSeq),
    content: [{ kind: 'text', text: String(event.payload.text) }],
  }));
});

afterAll(() => unregister?.());

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

const MEMORY: MemoryRecord = {
  id: 'deploy',
  revision: 1,
  scope: 'workspace',
  recall: 'relevant',
  text: '部署脚本先执行数据库迁移',
  tags: [],
  source: 'user',
  createdAt: 1,
  updatedAt: 1,
};

async function fixture() {
  const home = await makeHome('memory-context-injection');
  homes.push(home);
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, { userId: 'user-1', workspaceId: 'ws-1' });
  const session = openSessionContext(workspace, { sessionId: 'session-1' });
  const run = beginRun(session, { runId: 'run-1' });
  let reads = 0;
  let fullLogReads = 0;
  const records = session.log.records.bind(session.log);
  session.log.records = async (options) => {
    fullLogReads += 1;
    return records(options);
  };
  const repository: MemoryRepository = {
    create: async () => {
      throw new Error('unused');
    },
    history: async () => [],
    list: async (scope) => {
      reads += 1;
      return scope === 'workspace' ? [MEMORY] : [];
    },
    remove: async () => false,
    update: async () => null,
  };
  return {
    process,
    session,
    run,
    repository,
    reads: () => reads,
    fullLogReads: () => fullLogReads,
  };
}

async function fireStep(
  process: Awaited<ReturnType<typeof fixture>>['process'],
  turnIndex: number,
  stepIndex: number,
  text?: string,
  runId = 'run-1',
): Promise<void> {
  await process.registry.events.run(
    AGENT_PRE_STEP,
    {
      runId,
      sessionId: 'session-1',
      turnIndex,
      stepIndex,
      claim: { inputs: text === undefined ? [] : [{ type: 'user.message', text }] },
      owesTools: stepIndex > 0,
    },
    async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
  );
}

function contextEvents(events: readonly SessionEvent[]): ExtensionEvent[] {
  return events.filter(
    (event): event is ExtensionEvent =>
      event.type === 'extension' && event.extType === MEMORY_CONTEXT_EVENT,
  );
}

describe('每轮记忆上下文快照', () => {
  it('只在首个模型步骤检索一次，后续工具步骤复用同一快照', async () => {
    const target = await fixture();
    const dispose = attachMemoryContext({ run: target.run, repository: target.repository });

    await fireStep(target.process, 0, 0, '部署脚本怎么执行');
    await fireStep(target.process, 0, 1);

    expect(target.reads()).toBe(4);
    expect(target.fullLogReads()).toBe(0);
    expect(
      contextEvents((await target.session.log.records()).map((record) => record.value)),
    ).toHaveLength(1);
    dispose();
  });

  it('新轮次即使没有命中也落空快照，从投影上撤掉上一轮内容', async () => {
    const target = await fixture();
    const dispose = attachMemoryContext({ run: target.run, repository: target.repository });

    await fireStep(target.process, 0, 0, '部署脚本怎么执行');
    await fireStep(target.process, 1, 0, '今天午饭吃什么');

    const events = contextEvents(
      (await target.session.log.records()).map((record) => record.value),
    );
    expect(events).toHaveLength(2);
    expect(events[0]?.payload.text).toContain('部署脚本先执行数据库迁移');
    expect(events[1]?.payload.text).toBe('');
    dispose();
  });

  it('预算只够记录截取证据时写入快照，不向会话界面发空警告', async () => {
    const target = await fixture();
    const visible: unknown[] = [];
    const dispose = attachMemoryContext({
      run: target.run,
      repository: target.repository,
      budgetTokens: 1,
      emit: (event) => {
        visible.push(event);
      },
    });

    await fireStep(target.process, 0, 0, '部署脚本怎么执行');

    const events = contextEvents(
      (await target.session.log.records()).map((record) => record.value),
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.payload.budget).toMatchObject({ truncated: true, omittedRecords: 1 });
    expect(events[0]?.payload.records).toEqual([]);
    expect(visible).toEqual([]);
    dispose();
  });

  it('压缩遮蔽快照后重落同一份事件正文，不重新检索', async () => {
    const target = await fixture();
    const dispose = attachMemoryContext({ run: target.run, repository: target.repository });
    await fireStep(target.process, 0, 0, '部署脚本怎么执行');
    const through = (await target.session.log.records()).at(-1)?.seq ?? 0;
    await target.session.log.append([
      {
        type: 'extension',
        extType: DIGEST,
        payload: { text: '此前上下文摘要', replacesThroughSeq: through },
      },
    ]);

    await fireStep(target.process, 0, 1);

    const events = contextEvents(
      (await target.session.log.records()).map((record) => record.value),
    );
    expect(target.reads()).toBe(4);
    expect(events).toHaveLength(2);
    expect(events[1]?.payload).toEqual(events[0]?.payload);
    dispose();
  });

  it('没有新输入且日志里没有现成快照时不回退查询上一轮用户消息', async () => {
    const target = await fixture();
    const dispose = attachMemoryContext({ run: target.run, repository: target.repository });

    await fireStep(target.process, 0, 1);

    expect(target.reads()).toBe(0);
    expect(
      contextEvents((await target.session.log.records()).map((record) => record.value)),
    ).toEqual([]);
    dispose();
  });

  it('同一会话并发运行的快照互不遮蔽，工具步复用时不重新落盘', async () => {
    const target = await fixture();
    const secondRun = beginRun(target.session, { runId: 'run-2' });
    const disposeFirst = attachMemoryContext({ run: target.run, repository: target.repository });
    const disposeSecond = attachMemoryContext({ run: secondRun, repository: target.repository });

    await fireStep(target.process, 0, 0, '第一次查询', 'run-1');
    await fireStep(target.process, 0, 0, '第二次查询', 'run-2');
    await fireStep(target.process, 0, 1, undefined, 'run-1');

    const events = contextEvents(
      (await target.session.log.records()).map((record) => record.value),
    );
    expect(events.map((event) => event.payload.runId)).toEqual(['run-1', 'run-2']);
    expect(target.reads()).toBe(8);
    disposeFirst();
    disposeSecond();
  });

  it('向量缓存归当前能力装配所有，不跨工作区复用记录向量', async () => {
    const first = await fixture();
    const second = await fixture();
    const calls: string[][] = [];
    const embedding = {
      id: 'shared-provider-id',
      embed: async (texts: readonly string[]) => {
        calls.push([...texts]);
        return texts.map(() => [1]);
      },
    };
    const disposeFirst = attachMemoryContext({
      run: first.run,
      repository: first.repository,
      embedding,
    });
    const disposeSecond = attachMemoryContext({
      run: second.run,
      repository: second.repository,
      embedding,
    });

    await fireStep(first.process, 0, 0, '部署脚本');
    await fireStep(second.process, 0, 0, '部署脚本');

    expect(calls).toEqual([
      ['部署脚本', MEMORY.text],
      ['部署脚本', MEMORY.text],
    ]);
    disposeFirst();
    disposeSecond();
  });
});

describe('稀疏可见性与记忆快照', () => {
  it('快照被稀疏移出后只重落同一修订，不重复召回', async () => {
    const target = await fixture();
    const dispose = attachMemoryContext({ run: target.run, repository: target.repository });
    try {
      await fireStep(target.process, 0, 0, '部署脚本怎么执行');
      const records = await target.session.log.records();
      const snapshot = records.find(
        ({ value }) => value.type === 'extension' && value.extType === MEMORY_CONTEXT_EVENT,
      )!;
      const { sourceRefOf, segmentReceiptOf } = await import('@topos/core/extension');
      await target.session.log.append([
        { type: 'assistant.message', text: '此前交互结束' },
        { type: 'user.message', text: '继续' },
      ]);
      await target.session.log.append([
        {
          type: 'session.view-commit',
          version: 1,
          sourceSessionId: target.session.log.sessionId,
          baseThroughSeq: await target.session.log.lastSeq(),
          audience: { runId: target.run.runId },
          edits: [
            {
              kind: 'segment',
              sources: [sourceRefOf(snapshot)],
              text: segmentReceiptOf([sourceRefOf(snapshot)], { locator: 'snapshot', bytes: 1 }),
              archive: { locator: 'snapshot', bytes: 1 },
            },
          ],
        },
      ]);
      const reads = target.reads();
      await fireStep(target.process, 0, 1);
      const events = contextEvents((await target.session.log.records()).map(({ value }) => value));
      expect(events).toHaveLength(2);
      expect(events[1]?.payload).toEqual(events[0]?.payload);
      expect(target.reads()).toBe(reads);
    } finally {
      dispose();
    }
  });
});

it('最新快照清空后工具步骤保持清空，不重注旧正文或重复清除记录', async () => {
  const target = await fixture();
  const dispose = attachMemoryContext({ run: target.run, repository: target.repository });
  try {
    await fireStep(target.process, 0, 0, '部署脚本怎么执行');
    await fireStep(target.process, 1, 0, 'zqxv无匹配查询');
    const before = contextEvents(
      (await target.session.log.records()).map((record) => record.value),
    );
    expect(before).toHaveLength(2);
    expect(before[0]?.payload.records).toHaveLength(1);
    expect(before[1]?.payload.records).toEqual([]);
    await fireStep(target.process, 1, 1);
    const events = contextEvents(
      (await target.session.log.records()).map((record) => record.value),
    );
    expect(events).toHaveLength(2);
    expect(target.reads()).toBe(8);
  } finally {
    dispose();
  }
});
