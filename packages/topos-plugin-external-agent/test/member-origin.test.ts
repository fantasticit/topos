/**
 * **团队成员派出来的那条外部任务，不归派活方的对话面管。**
 *
 * 实测根因（`openspec/changes/topos-team-external-convergence/diagnosis-team-dispatch.md`）：
 * 成员任务以 `ownerSessionId = 团长会话` + `delivery: 'conversation'` 派出，于是它在
 * 团长自己的对话面上与一条「@ 出来的外部 Agent 任务」完全同形。两件事因此同时发生：
 *
 *  1. 结论落进**团长的收件箱**，被 `deliverExternalInbox` 读空并删掉——成员那一侧再去
 *     取时永远是空的，屏幕上写的却是「没有交回结论，请确认已完成登录」。实测两次：
 *     结论长度 2469 与 2839 字，30–40 毫秒后黑板上写的是它没交回。
 *  2. 团长手上的 `external_agent_cancel` 够得着它。实测两次：任务起跑 5 秒与 18 秒后，
 *     团长把它当成「一次重复派发」礼貌地清理掉了，成员那一侧收到「这一轮被中断」。
 *
 * `origin: 'member'` 这一格答的就是「这条任务是谁派的」，它只做收窄：不进对话收件箱、
 * 不接受按任务标识发起的外部 Agent 工具动作。
 */
import { describe, expect, it } from 'vitest';

import { createExternalManager } from '@/task-manager.js';
import { createExternalTools, EXTERNAL_CANCEL_TOOL_NAME } from '@/tools.js';
import { managerFixture } from '@test/manager-fixture.js';

async function memberTask(fixture: ReturnType<typeof managerFixture>) {
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  const task = await manager.dispatch(
    { ...fixture.request, delivery: 'conversation', origin: 'member' },
    async () => true,
  );
  return { manager, settled: await manager.wait(task.id, 'owner') };
}

describe('成员派出的外部任务', () => {
  /**
   * **结论不进派活方的收件箱。** 收件箱是「@ 出来的那条路把结论送进用户对话」的专用通道；
   * 成员的结论按 D1 只走黑板，经过那里的唯一效果是被别人读空。
   */
  it('不往派活方的对话收件箱里投递结论', async () => {
    const fixture = managerFixture();
    const { manager } = await memberTask(fixture);
    try {
      expect(await manager.inbox('owner', 'workspace')).toEqual([]);
    } finally {
      await manager.dispose();
    }
  });

  /**
   * **但结论本身一个字都不能少。** 去掉收件箱之后，成员那一侧要能从任务自己身上取到
   * 同一份字节——否则修完的形态与坏掉的形态在屏幕上无法区分。
   */
  it('结论落在任务自己的结果上，取得回来', async () => {
    const fixture = managerFixture();
    const { manager, settled } = await memberTask(fixture);
    try {
      expect(settled.status).toBe('completed');
      expect(settled.result).toBeDefined();
      expect((await manager.options.journal.text(settled.result!)).trim().length > 0).toBe(true);
    } finally {
      await manager.dispose();
    }
  });

  /**
   * **D5：进程的主人只有一个。** 成员任务的主人是成员名册那张票，团长手上不该有第二个
   * 把手——他有的话，实测的结果就是他会用。
   */
  it('派活方的外部 Agent 工具面够不着它', async () => {
    const fixture = managerFixture();
    const { manager, settled } = await memberTask(fixture);
    try {
      const tools = createExternalTools({
        manager,
        profiles: async () => [],
        list: async () => [],
        createSession: async () => 'child',
        ownerSessionId: 'owner',
        workspaceId: 'workspace',
        project: '/ws',
        authorize: async () => true,
        log: { sessionId: 'owner' } as never,
        signal: new AbortController().signal,
      });
      const cancel = tools.find((tool) => tool.name === EXTERNAL_CANCEL_TOOL_NAME);
      const result = await cancel!.execute({ task_id: settled.id }, undefined as never);

      expect(result.ok).toBe(false);
      // 拒绝之后任务不许被改动——这一条才是「掐不动」的真正判据。
      expect((await manager.repository.get(settled.id)).status).toBe('completed');
    } finally {
      await manager.dispose();
    }
  });

  /** 对照组：**普通 @ 出来的任务一格都没变**，收件箱照投、工具照用。 */
  it('@ 出来的任务照旧投进收件箱', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    try {
      const task = await manager.dispatch(
        { ...fixture.request, delivery: 'conversation' },
        async () => true,
      );
      await manager.wait(task.id, 'owner');

      expect((await manager.inbox('owner', 'workspace')).length).toBe(1);
    } finally {
      await manager.dispose();
    }
  });
});

/**
 * **这一段属于谁。**
 *
 * `origin` 答的是「谁派的」，它只做收窄；而团队那一屏还要回答另一个问题——**这条任务
 * 挂在哪位成员名下**。两者分不开的后果实测过：团长会话
 * `47161a2a…/events-00000.jsonl` 里 9195 条成员执行帧，每一条只说得出
 * `agent: "Claude Code"`；同一个产品上并行跑着的两位成员，在屏幕上是同一个人。
 */
describe('成员任务带着成员名', () => {
  it('派出时给了成员名，任务上就留得住', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    try {
      const task = await manager.dispatch(
        { ...fixture.request, delivery: 'conversation', origin: 'member', member: '复核' },
        async () => true,
      );

      expect((await manager.repository.get(task.id)).member).toBe('复核');
    } finally {
      await manager.dispose();
    }
  });

  /** 对照组：**`@` 出来的那条没有这一格**，缺席与空串在下游是两回事。 */
  it('@ 出来的任务没有这一格', async () => {
    const fixture = managerFixture();
    const manager = createExternalManager(fixture.options);
    fixture.connect(manager.executor);
    try {
      const task = await manager.dispatch(
        { ...fixture.request, delivery: 'conversation' },
        async () => true,
      );

      expect('member' in (await manager.repository.get(task.id))).toBe(false);
    } finally {
      await manager.dispose();
    }
  });
});
