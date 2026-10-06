import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { buildContextPacket } from '@/context-packet.js';
import type { ProviderTurn } from '@/ports.js';
import { managerFixture } from '@test/manager-fixture.js';
import { resumeExternalDelivery } from '@/delivery-resolution.js';

it('恢复确认后使用持久投递集合，完整发送内容先于外部执行落盘', async () => {
  const fixture = managerFixture();
  const inputs: string[] = [];
  const adapter = {
    preparesSession: true,
    async run(turn: ProviderTurn) {
      await turn.emit({ kind: 'session', sessionId: 'native' });
      const prompt = await turn.preparePrompt!({
        continuity: turn.sessionId ? 'resumed' : 'fresh',
        sessionId: 'native',
      });
      expect(fixture.events.filter((event) => event.kind === 'input').at(-1)?.text).toBe(prompt);
      inputs.push(prompt);
      await turn.emit({ kind: 'text', text: 'RESULT' });
      return { status: 'completed' as const, sessionId: 'native' };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
    async contextPacket(task, text, continuity) {
      return buildContextPacket(
        [{ seq: 1, value: { type: 'user.message', text: 'HISTORY' } }],
        text,
        task.contextDelivery,
        continuity,
      );
    },
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(
      { ...fixture.request, delivery: 'conversation' },
      async () => true,
    );
    await manager.wait(task.id, 'owner');
    await manager.send(task.id, 'owner', 'NEXT', async () => true);
    const done = await manager.wait(task.id, 'owner');
    expect(done.turns?.map((turn) => turn.contextPacket?.messageIds)).toEqual([['1:0'], []]);
    expect(inputs[1]!.length).toBeLessThan(inputs[0]!.length);
    expect(done.observation?.sent?.bytes).toBe(Buffer.byteLength(inputs[1]!));
    expect(done.contextDelivery?.providerSessionId).toBe('native');
  } finally {
    await manager.dispose();
  }
});

it('重启保留不确定任务的待执行队列，明确恢复只执行剩余指令', async () => {
  const fixture = managerFixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  const adapter = {
    async run() {
      started = true;
      await held;
      return { status: 'failed' as const };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
  });
  fixture.connect(manager.executor);
  const task = await manager.dispatch(fixture.request, async () => true);
  await expect.poll(() => started).toBe(true);
  const queued = await manager.send(task.id, 'owner', 'NEXT', async () => true);
  const instruction = queued.queue[0]!;
  release();
  const blocked = await manager.wait(task.id, 'owner');
  await manager.dispose();
  const recovered = createExternalManager({ ...fixture.options, lifecycleId: 'new-host' });
  fixture.connect(recovered.executor);
  try {
    await recovered.recover();
    expect((await recovered.repository.get(task.id)).queue.map((one) => one.id)).toEqual([
      instruction.id,
    ]);
    await resumeExternalDelivery(
      recovered,
      task.id,
      'owner',
      'workspace',
      blocked.turns![0]!.id,
      async () => true,
    );
    const done = await recovered.wait(task.id, 'owner');
    expect(done.status).toBe('completed');
    expect(fixture.prompts).toHaveLength(1);
    expect(done.turns?.map((one) => one.id)).toEqual([blocked.turns![0]!.id, instruction.id]);
  } finally {
    await recovered.dispose();
  }
});

it('请求已发出但没有接收证据时暂停追加指令，不在未知结果后继续执行', async () => {
  const fixture = managerFixture();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const adapter = {
    async run() {
      calls++;
      await held;
      return { status: 'failed' as const };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(fixture.request, async () => true);
    await expect.poll(() => calls).toBe(1);
    await manager.send(task.id, 'owner', 'DEPENDENT', async () => true);
    release();
    const done = await manager.wait(task.id, 'owner');
    expect(calls).toBe(1);
    expect(done.deliveryBlocked).toBe(true);
    expect(done.turns?.[0]?.delivery?.status).toBe('uncertain');
    expect(done.queue).toHaveLength(1);
    await expect(
      manager.send(task.id, 'owner', 'AFTER_UNCERTAIN', async () => true),
    ).rejects.toThrow();
    await expect(
      resumeExternalDelivery(
        manager,
        task.id,
        'owner',
        'workspace',
        'wrong-instruction',
        async () => true,
      ),
    ).rejects.toThrow();
    await resumeExternalDelivery(
      manager,
      task.id,
      'owner',
      'workspace',
      done.turns![0]!.id,
      async () => true,
    );
    await manager.wait(task.id, 'owner');
    expect(calls).toBe(2);
  } finally {
    release();
    await manager.dispose();
  }
});

it('恢复授权等待结束后在任务锁内复验当前 manager 所有权', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(fixture.request, async () => false);
  const instructionId = 'uncertain-instruction';
  await manager.repository.patch(task.id, {
    deliveryBlocked: true,
    turns: [
      {
        id: instructionId,
        text: 'UNKNOWN',
        at: Date.now(),
        input: { locator: 'input', bytes: 5 },
        status: 'failed',
      },
    ],
  });
  vi.spyOn(manager, 'authorize').mockResolvedValue(true);
  vi.spyOn(manager, 'next').mockResolvedValue(undefined);
  let ownershipChecks = 0;
  vi.spyOn(manager, 'assertOwner').mockImplementation(() => {
    ownershipChecks++;
    if (ownershipChecks > 1) {
      throw new Error('manager ownership changed');
    }
  });

  await expect(
    resumeExternalDelivery(manager, task.id, 'owner', 'workspace', instructionId, async () => true),
  ).rejects.toThrow('manager ownership changed');
  expect((await manager.repository.get(task.id)).deliveryBlocked).toBe(true);
  await manager.dispose();
});
