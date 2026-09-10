/**
 * **成员在干什么，实时那一路得上得了屏。**
 *
 * 这是「team 里看不见成员的执行过程」的根因用例。实测取证（`~/.topos` 下的真实字节，
 * 见 `openspec/changes/topos-team-external-convergence/design.md` 新增那一节）：
 *
 *  - 团长会话 `47161a2a…/events-00000.jsonl` 共 9839 条，其中 **9195 条**是
 *    `topos.external-agent.frame`——成员的思考与命令**已经落盘**；
 *  - 而 `emitConversationFrame` 先取 `states(host).get(ownerSessionId)`，那张表**只有**
 *    `routeConversationInput` 一个写入点，它要求用户在这条会话里亲手 `@` 过某位外部
 *    Agent。团队派活从不建它，于是每一帧当场被丢掉；
 *  - 同一条日志里 `work.injected` 走的是 `emitWork` 那条不带这道闸的出口，30 条全上了屏
 *    ——用户看得见「任务列表」、看不见思考，正是这道闸的形状。
 *
 * 用例直接打这一个函数，不去搭整条对话链路：这道闸就是一个 `if`，从整条链路上找它
 * 只会让失败信息指向别处。
 */
import { describe, expect, it } from 'vitest';

import { emitConversationFrame } from '@/external-conversation.js';
import type { ToposHost } from '@/host.js';
import type { ExternalTask } from '@topos/plugin-external-agent';

interface Emitted {
  readonly sessionId: string;
  readonly frame: { readonly runId?: string; readonly seq?: number };
}

function fakeHost() {
  const emitted: Emitted[] = [];
  const host = {
    emitFrame(sessionId: string, frame: unknown) {
      emitted.push({ sessionId, frame: frame as Emitted['frame'] });
    },
  } as unknown as ToposHost;
  return { host, emitted };
}

function taskOf(origin?: 'member'): ExternalTask {
  return {
    ...(origin === undefined ? {} : { origin }),
    delivery: 'conversation',
    userId: 'local',
    id: 'task-1',
    ownerSessionId: 'leader',
    sessionId: 'member-1',
    workspaceId: 'ws',
    profile: { id: 'p', name: 'Claude Code', provider: 'claude', command: 'claude', enabled: true },
    task: '去查',
    directory: { project: '/ws', cwd: '/ws' },
    permission: 'unrestricted-task',
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    ownerPid: 1,
    lifecycleId: 'l',
    status: 'running',
    queue: [],
  } as unknown as ExternalTask;
}

describe('成员任务的展示帧', () => {
  it('团长会话没有 @ 出来的对话状态，成员的帧照样上屏', () => {
    const { host, emitted } = fakeHost();

    emitConversationFrame(host, taskOf('member'), {
      type: 'message.delta',
      channel: 'answer',
      text: '我先看看这批改动碰了哪些文件',
    });

    expect(emitted.map((one) => one.sessionId)).toEqual(['leader']);
  });

  /**
   * **同一条任务的帧共用一本账。** 序号由服务端按运行计数，各轮各数各的；每次新建一本
   * 账的话，第二帧又从头数一遍，客户端那边 `seenKeyOf(runId, seq)` 会把它当成收过的那一帧
   * 直接丢掉——现象是「成员只说了第一句话」，而全链路零报错。
   */
  it('同一条任务的连续两帧序号递增，账本不重开', () => {
    const { host, emitted } = fakeHost();
    const task = taskOf('member');

    emitConversationFrame(host, task, { type: 'message.delta', channel: 'answer', text: '一' });
    emitConversationFrame(host, task, { type: 'message.delta', channel: 'answer', text: '二' });

    const seqs = emitted.map((one) => one.frame.seq);
    expect(seqs[1]).toBeGreaterThan(seqs[0] as number);
    expect(new Set(emitted.map((one) => one.frame.runId)).size).toBe(1);
  });

  /**
   * **闸没有被拆掉。** `@` 出来的那条路照旧要有对话状态——那张表还管着中止、排队与收场
   * （`settleConversation`），绕过它会让一条已经收场的对话又冒出帧来。
   */
  it('@ 出来的任务在没有对话状态时仍然一帧都不发', () => {
    const { host, emitted } = fakeHost();

    emitConversationFrame(host, taskOf(), {
      type: 'message.delta',
      channel: 'answer',
      text: '你好',
    });

    expect(emitted).toEqual([]);
  });
});
