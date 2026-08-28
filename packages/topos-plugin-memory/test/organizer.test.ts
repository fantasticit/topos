import { afterEach, describe, expect, it } from 'vitest';

import {
  AGENT_PRE_STEP,
  AGENT_TURN_STOPPING,
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type TurnStoppingPayload,
} from '@topos/core';

import { memoryContextEvent } from '@/events';
import { attachMemoryOrganizer, type MemoryOrganizerInput } from '@/organizer';
import type { MemoryRecord, MemoryRepository } from '@/types';

import { dropHome, makeHome } from './support/composition';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

const CURRENT: MemoryRecord = {
  id: 'preference',
  revision: 2,
  scope: 'workspace',
  recall: 'relevant',
  text: '构建命令使用 pnpm',
  tags: ['构建'],
  source: 'user',
  createdAt: 1,
  updatedAt: 2,
};

const USER_CURRENT: MemoryRecord = {
  ...CURRENT,
  revision: 1,
  scope: 'user',
  text: '用户级同标识内容',
};

async function fixture() {
  const home = await makeHome('memory-organizer');
  homes.push(home);
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: 'r1' });
  let fullLogReads = 0;
  const records = session.log.records.bind(session.log);
  session.log.records = async (options) => {
    fullLogReads += 1;
    return records(options);
  };
  const repository: MemoryRepository = {
    create: async () => CURRENT,
    history: async () => [],
    list: async (scope) => (scope === 'workspace' ? [CURRENT] : []),
    remove: async () => false,
    update: async () => null,
  };
  return { process, session, run, repository, fullLogReads: () => fullLogReads };
}

async function captureTurnStart(
  target: Awaited<ReturnType<typeof fixture>>,
  userText = '本轮用户正文',
) {
  await target.process.registry.events.run(
    AGENT_PRE_STEP,
    {
      runId: 'r1',
      sessionId: 's1',
      turnIndex: 0,
      stepIndex: 0,
      claim: { inputs: [{ type: 'user.message', text: userText }] },
      owesTools: false,
    },
    async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
  );
}

describe('候选整理调度', () => {
  it('只把本轮用户正文、最终助手正文、相关记忆和精确日志区间交给持久调度器', async () => {
    const target = await fixture();
    const scheduled: MemoryOrganizerInput[] = [];
    const dispose = attachMemoryOrganizer({
      run: target.run,
      repository: target.repository,
      scheduler: { schedule: async (input) => void scheduled.push(input) },
    });
    await captureTurnStart(target, '以后改用 pnpm build');
    await target.session.log.append([
      memoryContextEvent({
        text: '记忆快照',
        query: '怎么构建',
        runId: 'r1',
        turnId: 'r1:0',
        records: [
          {
            text: CURRENT.text,
            id: CURRENT.id,
            revision: CURRENT.revision,
            scope: CURRENT.scope,
            recall: CURRENT.recall,
            source: CURRENT.source,
            reasons: ['lexical'],
          },
        ],
        budget: { limitTokens: 512, usedTokens: 4, truncated: false },
        fallback: [],
      }),
      { type: 'user.message', text: '以后改用 pnpm build' },
      {
        type: 'assistant.message',
        text: '已经确认构建方式。',
        toolCalls: [{ callId: 'c1', name: 'Bash', input: { command: 'pnpm build' } }],
      },
      { type: 'tool.result', callId: 'c1', name: 'Bash', output: '大量原始输出' },
      { type: 'assistant.message', text: '构建已通过。' },
    ]);

    const completed: TurnStoppingPayload = {
      runId: 'r1',
      sessionId: 's1',
      turnIndex: 0,
      steps: 2,
      outcome: 'completed',
    };
    await target.process.registry.events.run(AGENT_TURN_STOPPING, completed, async () => undefined);

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toMatchObject({
      userText: '以后改用 pnpm build',
      assistantText: '构建已通过。',
      relatedMemories: [CURRENT],
      source: { sessionId: 's1', runId: 'r1', promptVersion: 'memory-organizer/1' },
    });
    expect(JSON.stringify(scheduled[0])).not.toContain('大量原始输出');
    expect(scheduled[0]?.source.fromSeq).toBeLessThan(scheduled[0]?.source.toSeq ?? 0);
    expect(target.fullLogReads()).toBe(0);
    dispose();
  });

  it('失败、空轮次和缺少最终助手正文时不创建工作项', async () => {
    const target = await fixture();
    const scheduled: MemoryOrganizerInput[] = [];
    const dispose = attachMemoryOrganizer({
      run: target.run,
      repository: target.repository,
      scheduler: { schedule: async (input) => void scheduled.push(input) },
    });
    await target.session.log.append([{ type: 'user.message', text: '记住这句话' }]);

    const stopped: TurnStoppingPayload = {
      runId: 'r1',
      sessionId: 's1',
      turnIndex: 0,
      steps: 1,
      outcome: 'stopped',
    };
    await target.process.registry.events.run(AGENT_TURN_STOPPING, stopped, async () => undefined);

    expect(scheduled).toEqual([]);
    dispose();
  });

  it('相关记忆按作用域与标识联合水合，不会丢失跨作用域同标识记录', async () => {
    const target = await fixture();
    const scheduled: MemoryOrganizerInput[] = [];
    const repository: MemoryRepository = {
      ...target.repository,
      get: async (scope, id) => {
        if (scope === 'user' && id === USER_CURRENT.id) {
          return USER_CURRENT;
        }
        if (scope === 'workspace' && id === CURRENT.id) {
          return CURRENT;
        }
        return null;
      },
      list: async () => Promise.reject(new Error('相关记忆不应全表扫描')),
    };
    const dispose = attachMemoryOrganizer({
      run: target.run,
      repository,
      scheduler: { schedule: async (input) => void scheduled.push(input) },
    });
    await captureTurnStart(target, '整理这两条');
    await target.session.log.append([
      memoryContextEvent({
        text: '记忆快照',
        query: '共同标识',
        runId: 'r1',
        turnId: 'r1:0',
        records: [USER_CURRENT, CURRENT].map((record) => ({
          text: record.text,
          id: record.id,
          revision: record.revision,
          scope: record.scope,
          recall: record.recall,
          source: record.source,
          reasons: ['always'] as const,
        })),
        budget: { limitTokens: 512, usedTokens: 8, truncated: false },
        fallback: [],
      }),
      { type: 'user.message', text: '整理这两条' },
      { type: 'assistant.message', text: '已处理。', toolCalls: [] },
    ]);

    const completed: TurnStoppingPayload = {
      runId: 'r1',
      sessionId: 's1',
      turnIndex: 0,
      steps: 1,
      outcome: 'completed',
    };
    await target.process.registry.events.run(AGENT_TURN_STOPPING, completed, async () => undefined);

    expect(scheduled[0]?.relatedMemories).toEqual([USER_CURRENT, CURRENT]);
    dispose();
  });

  it('没有本轮记忆快照时仍只读取本轮证据，不会回退到会话开头', async () => {
    const target = await fixture();
    const scheduled: MemoryOrganizerInput[] = [];
    const dispose = attachMemoryOrganizer({
      run: target.run,
      repository: target.repository,
      scheduler: { schedule: async (input) => void scheduled.push(input) },
    });
    await target.session.log.append([
      { type: 'user.message', text: '上一轮用户正文' },
      { type: 'assistant.message', text: '上一轮助手正文', toolCalls: [] },
    ]);
    await captureTurnStart(target);
    await target.session.log.append([
      { type: 'user.message', text: '本轮用户正文' },
      { type: 'assistant.message', text: '本轮助手正文', toolCalls: [] },
    ]);

    const completed: TurnStoppingPayload = {
      runId: 'r1',
      sessionId: 's1',
      turnIndex: 0,
      steps: 1,
      outcome: 'completed',
    };
    await target.process.registry.events.run(AGENT_TURN_STOPPING, completed, async () => undefined);

    expect(scheduled).toMatchObject([
      { userText: '本轮用户正文', assistantText: '本轮助手正文', relatedMemories: [] },
    ]);
    dispose();
  });

  it('同轮重落快照时仍以首步边界读取用户证据，并用最后快照水合相关记忆', async () => {
    const target = await fixture();
    const scheduled: MemoryOrganizerInput[] = [];
    const dispose = attachMemoryOrganizer({
      run: target.run,
      repository: target.repository,
      scheduler: { schedule: async (input) => void scheduled.push(input) },
    });
    await captureTurnStart(target, '压缩后继续处理');
    await target.session.log.append([
      { type: 'user.message', text: '压缩后继续处理' },
      memoryContextEvent({
        text: '压缩后重落的记忆快照',
        query: '继续处理',
        runId: 'r1',
        turnId: 'r1:0',
        records: [
          {
            text: CURRENT.text,
            id: CURRENT.id,
            revision: CURRENT.revision,
            scope: CURRENT.scope,
            recall: CURRENT.recall,
            source: CURRENT.source,
            reasons: ['lexical'],
          },
        ],
        budget: { limitTokens: 512, usedTokens: 8, truncated: false },
        fallback: [],
      }),
      { type: 'assistant.message', text: '已继续处理。', toolCalls: [] },
    ]);

    const completed: TurnStoppingPayload = {
      runId: 'r1',
      sessionId: 's1',
      turnIndex: 0,
      steps: 2,
      outcome: 'completed',
    };
    await target.process.registry.events.run(AGENT_TURN_STOPPING, completed, async () => undefined);

    expect(scheduled).toMatchObject([
      {
        userText: '压缩后继续处理',
        assistantText: '已继续处理。',
        relatedMemories: [CURRENT],
      },
    ]);
    dispose();
  });

  it('持久调度器失败时只发结构化告警，不让失败越过轮次边界', async () => {
    const target = await fixture();
    const notices: string[] = [];
    const dispose = attachMemoryOrganizer({
      run: target.run,
      repository: target.repository,
      scheduler: {
        schedule: async () => {
          throw new Error('队列不可用');
        },
      },
      onNotice: (notice) => void notices.push(notice.code),
    });
    await captureTurnStart(target, '请记住这项决定');
    await target.session.log.append([
      { type: 'user.message', text: '请记住这项决定' },
      { type: 'assistant.message', text: '已经记录候选。', toolCalls: [] },
    ]);

    const completed: TurnStoppingPayload = {
      runId: 'r1',
      sessionId: 's1',
      turnIndex: 0,
      steps: 1,
      outcome: 'completed',
    };
    await target.process.registry.events.run(AGENT_TURN_STOPPING, completed, async () => undefined);

    expect(notices).toEqual(['topos.memory.organizer-schedule-failed']);
    expect(await target.repository.list('workspace')).toEqual([CURRENT]);
    dispose();
  });
});
