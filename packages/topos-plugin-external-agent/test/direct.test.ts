import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { createDirectSubmitter } from '@/direct.js';
import { bindExternalSession, clearExternalBinding } from '@/session-binding.js';
import { managerFixture, promptBody } from '@test/manager-fixture.js';

it('固定基线的新对话将用户授权的网络权限传给执行代理', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  try {
    await bindExternalSession(fixture.docs, {
      engine: 'external',
      userId: 'local',
      agent: 'codex',
      project: fixture.request.project,
      sessionId: 'repair',
      workspaceId: 'workspace',
      startCommit: '1'.repeat(40),
      allowNetwork: true,
    });
    const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);
    const task = await submit('repair', 'workspace', '修复并验证', async ({ task: pending }) => {
      expect(fixture.prompts).toHaveLength(0);
      expect(pending.access).toEqual({ level: 'workspace-write', allowNetwork: true });
      return true;
    });
    await manager.wait(task.id, 'repair');
    expect(fixture.prompts[0]?.access).toEqual({ level: 'workspace-write', allowNetwork: true });
  } finally {
    await manager.dispose();
  }
});

it('连续提交只创建一个任务，并按接收顺序恢复同一外部会话', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
  });
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);
  const tasks = await Promise.all(
    ['第一条', '第二条'].map((text) => submit('external', 'workspace', text, async () => true)),
  );
  const completed = await manager.wait(tasks[0]!.id, 'external');
  expect(completed.status).toBe('completed');
  expect(tasks[0]!.id).toBe(tasks[1]!.id);
  expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual(['第一条', '第二条']);
});

it('异步准备也进入按会话串行链，慢的第一句不会被第二句越过', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
  });
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);
  let releaseFirst!: () => void;
  const firstHeld = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let firstStarted!: () => void;
  const firstPreparing = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  let secondPrepared = false;
  const first = submit(
    'external',
    'workspace',
    async () => {
      firstStarted();
      await firstHeld;
      return { sourceText: '第一条原文', deliveredText: '第一条交付文' };
    },
    async () => true,
  );
  await firstPreparing;
  const second = submit(
    'external',
    'workspace',
    async () => {
      secondPrepared = true;
      return { sourceText: '第二条原文', deliveredText: '第二条交付文' };
    },
    async () => true,
  );

  await Promise.resolve();
  expect(secondPrepared).toBe(false);
  releaseFirst();
  const tasks = await Promise.all([first, second]);
  await manager.wait(tasks[0]!.id, 'external');
  expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual([
    '第一条交付文',
    '第二条交付文',
  ]);
});

it('异步准备期间取消会拒绝这一句并释放串行链', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
  });
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);
  const controller = new AbortController();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const preparing = new Promise<void>((resolve) => {
    started = resolve;
  });
  const cancelled = submit(
    'external',
    'workspace',
    async () => {
      started();
      await held;
      return { sourceText: '已取消原文', deliveredText: '已取消交付文' };
    },
    async () => true,
    controller.signal,
  );
  await preparing;
  controller.abort();
  release();

  await expect(cancelled).rejects.toThrow();
  const next = await submit('external', 'workspace', '下一句', async () => true);
  await manager.wait(next.id, 'external');
  expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual(['下一句']);
});

it('异步准备期间绑定换了对象，旧输入不会交给新绑定', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  const first = {
    engine: 'external' as const,
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
    summoned: 'reviewer-a',
  };
  await bindExternalSession(fixture.docs, first);
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const preparing = new Promise<void>((resolve) => {
    started = resolve;
  });
  const routed = submit(
    'external',
    'workspace',
    async () => {
      started();
      await held;
      return { sourceText: '原绑定收到的输入', deliveredText: '已经准备好的交付' };
    },
    async () => true,
    undefined,
    undefined,
    first,
  );
  await preparing;
  await clearExternalBinding(fixture.docs, 'external', first);
  await bindExternalSession(fixture.docs, { ...first, summoned: 'reviewer-b' });
  release();

  await expect(routed).rejects.toThrow();
  expect(fixture.prompts).toEqual([]);
});

/**
 * **行为指令随任务送达**：固定引擎的那条路上，绑定里那段指令必须真的进正文。
 *
 * 少了它，一位被召唤进对话的外部 Agent 与"随便起一个 `claude -p`"没有任何区别——
 * 用户那句原话要的正是这一半：「按照给定指令运行完成任务」。
 *
 * **第二句不再重复**：那是同一条外部会话的续接（`manager.send`），指令已经在它的
 * 上下文里；每句都再拼一遍的后果是同一段话被送进去几十次，而它一个字都不会更有效。
 */
it('绑定上那段行为指令随首条任务送达，续接的那几句不再重复它', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  const instructions = '你是砚舟：只改动被点名的文件。';
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
    instructions,
  });
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);

  const tasks = await Promise.all(
    ['第一条', '第二条'].map((text) => submit('external', 'workspace', text, async () => true)),
  );
  await manager.wait(tasks[0]!.id, 'external');

  expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual([
    `${instructions}\n\n第一条`,
    '第二条',
  ]);
});

/**
 * 没有指令时**一个字节都不加**。空前缀与"没有前缀"在收件那一侧是同一件事，
 * 而写一个空串会在正文头上留下两个空行——那两行会被当成上下文分隔读进去。
 */
it('绑定上没有行为指令时，正文与用户那一句逐字相同', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
    instructions: '   ',
  });
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);

  const task = await submit('external', 'workspace', '只有这一句', async () => true);
  await manager.wait(task.id, 'external');

  expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual(['只有这一句']);
});
