/**
 * P0-C 执行者身份（`slices/p0c-diagnosis.md` E1/E3/E4 与 §2.4 两条旁路）。
 *
 * - E1：同名档案派发后，各自的指令项带着各自档案的稳定引用（取自任务快照）。
 * - E3：升级前落盘、没有展示身份的旧项，开始与结算都必须照常走到终态，不能因条件写失配被静默吞掉。
 * - E4：会话执行者取最近一次实际执行的任务快照，不随档案编辑漂移（用户裁决 D2）。
 * - 旁路：消息工具发布与结果重放的发言者带品牌种子。
 */
import type { SessionContext, SessionEvent } from '@topos/core';
import type { WorkItem } from '@topos/plugin-work';
import { describe, expect, it } from 'vitest';
import { readExternalConfig, upsertExternalProfile } from '@/config.js';
import { conversationMessaging } from '@/conversation-messaging.js';
import type { MessageToolHandler } from '@/message-tools.js';
import type { ProviderTurn } from '@/ports.js';
import { externalMessageSessionEvent, externalResultSessionEvent } from '@/session-events.js';
import { createExternalManager } from '@/task-manager.js';
import { settleInstruction, startInstructionWork } from '@/task-work.js';
import type { ExternalTask } from '@/task-types.js';
import { externalWorkAssignee, externalWorkExecution } from '@/work-execution.js';
import { sessionExecutorOf } from '@/node/session-input/session-source.js';
import { externalSessionProjection } from '@/node/session-input/index.js';
import { bindExternalSession } from '@/session-binding.js';
import { managerFixture } from '@test/manager-fixture.js';

type Fixture = ReturnType<typeof managerFixture>;

async function itemOf(fixture: Fixture, id: string): Promise<WorkItem | undefined> {
  return (await fixture.work.load()).find((item) => item.id === id);
}

function performerOf(item: WorkItem | undefined) {
  return item?.assignee.kind === 'extension' ? item.assignee.performer : undefined;
}

describe('E1：指令项带执行者的稳定引用', () => {
  it('两份同名档案派发，两条指令项各自带上自己档案的引用与名字', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    try {
      const a = await manager.dispatch(
        {
          ...fixture.request,
          profile: { ...fixture.request.profile, id: 'p-a', name: '同名', provider: 'codex' },
        },
        async () => true,
      );
      const b = await manager.dispatch(
        {
          ...fixture.request,
          sessionId: 'external-b',
          profile: { ...fixture.request.profile, id: 'p-b', name: '同名', provider: 'claude' },
        },
        async () => true,
      );
      const first = performerOf(await itemOf(fixture, a.queue[0]!.workId));
      const second = performerOf(await itemOf(fixture, b.queue[0]!.workId));
      expect(first).toEqual({ ref: a.profile.id, label: a.profile.name });
      expect(second).toEqual({ ref: b.profile.id, label: b.profile.name });
      expect(first?.ref).not.toBe(second?.ref);
    } finally {
      await manager.dispose();
    }
  });

  it('派发后编辑同一档案，已有指令项的执行者身份不变', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    try {
      const task = await manager.dispatch(fixture.request, async () => true);
      await upsertExternalProfile(fixture.docs, {
        ...fixture.request.profile,
        name: '改过的名字',
        provider: 'claude',
      });
      expect(performerOf(await itemOf(fixture, task.queue[0]!.workId))).toEqual({
        ref: task.profile.id,
        label: task.profile.name,
      });
    } finally {
      await manager.dispose();
    }
  });
});

describe('新旧两种指派形状', () => {
  const item = (assignee: WorkItem['assignee']): WorkItem => ({
    id: 'w1',
    title: '指令',
    status: 'pending',
    scope: 'session',
    assignee,
    origin: { kind: 'model' },
  });
  const legacy = {
    kind: 'extension',
    extKind: 'topos.external-agent',
    params: { taskId: 't1', instructionId: 'i1' },
  } as const;

  it('升级前没有展示身份的旧项与带展示身份的新项都被识别', () => {
    expect(externalWorkExecution(item(legacy), false)).toMatchObject({
      taskId: 't1',
      instructionId: 'i1',
    });
    expect(
      externalWorkExecution(item({ ...legacy, performer: { ref: 'p-a', label: '档案甲' } }), false),
    ).toMatchObject({ taskId: 't1', instructionId: 'i1' });
  });

  it('展示身份结构不合法或多出别的字段时拒认', () => {
    for (const bad of [
      { ...legacy, performer: { ref: 7, label: '档案甲' } },
      { ...legacy, performer: { ref: 'p-a' } },
      { ...legacy, performer: { ref: '', label: '档案甲' } },
      { ...legacy, ref: 'p-a' },
      { ...legacy, params: { taskId: 't1', instructionId: 'i1', extra: true } },
    ]) {
      expect(externalWorkExecution(item(bad as WorkItem['assignee']), false)).toBeUndefined();
    }
  });
});

describe('E3：升级前落盘的旧项仍能开始与结算', () => {
  async function legacyFixture() {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    const task = await manager.dispatch(fixture.request, async () => true);
    const instruction = task.queue[0]!;
    const legacy = {
      kind: 'extension' as const,
      extKind: 'topos.external-agent',
      params: { taskId: task.id, instructionId: instruction.id },
    };
    const rewritten = await fixture.work.apply([
      { kind: 'update', id: instruction.workId, assignee: legacy },
    ]);
    expect(rewritten.ok).toBe(true);
    return { fixture, manager, task, instruction };
  }

  it('旧项可以开始执行', async () => {
    const { fixture, manager, task, instruction } = await legacyFixture();
    try {
      // 派发会立即开始那一项；另铺一条待办的旧形状指令项来测开始这一步。
      const pending = { ...instruction, workId: 'legacy-pending' };
      const created = await fixture.work.apply([
        {
          kind: 'create',
          item: {
            id: pending.workId,
            title: '旧指令',
            status: 'pending',
            scope: 'session',
            origin: { kind: 'model' },
            assignee: {
              kind: 'extension',
              extKind: 'topos.external-agent',
              params: { taskId: task.id, instructionId: pending.id },
            },
          },
        },
      ]);
      expect(created.ok).toBe(true);
      const attempt = (await itemOf(fixture, pending.workId))!;
      const started = await startInstructionWork(fixture.work, task, pending, 'next-life', attempt);
      expect(started?.status).toBe('in_progress');
    } finally {
      await manager.dispose();
    }
  });

  it.each(['completed', 'failed', 'cancelled'] as const)(
    '旧项结算为 %s 时走到终态，不停在原状态',
    async (status) => {
      const { fixture, manager, task, instruction } = await legacyFixture();
      try {
        await settleInstruction(fixture.work, task, instruction, status);
        expect((await itemOf(fixture, instruction.workId))?.status).toBe(
          status === 'completed' ? 'done' : status,
        );
      } finally {
        await manager.dispose();
      }
    },
  );

  it('结算时该项已改派给别的指令，条件写仍保留新负责人', async () => {
    const { fixture, manager, task, instruction } = await legacyFixture();
    try {
      await fixture.work.apply([
        {
          kind: 'update',
          id: instruction.workId,
          assignee: externalWorkAssignee(task, 'replacement'),
        },
      ]);
      await settleInstruction(fixture.work, task, instruction, 'completed');
      const current = await itemOf(fixture, instruction.workId);
      expect(current?.status).toBe('in_progress');
      expect(current?.assignee).toEqual(externalWorkAssignee(task, 'replacement'));
    } finally {
      await manager.dispose();
    }
  });
});

describe('E4：会话执行者取最近一次实际执行的快照', () => {
  it('绑定档案被编辑后，执行者仍是实际执行时的名字与提供方', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    try {
      await bindExternalSession(fixture.docs, {
        engine: 'external',
        userId: 'local',
        workspaceId: 'workspace',
        sessionId: 'owner',
        agent: 'codex',
        project: '/workspace',
      });
      const task = await manager.dispatch(fixture.request, async () => true);
      await manager.wait(task.id, 'owner');
      const tasks = async () => [await manager.repository.get(task.id)];
      const session = { workspaceId: 'workspace', sessionId: 'owner' };
      expect(await sessionExecutorOf(fixture.docs, 'local', session, tasks)).toEqual({
        name: task.profile.name,
        provider: task.profile.provider,
      });
      await upsertExternalProfile(fixture.docs, {
        ...fixture.request.profile,
        name: '改过的名字',
        provider: 'claude',
      });
      expect(await sessionExecutorOf(fixture.docs, 'local', session, tasks)).toEqual({
        name: task.profile.name,
        provider: task.profile.provider,
      });
    } finally {
      await manager.dispose();
    }
  });

  it('还没有执行过时，按绑定档案给出执行者', async () => {
    const fixture = managerFixture();
    await bindExternalSession(fixture.docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: 'owner',
      agent: 'claude',
      project: '/workspace',
    });
    const profile = (await readExternalConfig(fixture.docs)).profiles.find(
      (one) => one.id === 'claude',
    )!;
    expect(
      await sessionExecutorOf(
        fixture.docs,
        'local',
        { workspaceId: 'workspace', sessionId: 'owner' },
        async () => [],
      ),
    ).toEqual({ name: profile.name, provider: profile.provider });
  });

  it('会话投影给出中性执行者字段：名字与品牌种子', async () => {
    const fixture = managerFixture();
    const inputs = {
      isDelegated: async () => false,
      sessionExecutor: async () => ({ name: '我的档案', provider: 'claude' }),
    };
    const projection = externalSessionProjection(() => inputs as never, []);
    const result = await projection.project({
      userId: 'local',
      runtime: { docs: fixture.docs },
      session: { workspaceId: 'workspace', sessionId: 'owner' },
    } as never);
    expect(result?.executor).toEqual({ name: '我的档案', brand: 'claude' });
    expect(Object.hasOwn(result ?? {}, 'executorIcon')).toBe(false);
  });
});

describe('回复段头的两条旁路带品牌种子', () => {
  const speakerOf = (event: SessionEvent) => {
    const presentation = (event as { uiPresentation?: { events?: unknown[] } }).uiPresentation;
    const frame = presentation?.events?.[0] as
      { payload?: { speech?: { speaker?: { name?: string; product?: string } } } } | undefined;
    return frame?.payload?.speech?.speaker;
  };

  it('消息工具发布的消息：载荷与发言者都带提供方', async () => {
    const fixture = managerFixture();
    const messages: SessionEvent[] = [];
    let handler!: MessageToolHandler;
    const adapter = {
      async run(turn: ProviderTurn) {
        await turn.emit({ kind: 'session', sessionId: 'provider-session' });
        await handler('agent_post_message', { requestId: 'post-1', text: '公开结论' });
        return { status: 'completed' as const, sessionId: 'provider-session' };
      },
    };
    const manager = createExternalManager({
      ...fixture.options,
      adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
      openBridge: (task, instruction, signal) => messaging.open(task, instruction, signal),
      afterInstruction: (task, instruction) => messaging.drain(task, instruction),
    });
    const messaging = conversationMessaging(manager, {
      async factory(next) {
        handler = next;
        return { url: 'http://127.0.0.1:3000/mcp', token: 'test', async close() {} };
      },
      async openSession() {
        return {
          log: {
            async records() {
              return messages.map((value, seq) => ({ value, seq }));
            },
            async append(events: readonly SessionEvent[]) {
              const from = messages.length;
              messages.push(...events);
              return { from, to: messages.length - 1 };
            },
          },
        } as unknown as SessionContext;
      },
    });
    fixture.connect(manager.executor);
    try {
      const task = await manager.dispatch(
        { ...fixture.request, delivery: 'conversation' },
        async () => true,
      );
      await manager.wait(task.id, 'owner');
      expect(messages).toHaveLength(1);
      expect(speakerOf(messages[0]!)).toEqual({
        name: task.profile.name,
        product: task.profile.provider,
      });
    } finally {
      await manager.dispose();
    }
  });

  it('结果重放：收件箱载荷带提供方，重放的发言者据此带品牌种子', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    try {
      const task: ExternalTask = await manager.dispatch(
        { ...fixture.request, delivery: 'conversation' },
        async () => true,
      );
      await manager.wait(task.id, 'owner');
      const keys = await fixture.docs.list();
      const inboxKey = keys.find((key) => key.includes('/inbox/'));
      expect(inboxKey).toBeDefined();
      const entry = JSON.parse((await fixture.docs.read(inboxKey!))!) as Record<string, unknown>;
      expect(entry.agentProduct).toBe(task.profile.provider);
      expect(speakerOf(externalResultSessionEvent(entry, 1))).toEqual({
        name: task.profile.name,
        product: task.profile.provider,
      });
    } finally {
      await manager.dispose();
    }
  });

  it('旧事件没有提供方时，发言者只带名字', () => {
    const event = externalMessageSessionEvent({ key: 'k', text: '正文', author: '旧档案' }, 1);
    expect(speakerOf(event)).toEqual({ name: '旧档案' });
  });
});
