import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import type { ProviderTurn } from '@/ports.js';
import { managerFixture } from '@test/manager-fixture.js';

it('结果投递失败也结束实时回复并告知失败，不留下运行中消息', async () => {
  const fixture = managerFixture();
  const notified: unknown[] = [];
  const manager = createExternalManager({
    ...fixture.options,
    async resultReady() {
      throw new Error('DELIVERY_FAILURE');
    },
    notify(_task, event) {
      if (event !== undefined) {
        notified.push(event);
      }
    },
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(
      { ...fixture.request, delivery: 'conversation' },
      async () => true,
    );
    expect((await manager.wait(task.id, 'owner')).status).toBe('failed');
    expect(notified).toContainEqual({ kind: 'error', message: 'DELIVERY_FAILURE' });
    expect(notified).toContainEqual({ kind: 'terminal', status: 'failed' });
    expect(notified).not.toContainEqual({ kind: 'terminal', status: 'completed' });
  } finally {
    await manager.dispose();
  }
});

it('完成通知必须晚于父对话结果投递，立即切换对象时历史已经可读', async () => {
  const fixture = managerFixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let delivering = false;
  const terminals: string[] = [];
  const manager = createExternalManager({
    ...fixture.options,
    async resultReady() {
      delivering = true;
      await held;
    },
    notify(_task, event) {
      if (event?.kind === 'terminal') {
        terminals.push(event.status);
      }
    },
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(
      { ...fixture.request, delivery: 'conversation' },
      async () => true,
    );
    await expect.poll(() => delivering).toBe(true);
    expect(terminals).toEqual([]);
    release();
    await manager.wait(task.id, 'owner');
    expect(terminals).toEqual(['completed']);
  } finally {
    release();
    await manager.dispose();
  }
});

it('追加轮次执行前才读取共享历史，完整交付文本先记日志且队列仍显示原指令', async () => {
  const fixture = managerFixture();
  let finish!: () => void;
  const held = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let history = 'OLD_HISTORY';
  const prompts: ProviderTurn[] = [];
  const adapter = {
    async run(turn: ProviderTurn) {
      expect(fixture.events.filter((event) => event.kind === 'input').at(-1)?.text).toBe(
        turn.prompt,
      );
      prompts.push(turn);
      if (prompts.length === 1) {
        await held;
      }
      return { status: 'completed' as const, sessionId: 'original-session' };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter },
    async conversationPrompt(task, text) {
      expect([task.workspaceId, task.ownerSessionId]).toEqual(['workspace', 'owner']);
      return `${history}:${text}`;
    },
    async resultReady() {
      history = 'PREVIOUS_TURN_RESULT';
    },
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(
      { ...fixture.request, delivery: 'conversation' },
      async () => true,
    );
    await expect.poll(() => prompts.length).toBe(1);
    const queued = await manager.send(task.id, 'owner', 'FOLLOW_UP', async () => true);
    expect(queued.queue.map((item) => item.text)).toEqual(['FOLLOW_UP']);
    expect(prompts).toHaveLength(1);
    finish();
    await manager.wait(task.id, 'owner');
    expect(prompts.map((turn) => [turn.prompt, turn.sessionId])).toEqual([
      ['OLD_HISTORY:创建文件', undefined],
      ['PREVIOUS_TURN_RESULT:FOLLOW_UP', 'original-session'],
    ]);
  } finally {
    finish();
    await manager.dispose();
  }
});

it('自主委派不隐式共享父对话，拒绝授权不读取历史也不启动', async () => {
  const fixture = managerFixture();
  let reads = 0;
  const manager = createExternalManager({
    ...fixture.options,
    async conversationPrompt(_task, text) {
      reads++;
      return text;
    },
  });
  fixture.connect(manager.executor);
  try {
    const denied = await manager.dispatch(
      { ...fixture.request, delivery: 'conversation' },
      async () => false,
    );
    expect(denied.status).toBe('cancelled');
    expect(fixture.prompts).toHaveLength(0);
    const delegated = await manager.dispatch(fixture.request, async () => true);
    await manager.wait(delegated.id, 'owner');
    expect(reads).toBe(0);
    expect(fixture.prompts.map((turn) => turn.prompt)).toEqual([fixture.request.text]);
  } finally {
    await manager.dispose();
  }
});
