import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import type { ProviderTurn } from '@/ports.js';
import type { DispatchExternalTask } from '@/task-types.js';
import { EXTERNAL_LANGUAGE_DIRECTIVE } from '@/conversation-context.js';
import { managerFixture, promptBody } from '@test/manager-fixture.js';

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
      /*
       * **这一条要断的是完整交付文本，不剥语言规矩**：用例名里那半句「完整交付文本
       * 先记日志」守的正是「日志里那份与真正发出去的那份逐字相同」。剥掉后缀再比，
       * 就等于允许日志少记一段——而那一段确实被发出去了。
       */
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
    /*
     * **断的是正文那一段的开头，不是整串。** 每一轮末尾还跟着一句语言规矩
     * （`EXTERNAL_LANGUAGE_DIRECTIVE`），那一条由本文件末尾那条用例单独守；
     * 这一条守的是「追加轮次执行前才读共享历史」，把语言规矩再钉一遍只会让两条用例
     * 在同一件事上互相绑死。
     */
    expect(prompts.map((turn) => [promptBody(turn.prompt), turn.sessionId])).toEqual([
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
    expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual([fixture.request.text]);
  } finally {
    await manager.dispose();
  }
});

/*
 * **语言这条规矩要跟着任务一起过去。**
 *
 * `@topos/core` 的内置提示词节（`prompts/90-language.md`）写着「思考过程同样用这门
 * 语言——它在界面上是露出来的，一段用户读不懂的推理和没有推理一样」。但那一节装配给
 * 的是 core 自己那个 agent；**外部 Agent 走的是另一条路，整条路上一个字都没提过语言**。
 * 实测形态：中文对话里，转录中那一行「思考」整段是英文。
 *
 * 通道选的是**轮次文本**而不是各家的系统提示词参数：`claude` 有
 * `--append-system-prompt`（本机 `claude --help` 核过），但 Codex 走的是
 * `thread/start` 这条 RPC、Gemini 的参数表里也没有对应项，而本仓对 Codex 的参数
 * 只有二手证据（见 `providers/codex.ts` 的注释）。三家各配一套等于拿没核实过的参数
 * 去赌，而轮次文本是三家都一定收得到的那一格。
 */
it('外部 Agent 的每一轮都带上语言规矩，有没有对话历史都带', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  try {
    const conversation = await manager.dispatch(
      { ...fixture.request, delivery: 'conversation' },
      async () => true,
    );
    await manager.wait(conversation.id, 'owner');
    /*
     * **另一条分支是「不带 `delivery` 这一格」，不是别的值。** `DispatchExternalTask`
     * 上它的类型就是 `'conversation' | undefined`——我先前在这里写了 `'inbox'`，
     * `tsconfig.build.json` 不含测试树所以没照出来，是含测试树的那一次 `tsc` 抓到的。
     */
    const withoutDelivery: DispatchExternalTask = { ...fixture.request };
    delete (withoutDelivery as { delivery?: unknown }).delivery;
    const direct = await manager.dispatch(withoutDelivery, async () => true);
    await manager.wait(direct.id, 'owner');

    expect(fixture.prompts.length).toBeGreaterThanOrEqual(2);
    for (const turn of fixture.prompts) {
      expect(turn.prompt).toContain(EXTERNAL_LANGUAGE_DIRECTIVE);
    }
  } finally {
    await manager.dispose();
  }
});
